import { onWillStart, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { useFeatureSection } from "../../../utils/featureSection";
import { useOptionsFold, type OptionsFold } from "../fold/optionsFold";
import { OptionsIconComponent } from "../optionsIcons";
import { OptionsHelpComponent } from "../help/options_help_component";
import { isHttpAllowed, setHttpAllowed } from "../../../services/odoo/httpPolicy";
import { reminderSettings, scheduleReminders, setReminderSettings } from "../../../services/calendarReminders";
import { attachmentSettings, setAttachmentSettings } from "../../../services/attachmentService";
import { readSyncAll, syncAllTarget, writeSyncAll, type SyncAllSetting } from "../../../services/syncAllNotes";
import { serverLabel } from "../../../services/noteRemoteDelete";
import { syncConfigIdFor } from "../../../models/syncConfig";
import { Events } from "../../../constants/events";

/** A server « Synchroniser toutes les notes » can name: its sync config id and how the picker shows it. */
interface SyncAllServer {
  id: string;
  label: string;
}

/** The hours a reminder may fire at, offered by the hour list. */
export const HOURS: number[] = Array.from({ length: 24 }, (_, hour) => hour);

/** The most days before its due date a reminder may fire. */
const MAX_DAYS_BEFORE = 30;

/**
 * The « days before » to store for `raw`, a typed or stepped value: rounded
 * to a whole number and held to 0..30. A blank or a text that is no number
 * keeps `current`, the value in force, so a cleared field changes nothing.
 */
export function clampDays(raw: string | number, current: number): number {
  if (typeof raw === "string" && raw.trim() === "") return current;
  const days = Math.round(Number(raw));
  if (!Number.isFinite(days)) return current;
  return Math.min(MAX_DAYS_BEFORE, Math.max(0, days));
}

/**
 * Options › Synchronisation Odoo: a link row to Applications, where each
 * database and its automatic sync are set, then four groups — notes,
 * activity reminders, attachments, security — each with its long help
 * behind ⓘ. The notes group holds « Synchroniser toutes les notes », its
 * server picker and the one line saying what it does now.
 */
export class OptionsSyncComponent extends EnhancedComponent {
  static template = xml`
    <li id="sync" class="options-list__item options-fold options-sync" t-att-class="{ 'options-fold--open': state.expanded }" t-att-hidden="props.hidden">
      <div class="options-fold__header" role="button" tabindex="0"
           t-att-aria-expanded="state.expanded ? 'true' : 'false'" aria-controls="options-sync__body"
           t-on-click="() => this.fold.toggle()" t-on-keydown="(ev) => this.fold.onKey(ev)">
        <t t-slot="icon"/>
        <span class="options-fold__title" t-esc="t('button.odoo_sync')"/>
        <span t-if="props.status" class="options-fold__status" t-esc="props.status"/>
        <span class="options-fold__chevron" aria-hidden="true"><OptionsIconComponent name="'chevron'"/></span>
      </div>
      <t t-slot="aside"/>
      <div t-if="state.expanded" id="options-sync__body" class="options-fold__body options-sync__body">
        <p class="options-fold__intro" t-esc="t('options.intro.sync')"/>
        <div class="options-link-card">
          <button type="button" class="options-link-row" t-on-click="goToApps">
            <span class="options-link-row__icon"><OptionsIconComponent name="'database'"/></span>
            <span class="options-link-row__text">
              <span class="options-link-row__title" t-esc="t('options.sync.apps_title')"/>
              <span class="options-link-row__sub" t-esc="t('options.sync.apps_sub')"/>
            </span>
            <span class="options-link-row__go"><t t-esc="t('options.sync.apps_link')"/><OptionsIconComponent name="'next'"/></span>
          </button>
        </div>

        <div class="options-group">
          <div class="options-group__head">
            <h4 class="options-group__title" t-esc="t('sync.notes_title')"/>
            <OptionsHelpComponent id="'options-sync__notes-help'" title="t('sync.notes_title')" text="t('sync.all_notes_help')"/>
          </div>
          <label class="options-check">
            <input type="checkbox" id="options-sync__all-notes" t-att-checked="state.syncAll.on" t-on-change="(ev) => this.setSyncAllOn(ev.target.checked)" />
            <t t-esc="t('sync.all_notes')"/>
          </label>
          <p class="options-check__hint" id="options-sync__all-notes-hint" t-esc="syncAllHint"/>
          <label t-if="showServerPicker" class="options-field">
            <span class="options-field__label" t-esc="t('sync.all_notes_server')"/>
            <select id="options-sync__all-notes-server" t-on-change="(ev) => this.setSyncAllServer(ev.target.value)">
              <option value="" t-att-selected="!chosenServer" t-esc="t('sync.all_notes_choose')"/>
              <t t-foreach="state.servers" t-as="server" t-key="server.id">
                <option t-att-value="server.id" t-att-selected="server.id === chosenServer" t-esc="server.label"/>
              </t>
            </select>
          </label>
        </div>

        <div class="options-group">
          <div class="options-group__head">
            <h4 class="options-group__title" t-esc="t('sync.reminders_title')"/>
            <OptionsHelpComponent id="'options-sync__reminders-help'" title="t('sync.reminders_title')" text="t('sync.calendar_reminders_hint')"/>
          </div>
          <label class="options-check">
            <input type="checkbox" t-att-checked="state.reminders.enabled" t-on-change="(ev) => this.setReminder('enabled', ev.target.checked)" />
            <t t-esc="t('sync.calendar_reminders')"/>
          </label>
          <p class="options-check__hint" t-esc="t('sync.calendar_reminders_short')"/>
          <div t-if="state.reminders.enabled" class="options-pair">
            <label class="options-field">
              <span class="options-field__label" t-esc="t('sync.calendar_reminders_hour')"/>
              <select t-on-change="(ev) => this.setReminder('hour', ev.target.value)">
                <option t-foreach="hours" t-as="hour" t-key="hour" t-att-value="hour"
                        t-att-selected="state.reminders.hour === hour" t-esc="t('sync.hour_option', { hour })"/>
              </select>
            </label>
            <div class="options-field">
              <span id="options-sync__days-label" class="options-field__label" t-esc="t('sync.calendar_reminders_days')"/>
              <div class="options-stepper">
                <button type="button" t-att-aria-label="t('options.stepper.less', { label: t('sync.calendar_reminders_days') })"
                        t-att-disabled="state.reminders.daysBefore &lt;= 0" t-on-click="() => this.stepDays(-1)">
                  <OptionsIconComponent name="'minus'"/>
                </button>
                <input type="number" min="0" t-att-max="maxDays" step="1" inputmode="numeric" aria-labelledby="options-sync__days-label"
                       t-att-value="state.reminders.daysBefore" t-on-change="onDaysChange" />
                <button type="button" t-att-aria-label="t('options.stepper.more', { label: t('sync.calendar_reminders_days') })"
                        t-att-disabled="state.reminders.daysBefore >= maxDays" t-on-click="() => this.stepDays(1)">
                  <OptionsIconComponent name="'plus'"/>
                </button>
              </div>
            </div>
          </div>
        </div>

        <div class="options-group">
          <div class="options-group__head">
            <h4 class="options-group__title" t-esc="t('sync.attachments_title')"/>
            <OptionsHelpComponent id="'options-sync__attachments-help'" title="t('sync.attachments_title')" text="t('sync.attachments_hint')"/>
          </div>
          <label class="options-check">
            <input type="checkbox" t-att-checked="state.attachments.wifiOnly" t-on-change="(ev) => this.setAttachments('wifiOnly', ev.target.checked)" />
            <t t-esc="t('sync.attachments_wifi')"/>
          </label>
          <p class="options-check__hint" t-esc="t('sync.wifi_only_short')"/>
          <label class="options-sync__info">
            <t t-esc="t('sync.attachments_max')"/>
            <span class="options-suffix">
              <input type="number" min="0" step="1" inputmode="numeric" class="options-sync__max"
                     t-att-placeholder="t('sync.no_limit')" t-att-value="state.attachments.maxMb ?? ''"
                     t-on-change="(ev) => this.setAttachments('maxMb', ev.target.value)" />
              <span t-esc="t('sync.mb')"/>
            </span>
          </label>
        </div>

        <div class="options-group">
          <div class="options-group__head">
            <h4 class="options-group__title" t-esc="t('sync.security_title')"/>
            <OptionsHelpComponent id="'options-sync__security-help'" title="t('sync.security_title')" text="t('sync.allow_http_hint')"/>
          </div>
          <label class="options-check">
            <input type="checkbox" t-att-checked="state.allowHttp" t-on-change="onToggleHttp" />
            <t t-esc="t('sync.allow_http')"/>
          </label>
          <p class="options-check__hint" t-esc="t('sync.allow_http_short')"/>
        </div>
      </div>
    </li>
  `;

  static components = { OptionsHelpComponent, OptionsIconComponent };

  hours = HOURS;

  /** The days field's ceiling, the one clampDays holds a stored value to. */
  maxDays = MAX_DAYS_BEFORE;

  fold!: OptionsFold;

  setup() {
    this.fold = useOptionsFold("sync", {
      isOpen: () => this.state.expanded,
      setOpen: (open) => { this.state.expanded = open; },
    });
    useFeatureSection("sync", () => this.fold.open(false));
    this.state = useState({
      expanded: false, allowHttp: isHttpAllowed(), reminders: { ...reminderSettings() }, attachments: { ...attachmentSettings() },
      syncAll: { on: false, configId: null } as SyncAllSetting,
      servers: [] as SyncAllServer[],
    });
    onWillStart(() => this.loadSyncAll());
  }

  /**
   * Reads « Synchroniser toutes les notes » and the servers it can name:
   * the applications that can sync, in the order they were added, each
   * shown by its host and database. A read that fails leaves it off.
   */
  async loadSyncAll(): Promise<void> {
    try {
      const apps = (await this.appService.getApps()).filter((a) => a.database);
      this.state.servers = apps.map((a) => {
        const id = syncConfigIdFor(a.url, a.username, a.database);
        return { id, label: `${serverLabel(id)} · ${a.database}` };
      });
      this.state.syncAll = await readSyncAll(this.databaseService);
    } catch {
      this.state.syncAll = { on: false, configId: null };
    }
  }

  /** The server the setting stores, while it is set up; else null. */
  get chosenServer(): string | null {
    const id = this.state.syncAll.configId;
    return id !== null && this.state.servers.some((s: SyncAllServer) => s.id === id) ? id : null;
  }

  /**
   * The server picker shows while the setting is on and there is a
   * server to choose: several servers, or one while the stored server is
   * no longer set up (syncAllTarget then sends nothing until a choice).
   */
  get showServerPicker(): boolean {
    const servers: SyncAllServer[] = this.state.servers;
    if (!this.state.syncAll.on || servers.length === 0) return false;
    return servers.length > 1 || (this.state.syncAll.configId !== null && this.chosenServer === null);
  }

  /**
   * What « Synchroniser toutes les notes » does now, one sentence: no
   * server, off, a server still to choose (among several, or the stored
   * one no longer set up), or the server every note goes to
   * (syncAllTarget).
   */
  get syncAllHint(): string {
    const servers: SyncAllServer[] = this.state.servers;
    if (servers.length === 0) return this.t("sync.all_notes_hint_none");
    if (!this.state.syncAll.on) return this.t("sync.all_notes_hint_off");
    const target = syncAllTarget(this.state.syncAll, servers.map((s) => s.id));
    const server = servers.find((s) => s.id === target);
    return server ? this.t("sync.all_notes_hint_on", { server: server.label }) : this.t("sync.all_notes_hint_choose");
  }

  /**
   * Turns « Synchroniser toutes les notes » on or off, the stored server
   * kept; turned on with a single server, that server is stored as the
   * one chosen, so a second server added later does not end the setting.
   */
  async setSyncAllOn(on: boolean): Promise<void> {
    const servers: SyncAllServer[] = this.state.servers;
    const configId = on && servers.length === 1 ? servers[0].id : this.state.syncAll.configId;
    await this.saveSyncAll({ on, configId });
  }

  /** Names the server « Synchroniser toutes les notes » sends to; "" names none. */
  async setSyncAllServer(configId: string): Promise<void> {
    await this.saveSyncAll({ ...this.state.syncAll, configId: configId || null });
  }

  /**
   * Stores the setting, then asks for a flush (Events.OUTBOX_QUEUED): the
   * flush queues the notes it now sends (SyncService.planSyncAll) and
   * cancels the track uploads it no longer does (TrackSyncService.plan).
   */
  private async saveSyncAll(next: SyncAllSetting): Promise<void> {
    await writeSyncAll(this.databaseService, next);
    this.state.syncAll = next;
    this.eventBus?.trigger(Events.OUTBOX_QUEUED, {});
  }

  /** Stores one attachment setting; an empty or zero size is no limit. */
  setAttachments(key: "wifiOnly" | "maxMb", value: boolean | string) {
    const current = attachmentSettings();
    const next = key === "wifiOnly"
      ? { ...current, wifiOnly: value === true }
      : { ...current, maxMb: Number(value) > 0 ? Number(value) : null };
    setAttachmentSettings(next);
    this.state.attachments = { ...attachmentSettings() };
  }

  /**
   * Stores one reminder setting; turning the reminders off cancels those
   * scheduled. The calendar's next refresh schedules them with the new
   * settings.
   */
  async setReminder(key: "enabled" | "hour" | "daysBefore", value: boolean | string | number) {
    const current = reminderSettings();
    const next = key === "daysBefore"
      ? clampDays(value as string | number, current.daysBefore)
      : typeof value === "string" ? Number(value) : value;
    setReminderSettings({ ...current, [key]: next });
    this.state.reminders = { ...reminderSettings() };
    if (!this.state.reminders.enabled) await scheduleReminders([]).catch(() => 0);
  }

  /**
   * The days field's change: stores the value clampDays keeps, then writes
   * it back into the field, which would otherwise go on showing a typed
   * 45 or -2 when the stored value does not change.
   */
  async onDaysChange(ev: { target: any }) {
    await this.setReminder("daysBefore", String(ev.target.value ?? ""));
    ev.target.value = String(this.state.reminders.daysBefore);
  }

  /** The − and + of the days field: one day less or more, held to 0..30. */
  async stepDays(delta: 1 | -1) {
    await this.setReminder("daysBefore", reminderSettings().daysBefore + delta);
  }

  /** Allows or refuses http:// servers for every sync request. */
  onToggleHttp(ev: Event) {
    const allowed = (ev.target as HTMLInputElement).checked;
    setHttpAllowed(allowed);
    this.state.allowHttp = isHttpAllowed();
  }

  toggleExpanded() {
    this.fold.toggle();
  }

  goToApps() {
    this.navigate("/applications");
  }
}
