import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { useFeatureSection } from "../../../utils/featureSection";
import { useOptionsFold, type OptionsFold } from "../fold/optionsFold";
import { OptionsIconComponent } from "../optionsIcons";
import { OptionsHelpComponent } from "../help/options_help_component";
import { Events } from "../../../constants/events";
import { getCurrentLocale, t } from "../../../i18n";
import { formatBytes } from "../../../utils/formatBytes";
import { MUTE_CHOICES, NOTIFY_CHOICES, muteText } from "../../../services/chat/chatMute";
import type { OdooNotify } from "../../../models/chat";
import { serverChoiceMode, type ChatSource, type ChoiceMode } from "../../../services/chat/chatSources";
import { chatSettings, setChatSettings, ChatSettings, type ListOrder } from "../../../services/chat/chatSettings";

/** Delay that folds a burst of CHAT_CHANGED into one read of the cache space. */
const CACHE_REFRESH_MS = 1000;
/** Largest limit accepted, in MB (1 TB). */
const MAX_LIMIT_MB = 1048576;

/**
 * The share of the chat files' limit their space fills, 0..1: `bytes`
 * against `limitMb` megabytes. A limit that is not a positive number, or
 * a space below zero, reads 0; a space over the limit reads 1.
 */
export function spaceRatio(bytes: number, limitMb: number): number {
    if (!Number.isFinite(limitMb) || limitMb <= 0 || !Number.isFinite(bytes)) return 0;
    return Math.min(1, Math.max(0, bytes / (limitMb * 1024 * 1024)));
}

/**
 * Options › Clavardage: what others see (read, typing), the list order and
 * photo compression, the files on the phone (space against the limit,
 * purge, limit, remove all), do not disturb per server and Odoo's general
 * channel setting.
 */
export class OptionsChatComponent extends EnhancedComponent {
    static components = { OptionsHelpComponent, OptionsIconComponent };

    fold!: OptionsFold;

