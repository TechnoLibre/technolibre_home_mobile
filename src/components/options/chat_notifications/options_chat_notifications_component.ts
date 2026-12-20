import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { App } from "@capacitor/app";
import { Camera, CameraResultType, CameraSource } from "@capacitor/camera";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { LocalNotifications } from "@capacitor/local-notifications";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { useFeatureSection } from "../../../utils/featureSection";
import { useOptionsFold, type OptionsFold } from "../fold/optionsFold";
import { OptionsIconComponent } from "../optionsIcons";
import { t } from "../../../i18n";
import type { PushHealth } from "../../../plugins/chatPushPlugin";
import { decodeQrImage } from "../../../plugins/qrScanPlugin";
import {
    CLIMB_RELEASE_MARGIN,
    CLIMB_THRESHOLDS,
    chatSettings,
    type BrowserMode,
    type ClimbThreshold,
    type NotifyLevel,
} from "../../../services/chat/chatSettings";
import { parseNtfyLink } from "../../../services/chat/chatPushLink";
import { accountReason, reasonText } from "../../../services/chat/chatPushOpen";
import { type AccountCard, OptionsChatPushAccountComponent } from "./options_chat_push_account_component";

/** How often the status panel reads the native state while it is shown. */
export const STATUS_POLL_MS = 5000;

const LEVELS: NotifyLevel[] = [1, 2, 3, 4, 5];
type Climb = { auto: boolean; oneBelow: ClimbThreshold; twoBelow: ClimbThreshold };
const BROWSER_CHOICES: { value: BrowserMode; label: string }[] = [
    { value: "ring", label: "chat.push_browser_ring" },
    { value: "wait", label: "chat.push_browser_wait" },
    { value: "quiet", label: "chat.push_browser_quiet" },
];
const STATE_WORDS = new Set([
    "connected", "connecting", "polling", "error", "off", "ok", "waiting", "session_expired", "no_session",
]);

/**
 * Deletes a camera photo: the copy the camera plugin answers (in the
 * cache) and the original it keeps under the app's external Pictures
 * directory, which bears the same file name. A file already gone is no
 * failure.
 */
async function forgetPhoto(path: string): Promise<void> {
    const name = path.slice(path.lastIndexOf("/") + 1);
    const targets = [{ path }, ...(name ? [{ path: `Pictures/${name}`, directory: Directory.External }] : [])];
    for (const target of targets) {
        try {
            await Filesystem.deleteFile(target);
        } catch {
            // Already gone, or never there
        }
    }
}

/**
 * The colour of the listening state's dot: "off" before the first read and
 * at level 5 (mode off), "warn" while an ntfy is in error or an account
 * fails (error, session expired, no session), "ok" otherwise.
 */
export function listeningTone(h: PushHealth | null): "ok" | "warn" | "off" {
    if (!h || h.mode === "off") return "off";
    const failing = (state: string): boolean => state === "error" || state === "session_expired" || state === "no_session";
    if (h.ntfys.some((n) => n.state === "error") || h.accounts.some((a) => failing(a.state))) return "warn";
    return "ok";
}

const word = (state: string): string => t(STATE_WORDS.has(state) ? "chat.push_state_" + state : "chat.push_state_unknown");

/**
 * The closed-app notification settings of the chat, in screen order: the
 * listening state (a dot coloured by listeningTone and the native state's
 * lines, read every STATUS_POLL_MS while the section is open); the level,
 * with the level native code applies when the battery made it climb; the
 * climbing switch and its two thresholds; the browser mode; the ntfy of
 * each account (scanned or pasted link, Odoo-side address) followed by its
 * preferences (OptionsChatPushAccountComponent); then « also apply to the
 * accounts without ntfy », which a pasted link reads. Everything goes
 * through ChatPush; the ntfy token passes from the link to native code and
 * is never kept or logged here.
 */
export class OptionsChatNotificationsComponent extends EnhancedComponent {
    static components = { OptionsChatPushAccountComponent, OptionsIconComponent };

