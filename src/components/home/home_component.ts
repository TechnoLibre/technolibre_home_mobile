import {onMounted, onWillUnmount, useState, xml} from "@odoo/owl";
import {Dialog} from "@capacitor/dialog";

import {EnhancedComponent} from "../../js/enhancedComponent";
import {Events} from "../../constants/events";
import {Note} from "../../models/note";
import {Tag} from "../../models/tag";
import {
    HOME_SHORTCUT_ICONS,
    homePrefs,
    OWN_SHORTCUT_ICONS,
    removeOwnShortcut,
    saveHomePrefs,
    type HomePrefs,
    type HomeShortcutId,
    type OwnShortcut,
} from "../../models/homePrefs";
import {homeShortcutName} from "./home_shortcuts";
import {HomeWidgetsComponent} from "./home_widgets_component";
import {openOdooApplication} from "../../utils/openOdooApplication";
import {openOfTarget, ownKindName, resolveOwnShortcuts, type ResolvedTarget, type TargetOpen} from "./home_targets";

// @ts-ignore
import CompanyLogo from "../../assets/company_logo.png";

const ENV = {
    // @ts-ignore
    TITLE: import.meta.env.VITE_TITLE ?? "TITLE",
};

/** A shortcut as the home page draws it: its icon, name, accessible name and badge. */
interface ShownShortcut {
    /** A built-in id, or an own shortcut's (ownShortcutId). */
    id: string;
    icon: string;
    name: string;
    aria: string;
    /** The count on its badge; 0 for none. */
    badge: number;
    /** True when the badge counts unread messages, drawn in the error colour. */
    unread: boolean;
    /** An own shortcut: its name may be long, held to two lines. */
    own: boolean;
    /** An own shortcut whose target is gone: a touch offers to remove it. */
    missing: boolean;
}

// Captured at module load — first time this file is evaluated, which
// happens on the very first render of the home component (also the
// app's startup point). We keep both the formatted string for display
// and the timestamp for live uptime math.
const STARTUP_AT = Date.now();
const STARTUP_TIME = new Date(STARTUP_AT).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
});

interface HomeState {
    title: string;
    spinning: boolean;
    noteCount: number;
    appCount: number;
    serverCount: number;
    quickNotes: Note[];
    rootTags: Tag[];
    loaded: boolean;
    uptime: string;
    telephoneParDefaut: boolean;
    chatUnread: number;
    /** What each own shortcut leads to, by id, once read (resolveOwnShortcuts); absent until then. */
    ownTargets: Record<string, ResolvedTarget>;
}

export class HomeComponent extends EnhancedComponent {
    declare state: HomeState;

    // Module-level constants exposed to the static template so the xml`...`
    // literal stays interpolation-free and AOT-precompilable.
    companyLogo = CompanyLogo;
    startupTime = STARTUP_TIME;
    /** The layout read when the page mounts (homePrefs): the page draws once, already laid out. */
    prefs: HomePrefs = homePrefs();

