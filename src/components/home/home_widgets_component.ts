import { Capacitor } from "@capacitor/core";
import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../js/enhancedComponent";
import { Events } from "../../constants/events";
import { getCurrentLocale } from "../../i18n";
import { HOME_WIDGET_ICONS, type HomeWidgetId } from "../../models/homePrefs";
import { CoalescedRead, DATA_MAP_EVENTS } from "../../services/dataMapRefresh";
import { networkService } from "../../services/networkService";
import { addDays } from "../../services/activityCalendarService";
import { todayDay } from "../../services/calendarView";
import { DeviceStatsPlugin } from "../../plugins/deviceStatsPlugin";
import { formatBytes } from "../../utils/formatBytes";
import { relativeTime } from "../../utils/relativeTime";
import { cachedDeviceCounts } from "../options/security/device_check_cache";
import { SECURITY_ROUTE } from "../options/security/options_security_component";
import {
	LOW_BATTERY_PCT,
	readDeviceCard,
	readEventCard,
	readSyncCard,
	readUnreadCard,
	type DeviceCard,
	type EventCard,
	type SyncRow,
	type UnreadCard,
	type UnreadRow,
} from "./home_widgets";

// @ts-ignore
const LABEL_NOTE: string = import.meta.env.VITE_LABEL_NOTE ?? "Note";

/** A card's read: undefined while it runs, null when it failed, else what it read. */
type Read<T> = T | null | undefined;

interface WidgetsState {
	event: Read<EventCard>;
	sync: Read<SyncRow[]>;
	unread: Read<UnreadCard>;
	device: Read<DeviceCard>;
	/** True while « Synchroniser » runs: the button waits. */
	syncing: boolean;
	/** How the last « Synchroniser » went, read by screen readers. */
	syncLine: string;
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * The information cards of the home page, those switched on in
 * props.widgets (homePrefs): the next event, the sync, the unread chats
 * and the device. Each card reads the phone only (home_widgets.ts), after
 * the page is drawn and apart from the others: a card shows « Lecture… »
 * until its read lands and says when it failed, never holding the page.
 * The unread card reads again at each change of the chat cache, the sync
 * card at each of DATA_MAP_EVENTS, a note pulled included: each through a
 * CoalescedRead, so that a burst of signals during a sync costs one read
 * running and one after it, not one read a signal. « Synchroniser » runs the
 * sync of every server (NotificationService.syncNow), one after the other,
 * and says in one line how it went.
 *
 * Each card is a section named by its heading; what it leads to is a
 * button of 48 px at least, its name saying what a sign or a count shows.
 */
export class HomeWidgetsComponent extends EnhancedComponent {
	static props = ["widgets"];