    fold!: OptionsFold;

    static template = xml`
    <li id="chat-notifications" class="options-list__item options-fold options-sync" t-att-class="{ 'options-fold--open': state.expanded }" t-att-hidden="props.hidden">
      <div class="options-fold__header" role="button" tabindex="0"
           t-att-aria-expanded="state.expanded ? 'true' : 'false'" aria-controls="options-chat-notifications__body"
           t-on-click="() => this.fold.toggle()" t-on-keydown="(ev) => this.fold.onKey(ev)">
        <t t-slot="icon"/>
        <span class="options-fold__title" t-esc="t('chat.push_title')"/>
        <span t-if="props.status" class="options-fold__status" t-esc="props.status"/>
        <span class="options-fold__chevron" aria-hidden="true"><OptionsIconComponent name="'chevron'"/></span>
      </div>
      <t t-slot="aside"/>
      <div t-if="state.expanded" id="options-chat-notifications__body" class="options-fold__body options-sync__body">
        <p class="options-fold__intro" t-esc="t('options.intro.chat-notifications')"/>
        <p t-if="!state.available" class="options-sync__info" t-esc="t('chat.push_unavailable')"/>
        <t t-else="">
          <div class="chat-notifications__listening">
            <div class="chat-notifications__listening-head">
              <span t-att-class="'chat-notifications__dot chat-notifications__dot--' + tone()" aria-hidden="true"/>
              <h4 t-esc="t('chat.push_status')"/>
            </div>
            <ul class="chat-notifications__status" role="status">
              <li t-foreach="statusLines()" t-as="line" t-key="line_index" t-esc="line"/>
            </ul>
            <button type="button" class="options-button" t-att-disabled="state.busy" t-on-click="onCheckNow" t-esc="t('chat.push_check_now')"/>
          </div>

          <div class="options-group">
            <h4 class="options-group__title" t-esc="t('chat.push_level')"/>
            <div class="chat-notifications__levels" role="radiogroup" t-att-aria-label="t('chat.push_level')">
              <button t-foreach="levels()" t-as="l" t-key="l.value" type="button" class="chat-notifications__level"
                      role="radio" t-att-aria-checked="state.level === l.value ? 'true' : 'false'"
                      t-att-class="{'chat-notifications__level--on': state.level === l.value}"
                      t-att-disabled="state.busy" t-on-click="() => this.onLevel(l.value)">
                <span class="chat-notifications__level-name" t-esc="t(l.label)"/>
                <span class="chat-notifications__level-desc" t-esc="t(l.description)"/>
              </button>
            </div>
            <p t-if="effectiveLine()" class="options-sync__info" role="status" t-esc="effectiveLine()"/>
            <p t-if="state.exemptionPending" class="options-sync__info" role="status" t-esc="t('chat.push_exemption_pending')"/>
            <div t-if="state.exemptionRefused" class="chat-notifications__refused options-banner" role="alert">
              <p class="options-sync__info" t-esc="t('chat.push_exemption_refused')"/>
              <button type="button" class="options-button" t-on-click="onUseLevel3" t-esc="t('chat.push_use_level_3')"/>
            </div>
            <p t-if="state.permDenied" class="options-sync__info options-banner chat-notifications__alarm" role="alert" t-esc="t('chat.push_perm_denied')"/>
          </div>

          <div class="options-group">
            <label class="options-check">
              <input type="checkbox" t-att-checked="state.climb.auto" t-on-change="onClimbAuto" />
              <t t-esc="t('chat.push_climb_auto')"/>
            </label>
            <div class="options-pair">
              <label class="options-field">
                <span class="options-field__label" t-esc="t('chat.push_climb_one')"/>
                <select class="chat-notifications__field" t-att-disabled="!state.climb.auto" t-on-change="onClimbOne">
                  <option t-foreach="thresholds()" t-as="th" t-key="th.value" t-att-value="th.value"
                          t-att-selected="state.climb.oneBelow === th.value" t-esc="th.label"/>
                </select>
              </label>
              <label class="options-field">
                <span class="options-field__label" t-esc="t('chat.push_climb_two')"/>
                <select class="chat-notifications__field" t-att-disabled="!state.climb.auto" t-on-change="onClimbTwo">
                  <option t-foreach="thresholds()" t-as="th" t-key="th.value" t-att-value="th.value"
                          t-att-selected="state.climb.twoBelow === th.value" t-esc="th.label"/>
                </select>
              </label>
            </div>
          </div>

          <div class="options-group">
            <h4 class="options-group__title" t-esc="t('chat.push_browser')"/>
            <div class="options-segmented" role="radiogroup" t-att-aria-label="t('chat.push_browser')">
              <button t-foreach="browserChoices" t-as="b" t-key="b.value" type="button" class="options-segmented__item" role="radio"
                      t-att-aria-checked="state.browserMode === b.value ? 'true' : 'false'"
                      t-att-disabled="state.busy" t-on-click="() => this.onBrowserMode(b.value)" t-esc="t(b.label)"/>
            </div>
          </div>

          <section t-foreach="state.accounts" t-as="a" t-key="a.configId" class="chat-notifications__card">
            <h4 t-esc="a.label"/>
            <p class="options-sync__info" t-esc="t('chat.push_account_ntfy', { url: a.ntfyUrl || t('chat.push_ntfy_none') })"/>
            <p t-if="a.ntfyUrl" class="options-sync__info"
               t-esc="a.registeredAt ? t('chat.push_registered') : t('chat.push_not_registered')"/>
            <p t-if="a.ntfyUrl and a.registrationError" class="options-sync__info chat-notifications__alarm"
               t-esc="t(a.registrationError)"/>
            <p t-if="a.ntfyUrl" class="options-sync__info"
               t-esc="t(a.appPush ? 'chat.push_actions_full' : 'chat.push_actions_no_react')"/>
            <div class="chat-notifications__actions">
              <button type="button" class="options-button" t-att-disabled="state.busy"
                      t-on-click="() => this.onScan(a.configId)" t-esc="t('chat.push_scan')"/>
              <button type="button" class="options-button" t-att-disabled="state.busy"
                      t-on-click="() => this.onTogglePaste(a.configId)" t-esc="t('chat.push_paste')"/>
            </div>
            <div t-if="a.pasteOpen" class="chat-notifications__paste">
              <input type="url" class="chat-notifications__field" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"
                     t-att-placeholder="t('chat.push_paste_placeholder')" t-att-value="a.paste"
                     t-on-input="(ev) => this.onPasteInput(a.configId, ev)"/>
              <button type="button" class="options-button" t-att-disabled="state.busy or !a.paste"
                      t-on-click="() => this.onPasteApply(a.configId)" t-esc="t('chat.push_apply')"/>
            </div>
            <label t-if="a.ntfyUrl" class="options-field chat-notifications__odoo-url">
              <span class="options-field__label" t-esc="t('chat.push_odoo_url')"/>
              <input type="url" class="chat-notifications__field" autocomplete="off" autocapitalize="off" spellcheck="false"
                     t-att-value="a.odooUrl" t-on-change="(ev) => this.onOdooUrl(a.configId, ev)"/>
            </label>
            <OptionsChatPushAccountComponent card="a" push="chatService.push" native="native" pushFlags="a.pushFlags"/>
            <button t-if="a.ntfyUrl" type="button" class="options-danger" t-att-disabled="state.busy"
                    t-on-click="() => this.onRemove(a.configId)" t-esc="t('chat.push_remove')"/>
          </section>
          <label class="options-check">
            <input type="checkbox" id="chat-notifications__apply-others" t-att-checked="state.applyOthers" t-on-change="onApplyOthers" />
            <t t-esc="t('chat.push_apply_others')"/>
          </label>
          <p t-if="state.message" class="options-sync__info options-banner" role="alert" t-esc="state.message"/>
        </t>
      </div>
    </li>
  `;