    static template = xml`
    <div id="home-component">
      <div id="home-header">
        <img id="logo" t-att-src="companyLogo" t-att-alt="t('aria.erplibre_logo')"
             role="button"
             tabindex="0"
             t-att-aria-label="t('button.spin_logo')"
             t-att-class="{'logo--spinning': state.spinning}"
             t-on-click="onLogoClick"
             t-on-keydown="(ev) => (ev.key === 'Enter' || ev.key === ' ') ? onLogoClick() : null"
             t-on-animationend="onSpinEnd" />
        <h1 id="title" t-esc="state.title" />
      </div>

      <div id="home-stats" t-if="prefs.sections.stats and state.loaded" t-att-aria-label="t('label.statistics')">
        <span class="home-stats__item">
          <span class="home-stats__value" t-esc="state.noteCount" />
          <span class="home-stats__label"> <t t-esc="state.noteCount !== 1 ? t('label.notes') : t('label.note')"/></span>
        </span>
        <span class="home-stats__sep" aria-hidden="true">·</span>
        <span class="home-stats__item">
          <span class="home-stats__value" t-esc="state.appCount" />
          <span class="home-stats__label"> <t t-esc="state.appCount !== 1 ? t('label.apps') : t('label.app')"/> <t t-esc="t('label.odoo')"/></span>
        </span>
        <span class="home-stats__sep" aria-hidden="true">·</span>
        <span class="home-stats__item">
          <span class="home-stats__value" t-esc="state.serverCount" />
          <span class="home-stats__label"> <t t-esc="state.serverCount !== 1 ? t('label.servers') : t('label.server')"/></span>
        </span>
        <t t-set="activeCount" t-value="deploymentService.deployments.length" />
        <t t-if="activeCount > 0">
          <span class="home-stats__sep" aria-hidden="true">·</span>
          <span class="home-stats__item home-stats__item--deploy">
            <span class="home-stats__deploy-dot" aria-hidden="true"/>
            <span class="home-stats__value" t-esc="activeCount" />
            <span class="home-stats__label"> <t t-esc="activeCount !== 1 ? t('label.deployments') : t('label.deployment')"/></span>
          </span>
        </t>
      </div>

      <ul id="home-actions" t-if="shownShortcuts.length" role="list"
          t-att-class="'home-actions--' + prefs.layout + ' home-actions--icons-' + prefs.iconSize">
        <li t-foreach="shownShortcuts" t-as="s" t-key="s.id" class="home-actions__item">
          <button type="button" class="home-action-card"
                  t-att-class="{ 'home-action-card--accent': s.id === 'new', 'home-action-card--missing': s.missing }"
                  t-att-id="'home-shortcut-' + s.id"
                  t-att-data-shortcut="s.id"
                  t-att-aria-label="s.aria"
                  t-on-click="() => this.onShortcut(s.id)">
            <span class="home-action-card__icon" aria-hidden="true" t-esc="s.icon"/>
            <span class="home-action-card__label" t-att-class="{ 'home-action-card__label--own': s.own }" t-esc="s.name"/>
            <span t-if="s.badge > 0" class="home-action-card__badge"
                  t-att-class="{ 'home-action-card__badge--unread': s.unread }"
                  t-esc="s.badge" aria-hidden="true"/>
          </button>
        </li>
      </ul>
      <button t-else="" type="button" id="home-customize" class="home-customize"
              t-on-click="onCustomizeClick" t-esc="t('home_custom.title')"/>

      <HomeWidgetsComponent t-if="anyWidget" widgets="prefs.widgets"/>

      <div id="home-quick-notes" t-if="prefs.sections.quickNotes and state.loaded and state.quickNotes.length > 0">
        <p class="home-quick-notes__heading" aria-hidden="true" t-esc="t('label.quick_access')"/>
        <ul class="home-quick-notes__list" t-att-aria-label="t('label.quick_access_notes')">
          <li t-foreach="state.quickNotes" t-as="note" t-key="note.id">
            <button class="home-quick-note"
                    t-att-class="{
                      'home-quick-note--priority-1': note.priority === 1,
                      'home-quick-note--priority-2': note.priority === 2,
                      'home-quick-note--priority-3': note.priority === 3,
                      'home-quick-note--priority-4': note.priority === 4,
                    }"
                    t-att-aria-label="quickNoteLabel(note)"
                    t-on-click="() => this.onNoteClick(note.id)">
              <span t-if="note.pinned" class="home-quick-note__pin" aria-hidden="true">📌</span>
              <span class="home-quick-note__title" t-esc="note.title || t('label.untitled')" />
              <span t-if="note.date" class="home-quick-note__date" t-esc="formatNoteDate(note.date)" />
              <span t-if="note.done" class="home-quick-note__done" aria-hidden="true">✓</span>
            </button>
          </li>
        </ul>
      </div>

      <div id="home-tags" t-if="prefs.sections.tags and state.loaded and state.rootTags.length > 0">
        <p class="home-tags__heading" aria-hidden="true" t-esc="t('label.tags')"/>
        <ul class="home-tags__list" t-att-aria-label="t('label.filter_by_tag')">
          <li t-foreach="state.rootTags" t-as="tag" t-key="tag.id">
            <button
              class="home-tag-chip"
              t-att-aria-label="t('aria.tag_named', { name: tag.name })"
              t-on-click="() => this.onTagClick(tag.id)"
            >
              <span class="home-tag-chip__dot" aria-hidden="true"
                    t-att-style="'background-color:' + tag.color"/>
              <t t-esc="tag.name" />
            </button>
          </li>
        </ul>
      </div>

      <p t-if="prefs.sections.startup" id="startup-time" aria-hidden="true">
        <span t-esc="t('label.opened_at', {time: startupTime})"/>
        <span class="startup-time__uptime" t-esc="state.uptime" />
      </p>
    </div>
  `;

