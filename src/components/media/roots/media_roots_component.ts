import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { t } from "../../../i18n";
import { HeadingComponent } from "../../heading/heading_component";
import { mediaLibraryAvailable } from "../../../plugins/mediaLibraryPlugin";
import { MediaPlayer, type TagLockMode } from "../../../plugins/mediaPlayerPlugin";
import { PHONE_ROOT_ID } from "../../../services/media/mediaIds";
import type { AddRootResult, PhoneSourceResult, ScanState } from "../../../services/media/mediaLibraryService";
import type { MediaRoot } from "../../../services/media/mediaLibraryStore";

/** A root as the page lists it. */
interface RootRow {
    root: MediaRoot;
    /** The state line: the scan error, the album count, or "not scanned yet". */
    line: string;
    /** Whether the line offers to pick the folder again (a chosen folder whose permission is lost, or moved). */
    again: boolean;
}

interface RootsState {
    rows: RootRow[];
    loaded: boolean;
    scan: ScanState;
    /** The outcome of the last add, remove or rescan, "" when none is said. */
    message: string;
    /** Android's picker is open: the add buttons wait for it. */
    picking: boolean;
    /** The phone source's root, null while it is off. */
    phone: MediaRoot | null;
    /** The phone source's state line, "" while it is off. */
    phoneLine: string;
    /** setPhoneSource runs: the box waits for it. */
    phoneBusy: boolean;
    /** The album count said once a run has ended, "" until then and while a run goes on. */
    done: string;
    /** The media tags' locked-phone mode as stored natively, null until read. */
    tagLock: TagLockMode | null;
}

const IDLE: ScanState = { phase: "idle", rootName: null, folders: 0, files: 0, tagsDone: 0, tagsTotal: 0 };

/**
 * The run's counters, shown beside the live region rather than in it: they
 * change at every progress event and tag batch, and a polite live region
 * announces each change. "" when idle.
 */
export function scanStatusText(s: ScanState): string {
    switch (s.phase) {
        case "listing": return t("media.scan.listing", { folders: s.folders, files: s.files });
        case "tags": return t("media.scan.tags", { done: s.tagsDone, total: s.tagsTotal });
        case "covers": return t("media.scan.covers");
        case "idle": return "";
    }
}

/** The run's phase, for the page's live region: it changes a few times per root. "" when idle. */
export function scanPhaseText(s: ScanState): string {
    switch (s.phase) {
        case "listing": return t("media.scan.phase_listing");
        case "tags": return t("media.scan.phase_tags");
        case "covers": return t("media.scan.covers");
        case "idle": return "";
    }
}

/** What the live region says once a run has ended: the library's album count. */
export function scanDoneText(albums: number): string {
    return albums === 1
        ? t("media.scan.done_one", { count: albums })
        : t("media.scan.done_other", { count: albums });
}

function rowLine(root: MediaRoot, albums: number): string {
    switch (root.scanError) {
        case "denied": return root.kind === "received" ? t("media.received_root.denied") : t("media.roots.error.denied");
        case "gone": return t("media.roots.error.gone");
        case "failed": return t("media.roots.error.failed");
        case null: break;
    }
    if (root.scannedAt === null) return t("media.roots.never_scanned");
    return albums === 1
        ? t("media.roots.albums_one", { count: albums })
        : t("media.roots.albums_other", { count: albums });
}

/** The page's message for an add's outcome; "" when there is nothing to say. */
function addMessage(result: AddRootResult, again: boolean): string {
    switch (result.kind) {
        case "added":
        case "cancelled":
            return "";
        case "already":
            return again
                ? t("media.roots.retaken", { name: result.root.name })
                : t("media.roots.already", { name: result.root.name });
        case "failed":
            return result.code === "no_picker" ? t("media.roots.no_picker") : t("media.roots.add_failed");
    }
}

/**
 * The page's message for a change of the phone source; "" when it went
 * through. again: access was asked for a source that exists, which a
 * refusal leaves with its albums rather than off.
 */
function phoneMessage(result: PhoneSourceResult, again: boolean): string {
    switch (result) {
        case "on":
        case "off":
            return "";
        case "denied": return again ? t("media.roots.phone_again_denied") : t("media.roots.phone_denied");
        case "blocked": return t("media.roots.phone_blocked");
    }
}

/** The phone source's line: its lost access, else the line of a folder. */
function phoneLine(root: MediaRoot, albums: number): string {
    return root.scanError === "denied" ? t("media.roots.phone_lost") : rowLine(root, albums);
}

/** Logs a failure by its kind only: a message can carry a URI. */
function warn(what: string, e: unknown): void {
    console.warn(`[media] ${what} failed:`, e instanceof Error ? e.name : typeof e);
}

