import {onMounted, onWillUnmount, useState, xml} from "@odoo/owl";

import {EnhancedComponent} from "../../js/enhancedComponent";
import {Events} from "../../constants/events";
import {Note} from "../../models/note";
import {Tag} from "../../models/tag";

// @ts-ignore
import CompanyLogo from "../../assets/company_logo.png";

const ENV = {
    // @ts-ignore
    TITLE: import.meta.env.VITE_TITLE ?? "TITLE",
    // @ts-ignore
    LABEL_NOTE: import.meta.env.VITE_LABEL_NOTE ?? "Note",
};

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
}

export class HomeComponent extends EnhancedComponent {
    state!: HomeState;

    // Module-level constants exposed to the static template so the xml`...`
    // literal stays interpolation-free and AOT-precompilable.
    companyLogo = CompanyLogo;
    labelNote = ENV.LABEL_NOTE;
    startupTime = STARTUP_TIME;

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

      <div id="home-stats" t-if="state.loaded" t-att-aria-label="t('label.statistics')">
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

      <div id="home-actions" role="list">
        <button class="home-action-card" role="listitem" t-on-click="onNotesClick"
                t-att-aria-label="state.noteCount === 1 ? t('aria.open_note_list_one', { count: state.noteCount }) : t('aria.open_note_list_many', { count: state.noteCount })">
          <span class="home-action-card__icon" aria-hidden="true">📝</span>
          <span class="home-action-card__label"><t t-esc="labelNote"/>s</span>
          <span t-if="state.noteCount > 0" class="home-action-card__badge"
                t-esc="state.noteCount" aria-hidden="true"/>
        </button>
        <button class="home-action-card home-action-card--accent" role="listitem" t-on-click="onNoteNewClick"
                t-att-aria-label="t('button.new_note')">
          <span class="home-action-card__icon" aria-hidden="true">✏️</span>
          <span class="home-action-card__label" t-esc="t('label.new')"/>
        </button>
        <button class="home-action-card" role="listitem" t-on-click="onCalendarClick"
                t-att-aria-label="t('label.calendar')">
          <span class="home-action-card__icon" aria-hidden="true">📅</span>
          <span class="home-action-card__label" t-esc="t('label.calendar')"/>
        </button>
        <button class="home-action-card" role="listitem" t-on-click="onMapClick"
                t-att-aria-label="t('map.title')">
          <span class="home-action-card__icon" aria-hidden="true">🗺️</span>
          <span class="home-action-card__label" t-esc="t('map.title')"/>
        </button>
        <button class="home-action-card" role="listitem" t-on-click="onServersClick"
                t-att-aria-label="t('label.servers')">
          <span class="home-action-card__icon" aria-hidden="true">🖥️</span>
          <span class="home-action-card__label" t-esc="t('label.servers')"/>
          <span t-if="state.serverCount > 0" class="home-action-card__badge"
                t-esc="state.serverCount" aria-hidden="true"/>
        </button>
        <button class="home-action-card" role="listitem" t-on-click="onChatClick"
                t-att-aria-label="chatAriaLabel()">
          <span class="home-action-card__icon" aria-hidden="true">💬</span>
          <span class="home-action-card__label" t-esc="t('label.chat')"/>
          <span t-if="state.chatUnread > 0" class="home-action-card__badge home-action-card__badge--unread"
                t-esc="state.chatUnread" aria-hidden="true"/>
        </button>
        <button class="home-action-card" role="listitem" t-on-click="onApplicationsClick"
                t-att-aria-label="t('label.odoo')">
          <span class="home-action-card__icon" aria-hidden="true">🔗</span>
          <span class="home-action-card__label" t-esc="t('label.odoo')"/>
          <span t-if="state.appCount > 0" class="home-action-card__badge"
                t-esc="state.appCount" aria-hidden="true"/>
        </button>
        <!-- Uniquement quand l'application tient le rôle de composeur :
             proposer un clavier sans avoir la main sur les appels donnerait un
             bouton incapable de tenir sa promesse. -->
        <button t-if="state.telephoneParDefaut" class="home-action-card"
                role="listitem" t-on-click="onPhoneClick"
                t-att-aria-label="t('label.phone')">
          <span class="home-action-card__icon" aria-hidden="true">📞</span>
          <span class="home-action-card__label" t-esc="t('label.phone')"/>
        </button>
      </div>

      <div id="home-quick-notes" t-if="state.loaded and state.quickNotes.length > 0">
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

      <div id="home-tags" t-if="state.loaded and state.rootTags.length > 0">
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

      <p id="startup-time" aria-hidden="true">
        <span t-esc="t('label.opened_at', {time: startupTime})"/>
        <span class="startup-time__uptime" t-esc="state.uptime" />
      </p>
    </div>
  `;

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
        });
        onMounted(() => {
            this.loadStats();
            this._verifierRoleComposeur();
            this.watchChat();
            this.loadChatUnread();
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
        const quick = [...critical, ...rest].slice(0, 4);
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
     * La tuile Téléphone n'apparaît que si le rôle de composeur est détenu.
     *
     * On interroge le natif à chaque affichage : le rôle se rend depuis les
     * Réglages d'Android, sans passer par nous, donc une valeur mise en cache
     * finirait par mentir.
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