    browserChoices = BROWSER_CHOICES;
    private destroyed = false;
    private timer: ReturnType<typeof setInterval> | null = null;
    /** The level onLevel is choosing, null once it settled. */
    private levelAsked: NotifyLevel | null = null;
    private appState: Promise<{ remove: () => Promise<void> }> | undefined;
    /** The climb last asked for while its save is queued, null once it settled. */
    private wantedClimb: Climb | null = null;
    /**
     * Where the exemption request of onLevel stands: "asking" until the
     * system dialog is launched (the notification right may be asked
     * first, and its own dialog resumes the app), "launched" until a
     * resume reads Android's answer, "idle" otherwise.
     */
    private exemptionStage: "idle" | "asking" | "launched" = "idle";

    setup() {
        const settings = chatSettings();
        this.state = useState({
            expanded: false,
            available: true,
            realtime: false,
            level: settings.notifyLevel as NotifyLevel,
            climb: { auto: settings.climbAuto, oneBelow: settings.climbOneBelow, twoBelow: settings.climbTwoBelow },
            browserMode: settings.browserMode,
            accounts: [] as AccountCard[],
            applyOthers: true,
            busy: false,
            message: "",
            permDenied: false,
            exemptionRefused: false,
            exemptionPending: false,
            health: null as PushHealth | null,
        });
        // The state is read every STATUS_POLL_MS while the section is open, never while closed.
        this.fold = useOptionsFold("chat-notifications", {
            isOpen: () => this.state.expanded,
            setOpen: (open) => {
                this.state.expanded = open;
                if (open) this.startPolling();
                else this.stopPolling();
            },
        });
        useFeatureSection("chat-notifications", () => this.fold.open(false));
        onMounted(() => void this.load());
        // The exemption dialog is the system's: its answer is read when the app comes back
        this.appState = App.addListener("appStateChange", ({ isActive }) => (isActive ? this.refreshExemption() : undefined));
        onWillUnmount(() => {
            this.destroyed = true;
            this.stopPolling();
            void Promise.resolve(this.appState).then((h) => h?.remove()).catch(() => {});
        });
    }