/**
 * Options › Outils › Bibliothèque média (`/options/media`): the folders
 * the library reads, chosen in Android's folder picker.
 *
 * At mount the page lists the roots with their album counts (store reads),
 * subscribes to the library's scan state and calls rescanIfStale, which
 * scans only when a root was never scanned or was scanned more than five
 * minutes ago. The state drives the live region and disables « Rebalayer »
 * while a run goes; when the phase turns idle the list is read again, so
 * the counts and errors are those the run left. Unmounting unsubscribes.
 * Until that first read ends the page shows neither `#media-roots-list`
 * nor the empty note `#media-roots-empty`, and the box reads unticked
 * whatever the store holds: one of the two ids tells a reader (UIA) that
 * the box shows the stored state.
 *
 * « Ajouter un dossier » and « Choisir de nouveau » both call addRoot: the
 * picker decides which folder comes back. The same folder answers
 * `already`, its grant taken again and a run started; another folder is a
 * new root and the errored one stays listed until « Retirer ». Removing
 * asks first and says the files stay on the phone. The « Reçus » source
 * (kind received) has no folder to pick: a lost storage access says where
 * it is given back, and offers no « Choisir de nouveau ».
 *
 * « Tous les médias du téléphone » is a box, checked while the phone root
 * exists, which is listed there rather than among the folders. Turning it
 * on calls setPhoneSource, which alone asks Android's media permissions:
 * mounting the page asks nothing. A refusal leaves the box off and says
 * why in the live region; turning it off removes the source's albums.
 * A source whose access was withdrawn (scanError denied) offers
 * « Autoriser de nouveau », which asks again through setPhoneSource and
 * keeps the albums whatever the answer. While setPhoneSource runs the box
 * is aria-disabled rather than disabled, so it keeps the focus across
 * Android's dialog; a change made meanwhile is put back.
 *
 * « Tags média, téléphone verrouillé » is a radio group: « Jouer sans
 * déverrouiller » (play, the default) or « Demander le déverrouillage »
 * (unlock). The mode lives in the player's native prefs, where a tag
 * touched with the app closed reads it: the page reads it at mount
 * (MediaPlayer.tagLock), checking neither choice until then, and writes
 * each change (setTagLock). A write that fails says so in the live region
 * and reads the stored mode again, so the group shows what tags will do.
 *
 * Off Android the page says the library exists only in the Android app
 * and calls nothing.
 */
export class MediaRootsComponent extends EnhancedComponent {
    static components = { HeadingComponent };