    static components = {HomeWidgetsComponent};

    /** Some information card is switched on (prefs.widgets). */
    get anyWidget(): boolean {
        return Object.values(this.prefs.widgets).some(Boolean);
    }

    private _uptimeTimer: ReturnType<typeof setInterval> | null = null;
    private _uptimePeriodMs = 1000;

    setup() {
        this.state = useState<HomeState>({
            title: ENV.TITLE,
            spinning: false,
            noteCount: 0,
            appCount: 0,
            serverCount: 0,
            quickNotes: [],
            rootTags: [],
            loaded: false,
            uptime: this._formatUptime(0),
            telephoneParDefaut: false,
            chatUnread: 0,
            ownTargets: {},
        });
        onMounted(() => {
            this.loadStats();
            this._verifierRoleComposeur();
            this.watchChat();
            this.loadChatUnread();
            this.loadOwnTargets();
            // A hidden start time needs no ticking
            if (!this.prefs.sections.startup) return;
            this._tickUptime();
            this._uptimeTimer = setInterval(() => this._tickUptime(), this._uptimePeriodMs);
        });
        onWillUnmount(() => {
            this.unwatchChat();
            if (this._uptimeTimer !== null) {
                clearInterval(this._uptimeTimer);
                this._uptimeTimer = null;
            }
        });
    }

    private _onChatChanged = () => {
        this.loadChatUnread();
    };

    /** Refreshes the chat badge each time the chat cache changes. */
    watchChat(): void {
        this.eventBus.addEventListener(Events.CHAT_CHANGED, this._onChatChanged);
    }

    unwatchChat(): void {
        this.eventBus.removeEventListener(Events.CHAT_CHANGED, this._onChatChanged);
    }

    /** Reads the unread total from the cache; a failure leaves the badge as it was. */
    async loadChatUnread(): Promise<void> {
        try {
            this.state.chatUnread = await this.chatService.unreadTotal();
        } catch {
            // The badge keeps its last value
        }
    }

    /**
     * Reads what the own shortcuts lead to, from the phone only; a failure
     * leaves them named after their kind (ResolvedTarget « unread »).
     */
    async loadOwnTargets(): Promise<void> {
        const owns = this.prefs.shortcuts.flatMap((s) => (s.own ? [s.own] : []));
        if (owns.length === 0) return;
        try {
            const resolved = await resolveOwnShortcuts(owns, {
                noteService: this.noteService,
                tagService: this.tagService,
                appService: this.appService,
                chatService: this.chatService,
            });
            this.state.ownTargets = Object.fromEntries(resolved);
        } catch (e) {
            console.warn("[home] own shortcuts not read:", e instanceof Error ? e.message : typeof e);
        }
    }

    /**
     * The shortcuts shown, in the order of the preferences: the visible
     * ones, but « Téléphone » only while the app holds the dialer role. A
     * keypad offered without the hand on the calls would be a button unable
     * to keep its promise.
     */
    get shownShortcuts(): ShownShortcut[] {
        return this.prefs.shortcuts
            .filter((s) => s.visible && (s.id !== "phone" || this.state.telephoneParDefaut))
            .map((s) => (s.own ? this.describeOwn(s.id, s.own) : this.describeShortcut(s.id)));
    }

    /**
     * An own shortcut as drawn: its target's name once read, its kind's
     * name until then or when the read failed; a target gone shows a
     * warning sign and « <kind> introuvable », its name saying a touch
     * removes it.
     */
    describeOwn(id: string, own: OwnShortcut): ShownShortcut {
        const kind = ownKindName(own.kind);
        const resolved = this.state.ownTargets[id];
        const base = {id, icon: OWN_SHORTCUT_ICONS[own.kind], badge: 0, unread: false, own: true, missing: false};
        if (resolved?.state === "missing") {
            const name = this.t("home_custom.own.missing", {kind});
            return {...base, icon: "⚠️", name, aria: this.t("home_custom.own.missing_aria", {kind}), missing: true};
        }
        const name = resolved?.state === "found" ? resolved.choice.label : kind;
        return {...base, name, aria: name === kind ? kind : `${name}, ${kind}`};
    }