    get native() {
        return this.chatService.push.native;
    }

    toggleExpanded(): void {
        this.fold.toggle();
    }

    /** The levels offered: 1 and 2 only on a build with the permanent service. */
    levels(): { value: NotifyLevel; label: string; description: string }[] {
        return LEVELS.filter((l) => l > 2 || this.state.realtime).map((l) => ({
            value: l,
            label: `chat.push_level_${l}`,
            description: `chat.push_level_${l}_desc`,
        }));
    }

    /** Reads what the section shows: the build's capability, the accounts with their ntfy, the native state. */
    async load(): Promise<void> {
        const native = this.native;
        if (!native) {
            this.state.available = false;
            return;
        }
        this.state.available = true;
        try {
            this.state.realtime = (await native.capabilities()).realtime;
        } catch (e) {
            console.warn("chat notifications: capabilities unreadable", e instanceof Error ? e.message : String(e));
            this.state.realtime = false;
        }
        const settings = chatSettings();
        this.state.level = settings.notifyLevel;
        this.state.climb = { auto: settings.climbAuto, oneBelow: settings.climbOneBelow, twoBelow: settings.climbTwoBelow };
        this.state.browserMode = settings.browserMode;
        await this.loadAccounts();
        await this.refreshExemption();
        await this.refreshStatus();
    }

    /**
     * Whether to say the exemption is refused: a level 1 or 2 chosen on a
     * realtime build, and Android not exempting the app now. The level is
     * the one onLevel is choosing while it runs (levelAsked), since the
     * system dialog's return can come before setLevel settles. Read on
     * mount and each time the app comes back to the front; an unreadable
     * state changes nothing. While onLevel has not launched the exemption
     * dialog yet (exemptionStage "asking"), a resume is the notification
     * right's dialog closing and concludes nothing: the line stays pending.
     * The first read after the launch is Android's answer and ends the wait.
     */
    async refreshExemption(): Promise<void> {
        const native = this.native;
        if (!native || this.exemptionStage === "asking") return;
        const level = this.levelAsked ?? this.state.level;
        if (level > 2 || !this.state.realtime) {
            this.endExemptionWait(false);
            return;
        }
        try {
            const exempt = (await native.batteryExempt()).exempt;
            if (!this.destroyed) this.endExemptionWait(!exempt);
        } catch (e) {
            console.warn("chat notifications: exemption unreadable", e instanceof Error ? e.message : String(e));
        }
    }