    static template = xml`
      <div class="media-roots" id="media-roots">
        <HeadingComponent title="t('media.roots.title')" breadcrumbs="breadcrumbs"/>

        <p t-if="!available" class="media-roots__note" t-esc="t('media.android_only')"/>
        <t t-else="">
          <section class="media-roots__limits" id="media-roots-limits">
            <h2 class="media-roots__limits-title" t-esc="t('media.roots.limits_title')"/>
            <p class="media-roots__limits-text" t-esc="t('media.roots.limits')"/>
            <p class="media-roots__limits-text" t-esc="t('media.roots.limits_phone')"/>
          </section>

          <section class="media-roots__source">
            <label class="media-roots__phone">
              <input type="checkbox" id="media-source-phone" class="media-roots__phone-box"
                     aria-describedby="media-source-phone-hint"
                     t-att-checked="state.phone !== null"
                     t-att-aria-disabled="state.phoneBusy ? 'true' : 'false'"
                     t-on-change="onPhoneToggle"/>
              <span class="media-roots__phone-label" t-esc="t('media.roots.phone')"/>
            </label>
            <p class="media-roots__hint" id="media-source-phone-hint" t-esc="t('media.roots.phone_hint')"/>
            <p t-if="state.phone" class="media-roots__line media-roots__phone-line"
               t-att-class="{ 'media-roots__line--error': state.phone.scanError }" t-esc="state.phoneLine"/>
            <div t-if="state.phone and state.phone.scanError === 'denied'" class="media-roots__actions">
              <button type="button" id="media-phone-again" class="media-roots__btn media-roots__phone-again"
                      t-att-aria-disabled="state.phoneBusy ? 'true' : 'false'"
                      t-on-click="onPhoneAgain" t-esc="t('media.roots.phone_again')"/>
            </div>
          </section>

          <ul t-if="state.rows.length" id="media-roots-list" class="media-roots__list">
            <li t-foreach="state.rows" t-as="row" t-key="row.root.id" class="media-roots__root"
                t-att-data-root-id="row.root.id">
              <div class="media-roots__head">
                <strong class="media-roots__name" t-esc="row.root.name"/>
                <span t-if="!row.root.writable" class="media-roots__badge" t-esc="t('media.roots.read_only')"/>
              </div>
              <p class="media-roots__line" t-att-class="{ 'media-roots__line--error': row.root.scanError }"
                 t-esc="row.line"/>
              <div class="media-roots__actions">
                <button t-if="row.again" type="button" class="media-roots__btn media-roots__again"
                        t-att-disabled="state.picking"
                        t-on-click="() => this.onAdd(true)" t-esc="t('media.roots.choose_again')"/>
                <button type="button" class="media-roots__btn media-roots__remove"
                        t-att-aria-label="t('media.roots.remove_aria', { name: row.root.name })"
                        t-on-click="() => this.onRemove(row.root.id)" t-esc="t('media.roots.remove')"/>
              </div>
            </li>
          </ul>
          <p t-elif="state.loaded" id="media-roots-empty" class="media-roots__note" t-esc="t('media.roots.empty')"/>

          <div class="media-roots__actions">
            <button type="button" id="media-root-add" class="media-roots__btn media-roots__btn--primary"
                    t-att-disabled="state.picking"
                    t-on-click="() => this.onAdd(false)" t-esc="t('media.roots.add')"/>
            <button type="button" id="media-rescan" class="media-roots__btn"
                    t-att-disabled="state.scan.phase !== 'idle'"
                    t-on-click="onRescan" t-esc="t('media.rescan')"/>
          </div>
          <p class="media-roots__status" role="status">
            <span t-if="state.message" class="media-roots__message" t-esc="state.message"/>
            <span t-if="liveText" class="sr-only" t-esc="liveText"/>
          </p>
          <p t-if="scanText" class="media-roots__progress" t-esc="scanText"/>

          <fieldset class="media-roots__lock" id="media-tag-lock" aria-describedby="media-tag-lock-hint">
            <legend class="media-roots__lock-title" t-esc="t('media.roots.tag_lock')"/>
            <label class="media-roots__lock-choice">
              <input type="radio" name="media-tag-lock" id="media-tag-lock-play" value="play"
                     class="media-roots__lock-radio"
                     t-att-checked="state.tagLock === 'play'" t-on-change="onTagLock"/>
              <span t-esc="t('media.roots.tag_lock_play')"/>
            </label>
            <label class="media-roots__lock-choice">
              <input type="radio" name="media-tag-lock" id="media-tag-lock-unlock" value="unlock"
                     class="media-roots__lock-radio"
                     t-att-checked="state.tagLock === 'unlock'" t-on-change="onTagLock"/>
              <span t-esc="t('media.roots.tag_lock_unlock')"/>
            </label>
            <p class="media-roots__hint" id="media-tag-lock-hint" t-esc="t('media.roots.tag_lock_hint')"/>
          </fieldset>
        </t>
      </div>
    `;

    declare state: RootsState;
    readonly available = mediaLibraryAvailable();
    private unsubscribe: (() => void) | null = null;

    get breadcrumbs(): Array<{ label: string; url: string }> {
        return [
            { label: t("nav.home"), url: "/" },
            { label: t("nav.options"), url: "/options" },
        ];
    }

    get scanText(): string {
        return scanStatusText(this.state.scan);
    }

    /** The live region's run text: the phase while a run goes on, then the album count. */
    get liveText(): string {
        return this.state.scan.phase === "idle" ? this.state.done : scanPhaseText(this.state.scan);
    }

    setup() {
        this.state = useState<RootsState>({
            rows: [],
            loaded: false,
            scan: this.available ? this.mediaLibrary.state() : IDLE,
            message: "",
            picking: false,
            phone: null,
            phoneLine: "",
            phoneBusy: false,
            done: "",
            tagLock: null,
        });
        onMounted(() => {
            if (!this.available) return;
            this.unsubscribe = this.mediaLibrary.subscribe((s) => this.onScanState(s));
            void this.load();
            void this.loadTagLock();
            this.mediaLibrary.rescanIfStale().catch((e: unknown) => warn("rescan", e));
        });
        onWillUnmount(() => {
            this.unsubscribe?.();
            this.unsubscribe = null;
        });
    }

    private onScanState(s: ScanState): void {
        const ended = s.phase === "idle" && this.state.scan.phase !== "idle";
        if (s.phase !== "idle") this.state.done = "";
        this.state.scan = s;
        if (ended) void this.load(true);
    }

