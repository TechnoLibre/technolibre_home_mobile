import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { t } from "../../../i18n";
import { HeadingComponent } from "../../heading/heading_component";
import { mediaLibraryAvailable } from "../../../plugins/mediaLibraryPlugin";
import type { AddRootResult, ScanState } from "../../../services/media/mediaLibraryService";
import type { MediaRoot } from "../../../services/media/mediaLibraryStore";

/** A root as the page lists it. */
interface RootRow {
    root: MediaRoot;
    /** The state line: the scan error, the album count, or "not scanned yet". */
    line: string;
    /** Whether the line offers to pick the folder again (permission lost, folder moved). */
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
    /** The album count said once a run has ended, "" until then and while a run goes on. */
    done: string;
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
        case "denied": return t("media.roots.error.denied");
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
 *
 * « Ajouter un dossier » and « Choisir de nouveau » both call addRoot: the
 * picker decides which folder comes back. The same folder answers
 * `already`, its grant taken again and a run started; another folder is a
 * new root and the errored one stays listed until « Retirer ». Removing
 * asks first and says the files stay on the phone.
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
          </section>

          <ul t-if="state.rows.length" class="media-roots__list">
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
          <p t-elif="state.loaded" class="media-roots__note" t-esc="t('media.roots.empty')"/>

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
            done: "",
        });
        onMounted(() => {
            if (!this.available) return;
            this.unsubscribe = this.mediaLibrary.subscribe((s) => this.onScanState(s));
            void this.load();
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
     * Reads the roots and the albums, and counts each root's albums. ended:
     * a run has just ended, so the live region then says the album count.
     */
    private async load(ended = false): Promise<void> {
        try {
            const [roots, albums] = await Promise.all([
                this.mediaLibrary.store.listRoots(),
                this.mediaLibrary.store.listAlbums(),
            ]);
            const counts = new Map<string, number>();
            for (const a of albums) counts.set(a.rootId, (counts.get(a.rootId) ?? 0) + 1);
            this.state.rows = roots.map((root) => {
                return {
                    root,
                    line: rowLine(root, counts.get(root.id) ?? 0),
                    again: root.scanError === "denied" || root.scanError === "gone",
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

    onRescan(): void {
        this.state.message = "";
        this.mediaLibrary.rescanAll().catch((e: unknown) => {
            warn("rescan", e);
            this.state.message = t("media.roots.error.failed");
        });
    }
}