    /** Ends the exemption wait: the pending line goes, the refusal line follows refused. */
    private endExemptionWait(refused: boolean): void {
        this.exemptionStage = "idle";
        this.state.exemptionPending = false;
        this.state.exemptionRefused = refused;
    }

    /** The cards, rebuilt from the sources and their push rows; a card keeps what is being typed. */
    private async loadAccounts(): Promise<void> {
        try {
            const [sources, rows] = await Promise.all([this.chatService.sources({ online: false }), this.chatService.repo.pushRows()]);
            const features = await Promise.all(sources.map((s) => this.chatService.features(s.configId)));
            const browserMode = chatSettings().browserMode;
            if (this.destroyed) return;
            const before = new Map<string, AccountCard>(this.state.accounts.map((a: AccountCard) => [a.configId, a]));
            this.state.accounts = sources.map((s, i) => {
                const r = rows.find((x) => x.configId === s.configId);
                const old = before.get(s.configId);
                return {
                    configId: s.configId,
                    label: s.label,
                    ntfyUrl: r?.ntfyUrl ?? null,
                    odooUrl: r?.odooNtfyUrl ?? "",
                    lockScreen: r?.lockScreen ?? "hidden_locked",
                    registeredAt: r?.registeredAt ?? null,
                    registrationError: this.chatService.push.registrationError(s.configId),
                    appPush: features[i].appPush,
                    pushFlags: features[i].pushFlags,
                    filter: r?.filter ?? "all",
                    inboxNotify: r?.inboxNotify ?? true,
                    inboxMentions: r?.inboxMentions ?? false,
                    quietOn: r?.quietOn ?? false,
                    quietFrom: r?.quietFrom ?? 1320,
                    quietTo: r?.quietTo ?? 420,
                    browserMode,
                    paste: old?.paste ?? "",
                    pasteOpen: old?.pasteOpen ?? false,
                };
            });
        } catch (e) {
            console.warn("chat notifications: accounts unreadable", e instanceof Error ? e.message : String(e));
        }
    }

    private card(configId: string): AccountCard | undefined {
        return this.state.accounts.find((a: AccountCard) => a.configId === configId);
    }

    /**
     * Allowed when the system says so, asked once if it still can be.
     * Answers whether notifications may show; a failure of the plugin
     * counts as allowed, the native state tells the truth.
     */
    private async ensurePermission(): Promise<boolean> {
        try {
            const { display } = await LocalNotifications.checkPermissions();
            let shown = display;
            if (display === "prompt" || display === "prompt-with-rationale") shown = (await LocalNotifications.requestPermissions()).display;
            return shown === "granted";
        } catch {
            return true;
        }
    }