    /**
     * Reads the roots and the albums, and counts each root's albums; the
     * phone root apart from the folders. ended: a run has just ended, so
     * the live region then says the album count.
     */
    private async load(ended = false): Promise<void> {
        try {
            const [roots, albums] = await Promise.all([
                this.mediaLibrary.store.listRoots(),
                this.mediaLibrary.store.listAlbums(),
            ]);
            const counts = new Map<string, number>();
            for (const a of albums) counts.set(a.rootId, (counts.get(a.rootId) ?? 0) + 1);
            const phone = roots.find((r) => r.id === PHONE_ROOT_ID) ?? null;
            this.state.phone = phone;
            this.state.phoneLine = phone ? phoneLine(phone, counts.get(phone.id) ?? 0) : "";
            this.state.rows = roots.filter((r) => r.id !== PHONE_ROOT_ID).map((root) => {
                return {
                    root,
                    line: rowLine(root, counts.get(root.id) ?? 0),
                    again: root.kind === "saf" && (root.scanError === "denied" || root.scanError === "gone"),
                };
            });
            if (ended && this.state.scan.phase === "idle") this.state.done = scanDoneText(albums.length);
        } catch (e) {
            warn("list roots", e);
        } finally {
            this.state.loaded = true;
        }
    }

    /** Opens Android's picker; again: the person asked to pick an errored folder anew. */
    async onAdd(again: boolean): Promise<void> {
        if (this.state.picking) return;
        this.state.picking = true;
        this.state.message = "";
        try {
            const result = await this.mediaLibrary.addRoot();
            this.state.message = addMessage(result, again);
            if (result.kind === "added" || result.kind === "already") await this.load();
        } catch (e) {
            warn("add root", e);
            this.state.message = t("media.roots.add_failed");
        } finally {
            this.state.picking = false;
        }
    }

    async onRemove(id: string): Promise<void> {
        const row = this.state.rows.find((r) => r.root.id === id);
        if (!row) return;
        const { value } = await Dialog.confirm({
            title: t("media.roots.remove"),
            message: t("media.roots.remove_confirm", { name: row.root.name }),
        });
        if (!value) return;
        this.state.message = "";
        try {
            await this.mediaLibrary.removeRoot(id);
        } catch (e) {
            warn("remove root", e);
            this.state.message = t("media.roots.remove_failed");
        }
        await this.load();
    }

    /**
     * Turns the phone source to the box's new state, then lists the roots
     * again and sets the box to whether the source exists: a refusal
     * unchecks it, a change while busy is put back.
     */
    async onPhoneToggle(ev: Event): Promise<void> {
        const box = ev.currentTarget instanceof HTMLInputElement ? ev.currentTarget : null;
        const on = box ? box.checked : this.state.phone === null;
        if (this.state.phoneBusy) {
            if (box) box.checked = this.state.phone !== null;
            return;
        }
        await this.changePhone(on, false);
        if (box) box.checked = this.state.phone !== null;
    }

    /** « Autoriser de nouveau »: asks the access of the existing phone source again. */
    async onPhoneAgain(): Promise<void> {
        if (this.state.phoneBusy || this.state.phone === null) return;
        await this.changePhone(true, true);
    }

    /** Runs setPhoneSource, says its outcome in the live region, then lists the roots again. */
    private async changePhone(on: boolean, again: boolean): Promise<void> {
        this.state.phoneBusy = true;
        this.state.message = "";
        try {
            const result = await this.mediaLibrary.setPhoneSource(on, t("media.roots.phone_name"));
            this.state.message = phoneMessage(result, again);
        } catch (e) {
            warn("phone source", e);
            this.state.message = t("media.roots.phone_failed");
        } finally {
            await this.load();
            this.state.phoneBusy = false;
        }
    }

    /** Reads the stored locked-phone mode; a failed read leaves the group as it is. */
    private async loadTagLock(): Promise<void> {
        try {
            const { mode } = await MediaPlayer.tagLock();
            this.state.tagLock = mode === "unlock" ? "unlock" : "play";
        } catch (e) {
            warn("tag lock", e);
        }
    }

    /** Stores the chosen mode; a failed write says so and shows the stored mode again. */
    async onTagLock(ev: Event): Promise<void> {
        const input = ev.currentTarget instanceof HTMLInputElement ? ev.currentTarget : null;
        const mode: TagLockMode = input?.value === "unlock" ? "unlock" : "play";
        if (mode === this.state.tagLock) return;
        this.state.tagLock = mode;
        this.state.message = "";
        try {
            await MediaPlayer.setTagLock({ mode });
        } catch (e) {
            warn("tag lock", e);
            this.state.message = t("media.roots.tag_lock_failed");
            await this.loadTagLock();
        }
    }

    onRescan(): void {
        this.state.message = "";
        this.mediaLibrary.rescanAll().catch((e: unknown) => {
            warn("rescan", e);
            this.state.message = t("media.roots.error.failed");
        });
    }
}