	static template = xml`
    <div id="home-widgets" class="home-widgets">
      <section t-if="props.widgets.event" id="home-widget-event" class="home-widget" aria-labelledby="home-widget-event-title">
        <h2 id="home-widget-event-title" class="home-widget__title">
          <span class="home-widget__icon" aria-hidden="true" t-esc="icons.event"/>
          <span class="home-widget__title-text" t-esc="t('home_widget.event.title')"/>
        </h2>
        <p t-if="state.event === undefined" class="home-widget__muted" t-esc="t('home_widget.reading')"/>
        <p t-elif="state.event === null" class="home-widget__muted" t-esc="t('home_widget.unreadable')"/>
        <t t-else="">
          <button t-if="state.event.next" type="button" id="home-widget-event-next" class="home-widget__main"
                  t-att-aria-label="eventAria(state.event.next)"
                  t-on-click="() => this.go(state.event.next.url)">
            <span class="home-widget__when" t-esc="dayLabel(state.event.next.day)"/>
            <span class="home-widget__headline" t-esc="state.event.next.title or t('label.untitled')"/>
            <span t-if="state.event.next.detail" class="home-widget__detail" t-esc="state.event.next.detail"/>
          </button>
          <p t-else="" class="home-widget__empty" t-esc="t('home_widget.event.none')"/>
          <p t-if="state.event.overdue" class="home-widget__alert"
             t-esc="'⚠ ' + t(state.event.overdue === 1 ? 'home_widget.event.overdue_one' : 'home_widget.event.overdue_other', { count: state.event.overdue })"/>
        </t>
        <div class="home-widget__actions">
          <button type="button" id="home-widget-event-go" class="home-widget__action" t-on-click="() => this.go('/activities')">
            <t t-esc="t('home_widget.event.open')"/> <span aria-hidden="true">›</span>
          </button>
        </div>
      </section>

      <section t-if="props.widgets.sync" id="home-widget-sync" class="home-widget" aria-labelledby="home-widget-sync-title">
        <h2 id="home-widget-sync-title" class="home-widget__title">
          <span class="home-widget__icon" aria-hidden="true" t-esc="icons.sync"/>
          <span class="home-widget__title-text" t-esc="t('home_widget.sync.title')"/>
        </h2>
        <p t-if="state.sync === undefined" class="home-widget__muted" t-esc="t('home_widget.reading')"/>
        <p t-elif="state.sync === null" class="home-widget__muted" t-esc="t('home_widget.unreadable')"/>
        <p t-elif="!state.sync.length" class="home-widget__empty" t-esc="t('home_widget.sync.none')"/>
        <ul t-else="" class="home-widget__rows">
          <li t-foreach="state.sync" t-as="row" t-key="row.configId" class="home-widget__row" t-att-data-config="row.configId">
            <span class="home-widget__headline" t-esc="row.name"/>
            <span class="home-widget__detail" t-esc="lastRunText(row)"/>
            <span t-if="syncStateText(row)" class="home-widget__state"
                  t-att-class="{ 'home-widget__state--alert': row.conflicts or row.errors }"
                  t-esc="syncStateText(row)"/>
          </li>
        </ul>
        <p class="home-widget__status" role="status" t-esc="state.syncLine"/>
        <div class="home-widget__actions">
          <button t-if="hasServers" type="button" id="home-widget-sync-now"
                  class="home-widget__action home-widget__action--accent"
                  t-att-aria-disabled="state.syncing ? 'true' : undefined"
                  t-on-click="syncNow"
                  t-esc="state.syncing ? t('applications.sync_now_running') : t('home_widget.sync.now')"/>
          <button t-if="conflictCount" type="button" class="home-widget__action" t-on-click="() => this.go('/notes/updated')">
            <t t-esc="t('home_widget.sync.conflicts')"/> <span aria-hidden="true">›</span>
          </button>
          <button type="button" id="home-widget-sync-go" class="home-widget__action" t-on-click="() => this.go(syncGo.url)">
            <t t-esc="syncGo.label"/> <span aria-hidden="true">›</span>
          </button>
        </div>
      </section>

      <section t-if="props.widgets.unread" id="home-widget-unread" class="home-widget" aria-labelledby="home-widget-unread-title">
        <h2 id="home-widget-unread-title" class="home-widget__title">
          <span class="home-widget__icon" aria-hidden="true" t-esc="icons.unread"/>
          <span class="home-widget__title-text" t-esc="t('home_widget.unread.title')"/>
        </h2>
        <p t-if="state.unread === undefined" class="home-widget__muted" t-esc="t('home_widget.reading')"/>
        <p t-elif="state.unread === null" class="home-widget__muted" t-esc="t('home_widget.unreadable')"/>
        <p t-elif="!state.unread.total" class="home-widget__empty" t-esc="t('home_widget.unread.none')"/>
        <t t-else="">
          <p class="home-widget__detail"
             t-esc="t(state.unread.total === 1 ? 'home_widget.unread.total_one' : 'home_widget.unread.total_other', { count: state.unread.total })"/>
          <ul t-if="state.unread.rows.length" class="home-widget__rows">
            <li t-foreach="state.unread.rows" t-as="row" t-key="row.key">
              <button type="button" class="home-widget__link" t-att-aria-label="unreadAria(row)" t-on-click="() => this.go(row.url)">
                <span class="home-widget__link-name" t-esc="row.name"/>
                <span class="home-widget__count" aria-hidden="true" t-esc="row.count"/>
              </button>
            </li>
          </ul>
        </t>
        <div class="home-widget__actions">
          <button type="button" id="home-widget-unread-go" class="home-widget__action" t-on-click="() => this.go('/chat')">
            <t t-esc="t('home_widget.unread.open')"/> <span aria-hidden="true">›</span>
          </button>
        </div>
      </section>

      <section t-if="props.widgets.device" id="home-widget-device" class="home-widget" aria-labelledby="home-widget-device-title">
        <h2 id="home-widget-device-title" class="home-widget__title">
          <span class="home-widget__icon" aria-hidden="true" t-esc="icons.device"/>
          <span class="home-widget__title-text" t-esc="t('home_widget.device.title')"/>
        </h2>
        <p t-if="state.device === undefined" class="home-widget__muted" t-esc="t('home_widget.reading')"/>
        <p t-elif="state.device === null" class="home-widget__muted" t-esc="t('home_widget.unreadable')"/>
        <p t-elif="!state.device.native" class="home-widget__empty" t-esc="t('home_widget.device.phone_only')"/>
        <ul t-else="" class="home-widget__facts">
          <li class="home-widget__fact" t-att-class="{ 'home-widget__alert': batteryLow }" data-fact="battery" t-esc="batteryText"/>
          <li class="home-widget__fact" data-fact="storage" t-esc="storageText"/>
          <li class="home-widget__fact" t-att-class="{ 'home-widget__alert': securityFix }" data-fact="security" t-esc="securityText"/>
        </ul>
        <div class="home-widget__actions">
          <button type="button" id="home-widget-device-go" class="home-widget__action" t-on-click="() => this.go(securityRoute)">
            <t t-esc="t('home_widget.device.security')"/> <span aria-hidden="true">›</span>
          </button>
          <button t-if="state.device and state.device.native" type="button" class="home-widget__action"
                  t-on-click="() => this.go('/options/resources')">
            <t t-esc="t('home_widget.device.resources')"/> <span aria-hidden="true">›</span>
          </button>
        </div>
      </section>
    </div>
  `;

