import { onMounted, useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { useFeatureSection } from "../../../utils/featureSection";
import { useOptionsFold, type OptionsFold } from "../fold/optionsFold";
import { OptionsIconComponent } from "../optionsIcons";
import { ReminderService, Reminder, INTERVAL_OPTIONS } from "../../../services/reminderService";
import { getCurrentLocale } from "../../../i18n";

export class OptionsRemindersComponent extends EnhancedComponent {
  static template = xml`
    <li id="reminders" class="options-list__item options-fold options-reminders" t-att-class="{ 'options-fold--open': state.expanded }" t-att-hidden="props.hidden">
      <div class="options-fold__header" role="button" tabindex="0"
           t-att-aria-expanded="state.expanded ? 'true' : 'false'" aria-controls="options-reminders__body"
           t-on-click="() => this.fold.toggle()" t-on-keydown="(ev) => this.fold.onKey(ev)">
        <t t-slot="icon"/>
        <span class="options-fold__title" t-esc="t('button.reminders')"/>
        <span t-if="activeCount > 0" class="options-fold__status" t-esc="activeCount + ' ' + t('label.active_count')"/>
        <span class="options-fold__chevron" aria-hidden="true"><OptionsIconComponent name="'chevron'"/></span>
      </div>
      <t t-slot="aside"/>

      <div t-if="state.expanded" id="options-reminders__body" class="options-fold__body options-reminders__body">
        <p class="options-fold__intro" t-esc="t('options.intro.reminders')"/>

        <!-- New reminder form -->
        <div class="options-reminders__form">
          <label class="options-reminders__label" t-esc="t('label.message')"/>
          <input
            class="options-reminders__input"
            type="text"
            t-att-placeholder="t('placeholder.reminder_message')"
            maxlength="120"
            t-att-value="state.draft.message"
            t-on-input="onMessageInput"
          />

          <label class="options-reminders__label" t-esc="t('label.interval')"/>
          <select class="options-reminders__select" t-on-change="onIntervalChange">
            <t t-foreach="intervals" t-as="opt" t-key="opt.minutes">
              <option
                t-att-value="opt.minutes"
                t-att-selected="state.draft.intervalMinutes === opt.minutes"
                t-esc="opt.label"
              />
            </t>
          </select>

          <button
            class="options-reminders__btn options-reminders__btn--add"
            t-att-disabled="!state.draft.message.trim() or state.isBusy"
            t-on-click="addReminder"
          >
            <t t-if="state.isBusy" t-esc="t('label.saving')"/>
            <t t-else="" t-esc="t('button.add_reminder')"/>
          </button>
        </div>

        <!-- Active reminders list -->
        <ul t-if="state.reminders.length" class="options-reminders__list">
          <li
            t-foreach="state.reminders"
            t-as="reminder"
            t-key="reminder.id"
            class="options-reminders__item"
          >
            <div class="options-reminders__item-info">
              <span class="options-reminders__item-msg" t-esc="reminder.message" />
              <span class="options-reminders__item-meta">
                <t t-esc="intervalLabel(reminder.intervalMinutes)" />
                — <span t-att-class="'options-reminders__status options-reminders__status--' + (reminder.active ? 'active' : 'paused')">
                  <t t-esc="reminder.active ? t('label.enabled') : t('label.disabled')" />
                </span>
              </span>
              <span class="options-reminders__item-date">
                <t t-esc="formatDate(reminder.createdAt)" />
              </span>
            </div>
            <div class="options-reminders__item-actions">
              <button
                class="options-reminders__btn options-reminders__btn--toggle"
                t-att-disabled="state.isBusy"
                t-on-click="() => this.toggleReminder(reminder)"
                t-esc="reminder.active ? '⏸' : '▶'"
              />
              <button
                class="options-reminders__btn options-reminders__btn--delete"
                t-att-disabled="state.isBusy"
                t-on-click="() => this.deleteReminder(reminder)"
              >✕</button>
            </div>
          </li>
        </ul>

        <p t-if="!state.reminders.length" class="options-reminders__empty" t-esc="t('message.no_reminders')" />

        <p t-if="state.error" class="options-reminders__error" t-esc="state.error" />
      </div>
    </li>
  `;

  static components = { OptionsIconComponent };

  private svc!: ReminderService;

  fold!: OptionsFold;

  setup() {
    this.fold = useOptionsFold("reminders", {
      isOpen: () => this.state.expanded,
      setOpen: (open) => { this.state.expanded = open; },
    });
    useFeatureSection("reminders", () => this.fold.open(false));
    this.svc = new ReminderService(this.databaseService);
    this.state = useState({
      expanded: false,
      reminders: [] as Reminder[],
      draft: { message: "", intervalMinutes: 30 },
      isBusy: false,
      error: "",
    });
    onMounted(() => this.loadReminders());
  }

  get intervals() {
    return INTERVAL_OPTIONS;
  }

  get activeCount(): number {
    return this.state.reminders.filter((r: Reminder) => r.active).length;
  }

  intervalLabel(minutes: number): string {
    return INTERVAL_OPTIONS.find((o) => o.minutes === minutes)?.label
      ?? `${minutes} min`;
  }

  formatDate(iso: string): string {
    if (!iso) return "—";
    const locale = getCurrentLocale() === "en" ? "en-CA" : "fr-CA";
    return new Date(iso).toLocaleDateString(locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }

  toggleExpanded() {
    this.fold.toggle();
  }

  onMessageInput(e: Event) {
    this.state.draft.message = (e.target as HTMLInputElement).value;
  }

  onIntervalChange(e: Event) {
    this.state.draft.intervalMinutes = parseInt(
      (e.target as HTMLSelectElement).value,
      10
    );
  }

  async addReminder() {
    const { message, intervalMinutes } = this.state.draft;
    if (!message.trim() || this.state.isBusy) return;

    this.state.isBusy = true;
    this.state.error = "";
    try {
      const granted = await this.svc.requestPermission();
      if (!granted) {
        this.state.error = this.t("error.notification_permission_denied");
        return;
      }
      let reminder = this.svc.create(message.trim(), intervalMinutes);
      reminder = await this.svc.activate(reminder);

      const updated = [...this.state.reminders, reminder];
      await this.svc.saveAll(updated);
      this.state.reminders = updated;
      this.state.draft.message = "";
    } catch (e: unknown) {
      this.state.error = `${this.t("label.error")} : ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      this.state.isBusy = false;
    }
  }

  async toggleReminder(reminder: Reminder) {
    if (this.state.isBusy) return;
    this.state.isBusy = true;
    this.state.error = "";
    try {
      const updated = reminder.active
        ? await this.svc.deactivate(reminder)
        : await this.svc.activate(reminder);

      const list = this.state.reminders.map((r: Reminder) =>
        r.id === reminder.id ? updated : r
      );
      await this.svc.saveAll(list);
      this.state.reminders = list;
    } catch (e: unknown) {
      this.state.error = `${this.t("label.error")} : ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      this.state.isBusy = false;
    }
  }

  async deleteReminder(reminder: Reminder) {
    if (this.state.isBusy) return;
    this.state.isBusy = true;
    this.state.error = "";
    try {
      await this.svc.deactivate(reminder);
      const list = this.state.reminders.filter((r: Reminder) => r.id !== reminder.id);
      await this.svc.saveAll(list);
      this.state.reminders = list;
    } catch (e: unknown) {
      this.state.error = `${this.t("label.error")} : ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      this.state.isBusy = false;
    }
  }

  private async loadReminders() {
    this.state.reminders = await this.svc.loadAll();
  }
}