    static template = xml`
    <li id="chat" class="options-list__item options-fold options-sync" t-att-class="{ 'options-fold--open': state.expanded }" t-att-hidden="props.hidden">
      <div class="options-fold__header" role="button" tabindex="0"
           t-att-aria-expanded="state.expanded ? 'true' : 'false'" aria-controls="options-chat__body"
           t-on-click="() => this.fold.toggle()" t-on-keydown="(ev) => this.fold.onKey(ev)">
        <t t-slot="icon"/>
        <span class="options-fold__title" t-esc="t('chat.options')"/>
        <span t-if="props.status" class="options-fold__status" t-esc="props.status"/>
        <span class="options-fold__chevron" aria-hidden="true"><OptionsIconComponent name="'chevron'"/></span>
      </div>
      <t t-slot="aside"/>
      <div t-if="state.expanded" id="options-chat__body" class="options-fold__body options-sync__body">
        <p class="options-fold__intro" t-esc="t('options.intro.chat')"/>

        <div class="options-group">
          <div class="options-group__head">
            <h4 class="options-group__title" t-esc="t('chat.group_privacy')"/>
            <OptionsHelpComponent id="'options-chat__read-help'" title="t('chat.send_read')" text="t('chat.send_read_hint')"/>
          </div>
          <label class="options-check">
            <input type="checkbox" t-att-checked="state.settings.sendRead" t-on-change="(ev) => this.onToggle('sendRead', ev)" />
            <t t-esc="t('chat.send_read')"/>
          </label>
          <label class="options-check">
            <input type="checkbox" t-att-checked="state.settings.sendTyping" t-on-change="(ev) => this.onToggle('sendTyping', ev)" />
            <t t-esc="t('chat.send_typing')"/>
          </label>
          <p class="options-check__hint" t-esc="t('chat.send_typing_hint')" />
        </div>

        <div class="options-group">
          <div class="options-group__head">
            <h4 class="options-group__title" t-esc="t('chat.group_list_photos')"/>
            <OptionsHelpComponent id="'options-chat__compress-help'" title="t('chat.ask_compress')" text="t('chat.ask_compress_hint')"/>
          </div>
          <p class="options-field__label" aria-hidden="true" t-esc="t('chat.list_order')"/>
          <div class="options-segmented" role="radiogroup" t-att-aria-label="t('chat.list_order')">
            <button t-foreach="listOrders" t-as="o" t-key="o.value" type="button" class="options-segmented__item" role="radio"
                    t-att-aria-checked="state.settings.listOrder === o.value ? 'true' : 'false'"
                    t-on-click="() => this.onListOrder(o.value)" t-esc="t(o.label)"/>
          </div>
          <label class="options-check">
            <input type="checkbox" t-att-checked="state.settings.askCompress" t-on-change="(ev) => this.onToggle('askCompress', ev)" />
            <t t-esc="t('chat.ask_compress')"/>
          </label>
        </div>

        <div class="options-group">
          <div class="options-group__head">
            <h4 class="options-group__title" t-esc="t('chat.attachment_files')"/>
          </div>
          <p class="options-chat__space" t-esc="t('chat.cache_space', {size: state.spaceText})" />
          <div class="options-chat__meter" role="meter" aria-valuemin="0" aria-valuemax="100"
               t-att-aria-valuenow="spacePercent()" t-att-aria-label="t('chat.cache_space', {size: state.spaceText})">
            <div class="options-chat__meter-fill" t-att-style="'width: ' + spacePercent() + '%'"/>
          </div>
          <p t-if="state.cacheWarn" class="options-sync__info options-banner" role="alert"
             t-esc="t('chat.cache_warning', {size: state.spaceText, limit: limitText()})" />
          <label class="options-check">
            <input type="checkbox" t-att-checked="state.settings.cachePurge" t-on-change="(ev) => this.onToggle('cachePurge', ev)" />
            <t t-esc="t('chat.cache_purge')"/>
          </label>
          <p class="options-check__hint" t-esc="t('chat.cache_purge_hint')" />
          <label class="options-sync__info">
            <t t-esc="t('chat.cache_limit')"/>
            <input type="number" min="1" step="1" inputmode="numeric" class="options-chat__limit"
                   t-att-value="state.settings.cacheLimitMb" t-on-change="onLimitChange" />
          </label>
          <button type="button" class="options-danger" t-att-disabled="state.busy" t-on-click="onClearAll" t-esc="t('chat.cache_clear_all')"/>
        </div>

        <div class="options-group">
          <div class="options-group__head">
            <h4 class="options-group__title" t-esc="t('chat.global_mute')"/>
          </div>
          <p t-if="state.mode === 'unavailable'" class="options-sync__info" t-esc="t('chat.unavailable')"/>
          <t t-else="">
            <div t-if="state.mode === 'chips'" class="options-segmented" role="radiogroup" t-att-aria-label="t('chat.server_filter')">
              <button t-foreach="state.sources" t-as="s" t-key="s.configId" type="button" class="options-segmented__item" role="radio"
                      t-att-aria-checked="state.serverId === s.configId ? 'true' : 'false'"
                      t-on-click="() => this.onServer(s.configId)" t-esc="s.label"/>
            </div>
            <select t-if="state.mode === 'dropdown'" class="options-chat__server"
                    t-att-aria-label="t('chat.server_filter')" t-on-change="onServerChange">
              <option t-foreach="state.sources" t-as="s" t-key="s.configId" t-att-value="s.configId"
                      t-att-selected="state.serverId === s.configId" t-esc="s.label"/>
            </select>
            <p class="options-chat__mute-state" t-esc="state.muteLabel"/>
            <div class="options-segmented options-segmented--grid3">
              <button t-foreach="muteChoices" t-as="m" t-key="m.minutes" type="button" class="options-segmented__item"
                      t-att-disabled="state.busy" t-on-click="() => this.onMute(m.minutes)" t-esc="t(m.label)"/>
            </div>
            <button t-if="state.muted" type="button" class="options-button options-chat__unmute" t-att-disabled="state.busy"
                    t-on-click="onUnmute" t-esc="t('chat.global_unmute')"/>
          </t>
        </div>

        <div t-if="state.mode !== 'unavailable'" class="options-group">
          <div class="options-group__head">
            <h4 class="options-group__title" t-esc="t('chat.notify_general')"/>
          </div>
          <div class="options-segmented" role="radiogroup" t-att-aria-label="t('chat.notify_general')">
            <button t-foreach="notifyChoices" t-as="n" t-key="n.value" type="button" class="options-segmented__item" role="radio"
                    t-att-aria-checked="state.notify === n.value ? 'true' : 'false'"
                    t-att-disabled="state.busy" t-on-click="() => this.onNotify(n.value)" t-esc="t(n.label)"/>
          </div>
          <p class="options-check__hint options-chat__ring-help" t-esc="t('chat.notify_general_help')"/>
        </div>
        <p t-if="state.error" class="options-sync__info options-banner" role="alert" t-esc="state.error"/>
      </div>
    </li>
  `;