	icons = HOME_WIDGET_ICONS;
	securityRoute = SECURITY_ROUTE;
	/** The read of a card that lands after a newer one started, or after unmount, writes nothing. */
	private generations: Record<HomeWidgetId, number> = { event: 0, sync: 0, unread: 0, device: 0 };
	private unmounted = false;
	private syncReader = new CoalescedRead(() => this.load("sync", () => this.readSync()));
	private unreadReader = new CoalescedRead(() => this.load("unread", () => readUnreadCard(this.chatService as any)));

	setup(): void {
		this.state = useState<WidgetsState>({
			event: undefined,
			sync: undefined,
			unread: undefined,
			device: undefined,
			syncing: false,
			syncLine: "",
		});
		onMounted(() => {
			const on = this.props.widgets as Record<HomeWidgetId, boolean>;
			if (on.event) void this.load("event", () => this.readEvent());
			if (on.sync) {
				void this.syncReader.run();
				for (const name of DATA_MAP_EVENTS) this.eventBus.addEventListener(name, this.onSyncChanged);
			}
			if (on.unread) {
				void this.unreadReader.run();
				this.eventBus.addEventListener(Events.CHAT_CHANGED, this.onChatChanged);
			}
			if (on.device) void this.load("device", () => this.readDevice());
		});
		onWillUnmount(() => {
			this.unmounted = true;
			for (const name of DATA_MAP_EVENTS) this.eventBus.removeEventListener(name, this.onSyncChanged);
			this.eventBus.removeEventListener(Events.CHAT_CHANGED, this.onChatChanged);
		});
	}

	private onSyncChanged = () => {
		void this.syncReader.run();
	};

	private onChatChanged = () => {
		void this.unreadReader.run();
	};

	/** Runs a card's read; a failure is logged and the card says it could not read. */
	private async load<K extends HomeWidgetId>(id: K, read: () => Promise<NonNullable<WidgetsState[K]>>): Promise<void> {
		const gen = ++this.generations[id];
		let value: WidgetsState[K];
		try {
			value = await read();
		} catch (e) {
			console.warn(`[home] ${id} card not read:`, errorText(e));
			value = null as WidgetsState[K];
		}
		if (!this.unmounted && gen === this.generations[id]) (this.state as WidgetsState)[id] = value;
	}

	private readEvent(): Promise<EventCard> {
		return readEventCard(
			{ appService: this.appService, calendar: this.syncService.calendar, notes: () => this.noteService.getNotes() },
			LABEL_NOTE,
		);
	}

	private readSync(): Promise<SyncRow[]> {
		return readSyncCard({ appService: this.appService, db: this.databaseService });
	}

	private readDevice(): Promise<DeviceCard> {
		return readDeviceCard(Capacitor.isNativePlatform(), {
			battery: () => DeviceStatsPlugin.getBattery(),
			storage: () => DeviceStatsPlugin.getStorage(),
			security: () => cachedDeviceCounts(),
		});
	}

	go(url: string): void {
		this.eventBus.trigger(Events.ROUTER_NAVIGATION, { url });
	}

	/** « Aujourd'hui », « Demain », else the weekday and the date, in the app's language. */
	dayLabel(day: string, now: Date = new Date()): string {
		const locale = getCurrentLocale();
		const today = todayDay(now);
		if (day === today || day === addDays(today, 1)) {
			const word = new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(day === today ? 0 : 1, "day");
			return word.charAt(0).toLocaleUpperCase(locale) + word.slice(1);
		}
		return new Date(`${day}T12:00:00`).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" });
	}

	eventAria(next: { day: string; title: string; detail: string }): string {
		return [this.dayLabel(next.day), next.title || this.t("label.untitled"), next.detail].filter(Boolean).join(", ");
	}

	get hasServers(): boolean {
		return !!this.state.sync && this.state.sync.length > 0;
	}