    /**
     * Chooses a level. Levels 1 to 4 ask for the notification right; 1 and 2
     * also request the battery exemption from the system dialog when the
     * app lacks it, and keep the level whatever the answer. The exemption
     * is read first, before any dialog: from the choice of a level 1 or 2
     * on a realtime build, for an app not exempt, until Android's answer,
     * the screen shows the exemption as pending (exemptionPending); an app
     * already exempt shows no wait, even while the notification dialog is
     * open. The answer is read when the app resumes after the dialog
     * (refreshExemption), which then says what a refusal costs and offers
     * level 3.
     */
    async onLevel(level: NotifyLevel): Promise<void> {
        const native = this.native;
        if (!native || this.state.busy) return;
        this.state.busy = true;
        this.state.message = "";
        this.state.exemptionRefused = false;
        const mayAsk = level <= 2 && this.state.realtime;
        // "asking" from the start: no resume concludes before the exemption is read
        this.state.exemptionPending = false;
        this.exemptionStage = mayAsk ? "asking" : "idle";
        this.levelAsked = level;
        let failed = false;
        try {
            const needsExemption = level <= 2 && !(await native.batteryExempt()).exempt;
            const asks = mayAsk && needsExemption;
            if (mayAsk && !asks) this.endExemptionWait(false);
            this.state.exemptionPending = asks;
            this.state.permDenied = level <= 4 ? !(await this.ensurePermission()) : false;
            if (needsExemption) {
                // The dialog opens over the app: the next resume is its answer
                if (asks) this.exemptionStage = "launched";
                try {
                    await native.requestBatteryExemption();
                } catch (e) {
                    // No dialog opened: no resume will answer
                    this.exemptionStage = "idle";
                    throw e;
                }
            }
            await this.chatService.push.setLevel(level);
            this.state.level = level;
        } catch (e) {
            failed = true;
            this.fail(e);
        } finally {
            this.levelAsked = null;
            this.state.busy = false;
        }
        // A refused level leaves the one before, whose refusal line is read again;
        // a dialog still open answers on its own resume
        if (failed && this.exemptionStage !== "launched") {
            this.exemptionStage = "idle";
            await this.refreshExemption();
        }
        await this.refreshStatus();
    }

    async onUseLevel3(): Promise<void> {
        this.state.exemptionRefused = false;
        await this.onLevel(3);
    }

    onApplyOthers(ev: { target: any }): void {
        this.state.applyOthers = !!ev.target.checked;
    }

    onTogglePaste(configId: string): void {
        const card = this.card(configId);
        if (card) card.pasteOpen = !card.pasteOpen;
    }

    onPasteInput(configId: string, ev: { target: any }): void {
        const card = this.card(configId);
        if (card) card.paste = String(ev.target.value ?? "");
    }

    /** Applies the link typed in the account's field. */
    async onPasteApply(configId: string): Promise<void> {
        const card = this.card(configId);
        if (!card) return;
        await this.applyText(configId, card.paste);
    }

    /**
     * Reads a QR code from a photo (the camera's, decoded by
     * QrScan.decodeImage) and applies the link it carries. The photo holds
     * the token: it goes once read, whatever the answer (forgetPhoto).
     */
    async onScan(configId: string): Promise<void> {
        if (!this.native || this.state.busy) return;
        let path: string | undefined;
        try {
            const photo = await Camera.getPhoto({ quality: 90, allowEditing: false, resultType: CameraResultType.Uri, source: CameraSource.Camera });
            path = photo.path;
        } catch {
            // The user cancelled the camera: nothing to do
            return;
        }
        if (!path) return;
        let text: string | null;
        try {
            text = await decodeQrImage(path);
        } catch (e) {
            this.fail(e);
            return;
        } finally {
            await forgetPhoto(path);
        }
        if (text === null) {
            this.state.message = t("chat.push_qr_none");
            return;
        }
        await this.applyText(configId, text);
    }

    /**
     * Parses a link and applies it to the account, and to the accounts
     * without an ntfy when « Appliquer aussi aux comptes sans ntfy » is
     * checked. An invalid link changes nothing.
     */
    private async applyText(configId: string, text: string): Promise<void> {
        if (this.state.busy) return;
        const link = parseNtfyLink(text);
        if (!link) {
            this.state.message = t("chat.push_link_bad");
            return;
        }
        this.state.busy = true;
        this.state.message = "";
        try {
            const others = this.state.applyOthers
                ? this.state.accounts.filter((a: AccountCard) => a.configId !== configId && !a.ntfyUrl).map((a: AccountCard) => a.configId)
                : [];
            this.state.permDenied = !(await this.ensurePermission());
            const answer = await this.chatService.push.applyLink([configId, ...others], link);
            if (answer.ok) {
                this.state.message = t("chat.push_applied");
                const card = this.card(configId);
                if (card) {
                    card.paste = "";
                    card.pasteOpen = false;
                }
            } else {
                this.state.message = t("chat.push_apply_failed", { reason: reasonText(answer.reason) });
            }
        } catch (e) {
            this.fail(e);
        } finally {
            this.state.busy = false;
        }
        await this.loadAccounts();
        await this.refreshStatus();
    }