    describeShortcut(id: HomeShortcutId): ShownShortcut {
        const name = homeShortcutName(id);
        const base = {id, icon: HOME_SHORTCUT_ICONS[id], name, aria: name, badge: 0, unread: false, own: false, missing: false};
        const count = this.state.noteCount;
        switch (id) {
            case "notes":
                return {
                    ...base, badge: count,
                    aria: count === 1 ? this.t("aria.open_note_list_one", {count}) : this.t("aria.open_note_list_many", {count}),
                };
            case "new":
                return {...base, aria: this.t("button.new_note")};
            case "servers":
                return {...base, badge: this.state.serverCount};
            case "chat":
                return {...base, badge: this.state.chatUnread, unread: true, aria: this.chatAriaLabel()};
            case "odoo":
                return {...base, badge: this.state.appCount};
            default:
                return base;
        }
    }

    /** A touch on a shortcut opens its page; « Nouvelle » opens a new note. */
    onShortcut(id: string): void {
        const own = this.prefs.shortcuts.find((s) => s.id === id)?.own;
        if (own) {
            this.onOwnShortcut(id, own);
            return;
        }
        switch (id as HomeShortcutId) {
            case "notes": return this.onNotesClick();
            case "new": return this.onNoteNewClick();
            case "calendar": return this.onCalendarClick();
            case "map": return this.onMapClick();
            case "servers": return this.onServersClick();
            case "chat": return this.onChatClick();
            case "odoo": return this.onApplicationsClick();
            case "phone": return this.onPhoneClick();
            case "media": return this.onMediaClick();
        }
    }

    /**
     * A touch on an own shortcut: its target opens, an Odoo application
     * logged in; a target gone offers, after a confirmation, to take the
     * shortcut off the home page.
     */
    async onOwnShortcut(id: string, own: OwnShortcut): Promise<void> {
        const resolved = this.state.ownTargets[id];
        if (resolved?.state === "missing") {
            await this.offerRemoval(id, own);
            return;
        }
        const open = resolved?.state === "found" ? resolved.choice.open : openOfTarget(own);
        if (open) await this.openTarget(open);
    }

    async openTarget(open: TargetOpen): Promise<void> {
        if ("url" in open) {
            this.eventBus.trigger(Events.ROUTER_NAVIGATION, {url: open.url});
            return;
        }
        await openOdooApplication(this.appService, open.app);
    }

    /** Asks whether to take the shortcut of a target gone off the home page, and does on yes; a failed write is logged. */
    async offerRemoval(id: string, own: OwnShortcut): Promise<void> {
        const {value} = await Dialog.confirm({
            title: this.t("home_custom.own.missing", {kind: ownKindName(own.kind)}),
            message: this.t(`home_custom.own.gone.${own.kind}`) + " " + this.t("home_custom.own.remove_confirm"),
            okButtonTitle: this.t("home_custom.own.remove_ok"),
            cancelButtonTitle: this.t("button.cancel"),
        });
        if (!value) return;
        this.prefs = removeOwnShortcut(this.prefs, id);
        this.render();
        saveHomePrefs(this.databaseService, this.prefs).catch((e) =>
            console.warn("[home] preferences not stored:", e instanceof Error ? e.message : typeof e),
        );
    }