	/** Without a server, the page that adds one; else, or while unread, the sync history. */
	get syncGo(): { label: string; url: string } {
		if (Array.isArray(this.state.sync) && this.state.sync.length === 0) {
			return { label: this.t("home_widget.sync.add"), url: "/applications/add" };
		}
		return { label: this.t("home_widget.sync.history"), url: "/options/sync_data" };
	}

	get conflictCount(): number {
		return (this.state.sync ?? []).reduce((sum: number, r: SyncRow) => sum + r.conflicts, 0);
	}

	lastRunText(row: SyncRow): string {
		const ago = row.lastRun ? relativeTime(row.lastRun, getCurrentLocale()) : null;
		return ago ? this.t("home_widget.sync.last", { ago }) : this.t("home_widget.sync.never");
	}

	/**
	 * The problems of a server, each with its count, after a sign; « À
	 * jour » when none, "" for a server never synced on the phone, whose
	 * line already says so.
	 */
	syncStateText(row: SyncRow): string {
		const parts: string[] = [];
		const count = (n: number, key: string) => {
			if (n) parts.push(this.t(`home_widget.sync.${key}_${n === 1 ? "one" : "other"}`, { count: n }));
		};
		count(row.conflicts, "conflict");
		count(row.errors, "error");
		count(row.pending, "pending");
		if (!parts.length) return row.lastRun ? "✓ " + this.t("home_widget.sync.up_to_date") : "";
		return (row.conflicts || row.errors ? "⚠ " : "⏳ ") + parts.join(" · ");
	}

	/**
	 * « Synchroniser »: the sync of every server, one after the other,
	 * then one line: done, out of reach, the count of errors, or the
	 * failure. Offline, nothing is tried. The card reads again after.
	 */
	async syncNow(): Promise<void> {
		const rows = this.state.sync as SyncRow[] | null | undefined;
		if (this.state.syncing || !rows?.length) return;
		this.state.syncing = true;
		this.state.syncLine = "";
		try {
			if (!(await networkService.isOnline())) {
				this.state.syncLine = this.t("applications.sync_now_offline");
				return;
			}
			let errors = 0;
			let unreachable = false;
			let failure: string | null = null;
			for (const row of rows) {
				try {
					const result = await this.notificationService.syncNow(row.configId);
					errors += result.errors.length;
					unreachable = unreachable || !!result.unreachable;
				} catch (e) {
					failure = failure ?? errorText(e);
				}
			}
			this.state.syncLine = failure ? this.t("applications.sync_now_failed", { error: failure })
				: unreachable ? this.t("applications.sync_now_unreachable")
				: errors === 0 ? this.t("applications.sync_now_done")
				: this.t(`applications.sync_now_errors_${errors === 1 ? "one" : "other"}`, { count: errors });
		} finally {
			if (!this.unmounted) this.state.syncing = false;
			await this.syncReader.run();
		}
	}

	unreadAria(row: UnreadRow): string {
		return this.t(row.count === 1 ? "home_widget.unread.row_one" : "home_widget.unread.row_other", { name: row.name, count: row.count });
	}

	get batteryLow(): boolean {
		const b = (this.state.device as DeviceCard | null)?.battery;
		return !!b && !b.charging && b.levelPct !== null && b.levelPct <= LOW_BATTERY_PCT;
	}

	get batteryText(): string {
		const b = (this.state.device as DeviceCard | null)?.battery;
		if (!b || b.levelPct === null) return "🔋 " + this.t("home_widget.device.battery_unknown");
		const key = b.charging ? "home_widget.device.battery_charging" : "home_widget.device.battery";
		return (this.batteryLow ? "⚠ " : "🔋 ") + this.t(key, { pct: Math.round(b.levelPct) });
	}

	get storageText(): string {
		const s = (this.state.device as DeviceCard | null)?.storage;
		if (!s) return "💾 " + this.t("home_widget.device.storage_unknown");
		const lang = getCurrentLocale();
		return "💾 " + this.t("home_widget.device.storage", { free: formatBytes(s.freeBytes, lang), total: formatBytes(s.totalBytes, lang) });
	}

	get securityFix(): number {
		return (this.state.device as DeviceCard | null)?.security?.fix ?? 0;
	}

	get securityText(): string {
		const c = (this.state.device as DeviceCard | null)?.security;
		if (!c) return "🛡️ " + this.t("home_widget.device.security_unknown");
		if (c.fix === 0) return "✓ " + this.t("home_widget.device.security_ok");
		return "⚠ " + this.t(c.fix === 1 ? "home_widget.device.security_fix_one" : "home_widget.device.security_fix_other", { count: c.fix });
	}
}