    async onRemove(configId: string): Promise<void> {
        if (this.state.busy) return;
        this.state.busy = true;
        this.state.message = "";
        try {
            await this.chatService.push.removeNtfy(configId);
        } catch (e) {
            this.fail(e);
        } finally {
            this.state.busy = false;
        }
        await this.loadAccounts();
        await this.refreshStatus();
    }

    /** Saves the address of ntfy as Odoo reaches it; blank means the phone's own. */
    async onOdooUrl(configId: string, ev: { target: any }): Promise<void> {
        const value = String(ev.target.value ?? "");
        this.state.message = "";
        try {
            await this.chatService.push.setOdooUrl(configId, value);
        } catch (e) {
            const bad = e instanceof Error && e.message.includes("http(s)");
            if (bad) this.state.message = t("chat.push_odoo_url_bad");
            else this.fail(e);
        }
        await this.loadAccounts();
    }

    /** The thresholds offered for climbing, 0 worded « none ». */
    thresholds(): { value: ClimbThreshold; label: string }[] {
        return CLIMB_THRESHOLDS.map((v) => ({ value: v, label: v === 0 ? t("chat.push_climb_none") : `${v} %` }));
    }

    /** The climb a new change builds on: the one queued last, else the one saved. */
    private climbAsked(): Climb {
        const c = this.wantedClimb ?? this.state.climb;
        return { auto: c.auto, oneBelow: c.oneBelow, twoBelow: c.twoBelow };
    }

    /**
     * Saves the whole climb tuple; state.climb takes it once saved. ChatPush
     * saves one change after the other, so the tuple stays the base of the
     * next change until it settles (wantedClimb). A refused one leaves
     * state.climb on what the settings hold: ChatPush stores the climb
     * before native code may refuse the mirror, and native code keeps it
     * when the refusal comes after its own store.
     */
    private async saveClimb(climb: Climb): Promise<void> {
        this.state.message = "";
        this.wantedClimb = climb;
        try {
            await this.chatService.push.setClimb(climb);
            this.state.climb = climb;
        } catch (e) {
            this.fail(e);
            const s = chatSettings();
            this.state.climb = { auto: s.climbAuto, oneBelow: s.climbOneBelow, twoBelow: s.climbTwoBelow };
        } finally {
            if (this.wantedClimb === climb) this.wantedClimb = null;
        }
    }

    async onClimbAuto(ev: { target: any }): Promise<void> {
        await this.saveClimb({ ...this.climbAsked(), auto: !!ev.target.checked });
    }

    /** A value outside CLIMB_THRESHOLDS changes nothing. */
    private thresholdOf(ev: { target: any }): ClimbThreshold | null {
        const v = Number(ev.target.value);
        return CLIMB_THRESHOLDS.includes(v as ClimbThreshold) ? (v as ClimbThreshold) : null;
    }

    async onClimbOne(ev: { target: any }): Promise<void> {
        const v = this.thresholdOf(ev);
        if (v !== null) await this.saveClimb({ ...this.climbAsked(), oneBelow: v });
    }

    async onClimbTwo(ev: { target: any }): Promise<void> {
        const v = this.thresholdOf(ev);
        if (v !== null) await this.saveClimb({ ...this.climbAsked(), twoBelow: v });
    }

    /**
     * Saves the browser mode; ChatPush marks every account's device again.
     * The cards then follow the mode the settings hold, whose marks still
     * owed each card shows, even when native code refused the mirror.
     */
    async onBrowserMode(mode: BrowserMode): Promise<void> {
        if (this.state.busy) return;
        this.state.busy = true;
        this.state.message = "";
        try {
            await this.chatService.push.setBrowserMode(mode);
        } catch (e) {
            this.fail(e);
        } finally {
            this.state.busy = false;
        }
        this.state.browserMode = chatSettings().browserMode;
        await this.loadAccounts();
    }