    muteChoices = MUTE_CHOICES;
    notifyChoices = NOTIFY_CHOICES;
    listOrders: { value: ListOrder; label: string }[] = [
        { value: "on_top_first", label: "chat.list_order_on_top" },
        { value: "unread_first", label: "chat.list_order_unread" },
    ];
    private _sources: ChatSource[] = [];
    private destroyed = false;
    private _cacheTimer: ReturnType<typeof setTimeout> | null = null;
    private _onChanged = (ev: Event) => {
        const d = (ev as CustomEvent).detail ?? {};
        if (d.configId === this.state.serverId) void this.refreshServer();
        this.scheduleCache();
    };

    setup() {
        this.state = useState({
            expanded: false,
            settings: { ...chatSettings() },
            mode: "unavailable" as ChoiceMode,
            sources: [] as { configId: string; label: string }[],
            serverId: null as string | null,
            muted: false,
            muteLabel: "",
            // Odoo's general channel setting of the chosen server; null while no load read it
            notify: null as OdooNotify | null,
            busy: false,
            error: "",
            // Unknown until the cache answers, and after a read that failed: never a false « 0 B »
            spaceText: "…",
            // The bytes behind spaceText, 0 until the cache answers
            spaceBytes: 0,
            cacheWarn: false,
        });
        this.fold = useOptionsFold("chat", {
            isOpen: () => this.state.expanded,
            setOpen: (open) => { this.state.expanded = open; },
        });
        useFeatureSection("chat", () => this.fold.open(false));
        onMounted(async () => {
            this.eventBus.addEventListener(Events.CHAT_CHANGED, this._onChanged);
            await Promise.all([this.loadSources(), this.loadCache()]);
        });
        onWillUnmount(() => {
            this.destroyed = true;
            if (this._cacheTimer !== null) clearTimeout(this._cacheTimer);
            this.eventBus.removeEventListener(Events.CHAT_CHANGED, this._onChanged);
        });
    }

    /** Reads the cached sources and shows the global mute and general setting of the first one. */
    async loadSources(): Promise<void> {
        try {
            this._sources = await this.chatService.sources({ online: false });
        } catch (e) {
            this.fail(e);
            return;
        }
        if (this.destroyed) return;
        this.state.sources = this._sources.map((s) => ({ configId: s.configId, label: s.label }));
        this.state.mode = serverChoiceMode(this._sources.length);
        this.state.serverId = this._sources[0]?.configId ?? null;
        await this.refreshServer();
    }

    /** Shows the global mute state and Odoo's general channel setting of the chosen server, as the cache holds them. */
    async refreshServer(): Promise<void> {
        const id = this.state.serverId;
        if (id === null) return;
        try {
            const st = await this.chatService.repo.sourceState(id);
            if (this.destroyed || id !== this.state.serverId) return;
            const text = muteText(st.globalMuteUntil, new Date(), t("chat.info_global_mute", { date: "{date}" }), t("chat.info_global_forever"));
            this.state.muted = text !== null;
            this.state.muteLabel = text ?? t("chat.global_not_muted");
            this.state.notify = st.channelNotifications;
        } catch (e) {
            this.fail(e);
        }
    }

    onServer(configId: string): void {
        this.state.serverId = configId;
        this.state.error = "";
        void this.refreshServer();
    }

    onServerChange(ev: { target: any }): void {
        this.onServer(ev.target.value);
    }

    /** Mutes the account of the chosen server for `minutes` (-1: until turned back on). */
    async onMute(minutes: number): Promise<void> {
        await this.setMute(minutes);
    }

