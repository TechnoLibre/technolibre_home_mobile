import { xml } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";
import type { MigrationHistoryEntry } from "../../../services/migrationService";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale, t } from "../../../i18n";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(getCurrentLocale(), {
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

/**
 * The text of the history dialog: one numbered paragraph per entry, in the
 * order given, with its versions, description, date, duration and the
 * counts of each kind of data that had something to migrate.
 */
export function formatMigrationHistory(history: MigrationHistoryEntry[]): string {
  if (history.length === 0) return t("options.migration_history.empty");
  return history.map((entry, i) => {
    const lines: string[] = [];
    lines.push(`${i + 1}. v${entry.fromVersion} → v${entry.version}`);
    if (entry.description) lines.push(`   ${entry.description}`);
    lines.push(`   ${t("options.migration_history.ran_at", { date: formatDate(entry.executedAt) })}`);
    lines.push(`   ${t("options.migration_history.duration", { ms: entry.durationMs })}`);
    for (const [entity, c] of Object.entries(entry.counts)) {
      const total = c.migrated + c.skipped;
      if (total > 0) {
        lines.push(`   ${t("options.migration_history.count", { entity, migrated: c.migrated, total })}`);
      }
    }
    return lines.join("\n");
  }).join("\n\n");
}

/** Options row that shows, in a dialog, the migration_history table of the database. */
export class OptionsMigrationHistoryComponent extends EnhancedComponent {
  static template = xml`
    <li id="migration-history" class="options-list__item" t-att-hidden="props.hidden">
      <a data-options-primary="" href="#" t-on-click.stop.prevent="onShowHistoryClick">
        <t t-slot="icon"/>
        <span t-esc="t('options.migration_history')"/>
      </a>
      <t t-slot="aside"/>
    </li>
  `;

  async onShowHistoryClick() {
    let message: string;
    try {
      message = formatMigrationHistory(await this.databaseService.getMigrationHistory());
    } catch (error: unknown) {
      message = t("options.migration_history.read_error", { error: String(error) });
    }
    await Dialog.alert({ title: t("options.migration_history"), message });
  }
}