    /** Shown when every shortcut is hidden: the page that shows them again. */
    onCustomizeClick(): void {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, {url: "/options/home"});
    }

    chatAriaLabel(): string {
        return this.state.chatUnread > 0 ? this.t("chat.tile_unread", {count: this.state.chatUnread}) : this.t("label.chat");
    }

    onChatClick() {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, {url: "/chat"});
    }

    private _tickUptime(): void {
        const sec = Math.floor((Date.now() - STARTUP_AT) / 1000);
        this.state.uptime = this._formatUptime(sec);
        // Once we cross the one-minute boundary, drop to a per-minute
        // tick — seconds are no longer shown so refreshing every
        // second would burn battery for no visible change. Re-arming
        // the interval keeps the timer aligned to roughly each new
        // displayed minute.
        if (sec >= 60 && this._uptimePeriodMs !== 60000) {
            if (this._uptimeTimer !== null) clearInterval(this._uptimeTimer);
            this._uptimePeriodMs = 60000;
            this._uptimeTimer = setInterval(() => this._tickUptime(), this._uptimePeriodMs);
        }
    }

    /** Compose a short uptime label. Under one minute we show only
     *  seconds; above we drop seconds entirely and show the two most
     *  significant units (minutes / hours / days / months / years).
     *  Months and years are approximations (30 d, 365 d) — at that
     *  scale "the app has been running for 3 months" is informative,
     *  exact day counts aren't. */
    private _formatUptime(sec: number): string {
        if (sec < 60) return `${sec} s`;
        const min = Math.floor(sec / 60);
        if (min < 60) return `${min} min`;
        const hour = Math.floor(min / 60);
        const remMin = min - hour * 60;
        if (hour < 24) return `${hour} h ${remMin} min`;
        const day = Math.floor(hour / 24);
        const remHour = hour - day * 24;
        if (day < 30) return `${day} j ${remHour} h`;
        const month = Math.floor(day / 30);
        const remDay = day - month * 30;
        if (month < 12) return `${month} mois ${remDay} j`;
        const year = Math.floor(month / 12);
        const remMonth = month - year * 12;
        return `${year} an${year > 1 ? "s" : ""} ${remMonth} mois`;
    }

    async loadStats() {
        const [notes, apps, servers, rootTags] = await Promise.all([
            this.noteService.getNotes(),
            this.appService.getApps(),
            this.serverService.getServers(),
            this.tagService.getRootTags(),
        ]);
        const active = notes.filter((n) => !n.archived);
        // Priority 1 (Urgent + Important) first, then most recently created
        const critical = active.filter((n) => n.priority === 1);
        const rest = active.filter((n) => n.priority !== 1).reverse();
        const quick = [...critical, ...rest].slice(0, this.prefs.quickNotesCount);
        this.state.noteCount = active.length;
        this.state.appCount = apps.length;
        this.state.serverCount = servers.length;
        this.state.quickNotes = quick;
        this.state.rootTags = rootTags;
        this.state.loaded = true;
    }

    onLogoClick() {
        this.state.spinning = true;
    }

    onSpinEnd() {
        this.state.spinning = false;
    }

    onNotesClick() {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, {url: "/notes"});
    }

    onNoteNewClick() {
        const newId = this.noteService.getNewId();
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, {url: `/note/${newId}`});
    }

    onNoteClick(id: string) {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, {url: `/note/${id}`});
    }

    onCalendarClick() {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, {url: "/activities"});
    }

    onServersClick() {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, {url: "/applications"});
    }

    /**
     * Whether the app holds the dialer role, which the « Téléphone » shortcut
     * needs (shownShortcuts). The native side is asked at each display: the
     * role is given back from Android's Settings, without the app, so a
     * cached value would end up wrong.
     */
    async _verifierRoleComposeur() {
        try {
            const {SmsGatewayPlugin} = await import(
                "../../plugins/smsGatewayPlugin"
            );
            const caps = await SmsGatewayPlugin.getCapabilities();
            this.state.telephoneParDefaut = Boolean(caps.dialerRoleHeld);
        } catch {
            // Hors Android, ou greffon absent : pas de tuile, pas d'erreur.
            this.state.telephoneParDefaut = false;
        }
    }

    onPhoneClick() {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, {url: "/phone"});
    }

    onMapClick() {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, {url: "/map"});
    }

    onMediaClick() {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, {url: "/media"});
    }

    onApplicationsClick() {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, {url: "/applications"});
    }

    onTagClick(tagId: string) {
        this.eventBus.trigger(Events.ROUTER_NAVIGATION, {url: `/tags/${tagId}`});
    }

    /**
     * The accessible name of a quick-access note: its title, then pinned,
     * its priority and done when they apply. The pin, the stripe and the
     * check mark only show them; the name says them.
     */
    quickNoteLabel(note: Note): string {
        const parts = [note.title || this.t("label.untitled")];
        if (note.pinned) parts.push(this.t("label.pinned"));
        if (note.priority) parts.push(this.t(`home.priority.${note.priority}`));
        if (note.done) parts.push(this.t("label.done"));
        return parts.join(", ");
    }

    formatNoteDate(date: string): string {
        return new Date(date).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
    }
}