    async onCheckNow(): Promise<void> {
        const native = this.native;
        if (!native || this.state.busy) return;
        this.state.busy = true;
        try {
            await native.checkNow();
        } catch (e) {
            this.fail(e);
        } finally {
            this.state.busy = false;
        }
        await this.refreshStatus();
    }

    /**
     * « En ce moment : niveau N (why) » while native code applies a level
     * the battery climbed to (climbReason); null otherwise, a build that
     * maps 1 and 2 to 3 included. A threshold reason names the threshold
     * the stored settings hold, which is what the mirror hands native
     * code (a refused publish keeps it there), not the one on screen, and
     * the percentage that releases it (CLIMB_RELEASE_MARGIN above): the
     * wording holds both under the threshold and while the margin keeps
     * the climb, which health does not tell apart.
     */
    effectiveLine(): string | null {
        const h: PushHealth | null = this.state.health;
        if (!h?.climbReason) return null;
        const settings = chatSettings();
        const pct = h.climbReason === "below_two" ? settings.climbTwoBelow : settings.climbOneBelow;
        const why = h.climbReason === "saver"
            ? t("chat.push_effective_saver")
            : t("chat.push_effective_below", { pct: String(pct), release: String(pct + CLIMB_RELEASE_MARGIN) });
        return t("chat.push_effective", { level: String(h.effectiveLevel), why });
    }

    /** Reads the native state into the panel; a failed read leaves the last one. */
    async refreshStatus(): Promise<void> {
        const native = this.native;
        if (!native) return;
        try {
            const health = await native.status();
            if (!this.destroyed) this.state.health = health;
        } catch (e) {
            console.warn("chat notifications: status unreadable", e instanceof Error ? e.message : String(e));
        }
    }

    /** Reads the state now, then every STATUS_POLL_MS until stopPolling; once. */
    startPolling(): void {
        if (this.timer !== null || !this.native) return;
        void this.refreshStatus();
        this.timer = setInterval(() => void this.refreshStatus(), STATUS_POLL_MS);
    }

    stopPolling(): void {
        if (this.timer === null) return;
        clearInterval(this.timer);
        this.timer = null;
    }

    /** The tone of the listening state's dot, from the last state read. */
    tone(): "ok" | "warn" | "off" {
        return listeningTone(this.state.health);
    }

    /** The panel's lines: each ntfy and each account with its state and reason in words, then the counters of lost messages. */
    statusLines(): string[] {
        const h: PushHealth | null = this.state.health;
        if (!h) return [t("chat.push_status_none")];
        const labelOf = (configId: string): string => this.card(configId)?.label ?? configId.split("|")[0];
        const lines: string[] = [];
        const reasoned = (base: string, reason: string | null, failing: boolean): string =>
            failing || reason ? `${base} — ${reasonText(reason ?? "unreachable")}` : base;
        for (const n of h.ntfys) {
            lines.push(reasoned(t("chat.push_status_ntfy", { url: n.url, state: word(n.state) }), n.reason, n.state === "error"));
        }
        for (const a of h.accounts) {
            const failing = a.state === "error" || a.state === "session_expired" || a.state === "no_session";
            lines.push(reasoned(t("chat.push_status_account", { server: labelOf(a.configId), state: word(a.state) }), accountReason(a) ?? (failing ? a.state : null), failing));
        }
        if (h.faults > 0) lines.push(t("chat.push_status_faults", { n: String(h.faults) }));
        if (h.heldLost > 0) lines.push(t("chat.push_status_held_lost", { n: String(h.heldLost) }));
        if (h.undecryptable > 0) lines.push(t("chat.push_status_undecryptable", { n: String(h.undecryptable) }));
        return lines;
    }

    private fail(e: unknown): void {
        console.warn("chat notifications:", e instanceof Error ? e.message : String(e));
        this.state.message = t("chat.push_action_failed");
    }
}