    /** Turns the account's notifications back on. */
    async onUnmute(): Promise<void> {
        await this.setMute(false);
    }

    private async setMute(minutes: number | false): Promise<void> {
        const src = this._sources.find((s) => s.configId === this.state.serverId);
        if (!src) return;
        this.state.busy = true;
        this.state.error = "";
        try {
            await this.chatService.globalMute(src, minutes);
        } catch (e) {
            this.fail(e);
        } finally {
            this.state.busy = false;
        }
        await this.refreshServer();
    }

    /** Sets Odoo's general setting for the channels of the chosen server's account. */
    async onNotify(value: OdooNotify): Promise<void> {
        const id = this.state.serverId;
        if (id === null) return;
        this.state.busy = true;
        this.state.error = "";
        try {
            await this.chatService.setGlobalNotify(id, value);
        } catch (e) {
            this.fail(e);
        } finally {
            this.state.busy = false;
        }
        await this.refreshServer();
    }

    private fail(e: unknown): void {
        console.warn("chat options:", e);
        this.state.error = t("chat.action_error");
    }

    /** Reads the chat's space on the phone and whether it nears the limit. */
    async loadCache(): Promise<void> {
        try {
            const cache = this.chatService.attachments;
            const [bytes, warn] = await Promise.all([cache.space(), cache.warning()]);
            if (this.destroyed) return;
            this.state.spaceBytes = bytes;
            this.state.spaceText = formatBytes(bytes, getCurrentLocale());
            this.state.cacheWarn = warn;
        } catch (e) {
            console.warn("chat options: cache space unreadable", e);
        }
    }

    /** Reads the space again after a quiet second: a burst of chat changes costs one read. */
    private scheduleCache(): void {
        if (this._cacheTimer !== null) return;
        this._cacheTimer = setTimeout(() => {
            this._cacheTimer = null;
            void this.loadCache();
        }, CACHE_REFRESH_MS);
    }

    /** The space as a whole percentage of the limit, for the files bar. */
    spacePercent(): number {
        return Math.round(spaceRatio(this.state.spaceBytes, this.state.settings.cacheLimitMb) * 100);
    }

    /** The limit as the user reads it, in the language's unit. */
    limitText(): string {
        return formatBytes(this.state.settings.cacheLimitMb * 1024 * 1024, getCurrentLocale());
    }

    /**
     * Saves the limit typed in MB, rounded to a whole number and capped at
     * MAX_LIMIT_MB, when it comes to at least 1; anything else is refused
     * and the input goes back to the limit in force.
     */
    async onLimitChange(ev: { target: any }): Promise<void> {
        const raw = String(ev.target.value ?? "").trim();
        const typed = raw === "" ? NaN : Number(raw);
        const mb = Math.min(Math.round(typed), MAX_LIMIT_MB);
        if (!Number.isFinite(mb) || mb <= 0) {
            ev.target.value = String(this.state.settings.cacheLimitMb);
            return;
        }
        setChatSettings({ ...chatSettings(), cacheLimitMb: mb });
        this.state.settings = { ...chatSettings() };
        await this.loadCache();
    }

    /** After the user confirms, removes the downloaded files of every conversation; unsent files stay. */
    async onClearAll(): Promise<void> {
        if (!window.confirm(t("chat.cache_clear_all_confirm"))) return;
        this.state.busy = true;
        try {
            await this.chatService.attachments.clear({});
        } catch (e) {
            this.fail(e);
        } finally {
            this.state.busy = false;
        }
        await this.loadCache();
    }

    /** Stores the order of the conversation list and tells the list to rebuild. */
    onListOrder(listOrder: ListOrder): void {
        if (chatSettings().listOrder === listOrder) return;
        setChatSettings({ ...chatSettings(), listOrder });
        this.state.settings = { ...chatSettings() };
        this.eventBus.trigger(Events.CHAT_CHANGED, { configId: null, channelId: null });
    }

    /** Stores one setting, then shows what storage holds. */
    onToggle(key: keyof ChatSettings, ev: { target: any }) {
        setChatSettings({ ...chatSettings(), [key]: !!ev.target.checked });
        this.state.settings = { ...chatSettings() };
    }

    toggleExpanded() {
        this.fold.toggle();
    }
}
