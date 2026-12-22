import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { getCurrentLocale } from "../../../i18n";
import { HeadingComponent } from "../../heading/heading_component";
import { SECURITY_LOG_FILTERS, filterLog } from "../../../services/security/securityLog";
import type { SecurityLogEntry, SecurityLogFilter } from "../../../services/security/securityLog";
import { shareSecurityLog } from "../../../services/security/securityLogExport";
import { SECURITY_ROUTE } from "./options_security_component";
import { SEVERITY_ICONS, entryDetailLines, entrySummary, entryTime, entryTitle, groupByDay, severityLabel } from "./log_view";

interface LogState {
    /** undefined while the first read runs, null when it failed. */
    entries: SecurityLogEntry[] | null | undefined;
    filter: SecurityLogFilter;
    /** What the live region says after an export or a clear; "" otherwise. */
    notice: string;
    busy: boolean;
}

/**
 * Options › Sécurité › Journal de sécurité: the entries of the last 90
 * days (SecurityLogService), grouped by day, newest first. Each entry is a
 * fold whose summary gives its time, its severity, its title and its
 * summary, and whose body lists its detail lines (log_view.ts). A radio
 * group keeps one kind, or all.
 *
 * « Exporter (texte) » and « Exporter (JSON) » share the anonymized log
 * (securityLogExport.ts); « Vider le journal » asks first, then leaves
 * only the entry that says the log was cleared. The page reads at mount
 * and again each time the log changes while it is open.
 *
 * The log lives in the database of the phone: without
 * env.securityLog (off Android) the page says so and offers nothing.
 */
export class OptionsSecurityLogComponent extends EnhancedComponent {
    static template = xml`
    <div id="options-security-log-component" class="guide security">
      <HeadingComponent title="t('security.log.title')" breadcrumbs="breadcrumbs"/>
      <div class="guide__body">
        <p class="guide__lead" t-esc="t('security.log.intro')"/>
        <p t-if="!securityLog" class="guide__muted security__native-only" t-esc="t('security.log.native_only')"/>
        <t t-else="">
          <p class="guide__muted security__log-retention" t-esc="t('security.log.retention')"/>
          <fieldset class="security__log-filters">
            <legend t-esc="t('security.log.filter.label')"/>
            <label t-foreach="filters" t-as="f" t-key="f" class="security__log-filter">
              <input type="radio" name="security-log-filter" t-att-value="f" t-att-data-filter="f"
                     t-att-checked="state.filter === f" t-on-change="() => this.setFilter(f)"/>
              <t t-esc="t('security.log.filter.' + f)"/>
            </label>
          </fieldset>
          <p t-if="state.entries === undefined" class="guide__muted security__reading" t-esc="t('security.log.reading')"/>
          <p t-elif="state.entries === null" class="guide__error security__failed" t-esc="t('security.log.failed')"/>
          <p t-elif="!groups.length" class="guide__muted security__log-empty" t-esc="t(state.entries.length ? 'security.log.empty_filter' : 'security.log.empty')"/>
          <section t-foreach="groups" t-as="group" t-key="group.day" class="guide__section security__log-day">
            <h2 t-esc="group.day"/>
            <ul class="security__log-list">
              <li t-foreach="group.entries" t-as="e" t-key="e.id" class="security__log-entry"
                  t-att-data-entry="e.id" t-att-data-severity="e.severity">
                <details>
                  <summary>
                    <span class="security__log-time" t-esc="time(e)"/>
                    <t t-if="e.severity !== 'info'">
                      <t t-esc="' '"/>
                      <span class="guide__badge security__status" t-att-data-status="e.severity === 'risk' ? 'fix' : 'review'">
                        <span class="security__status-icon" aria-hidden="true" t-esc="icon(e)"/>
                        <t t-esc="severity(e)"/>
                      </span>
                    </t>
                    <t t-esc="' '"/>
                    <span class="security__log-title" t-esc="title(e)"/>
                    <t t-set="line" t-value="summary(e)"/>
                    <t t-if="line">
                      <t t-esc="' '"/>
                      <span class="security__log-summary" t-esc="line"/>
                    </t>
                  </summary>
                  <ul class="security__log-detail">
                    <li t-foreach="detailLines(e)" t-as="d" t-key="d_index" t-esc="d"/>
                  </ul>
                </details>
              </li>
            </ul>
          </section>
          <div class="security__log-actions">
            <button type="button" class="guide__action" data-export="text" t-att-disabled="state.busy"
                    t-on-click="() => this.exportAs('text')" t-esc="t('security.log.export_text')"/>
            <button type="button" class="guide__action" data-export="json" t-att-disabled="state.busy"
                    t-on-click="() => this.exportAs('json')" t-esc="t('security.log.export_json')"/>
            <button type="button" class="guide__action security__log-clear" data-clear="" t-att-disabled="state.busy"
                    t-on-click="() => this.clear()" t-esc="t('security.log.clear')"/>
          </div>
          <p class="guide__muted security__log-notice" role="status" t-esc="state.notice"/>
        </t>
      </div>
    </div>
  `;

    static components = { HeadingComponent };

    declare state: LogState;

    private unmounted = false;
    private readonly follow = (): void => void this.load();

    setup(): void {
        this.state = useState<LogState>({ entries: undefined, filter: "all", notice: "", busy: false });
        onMounted(() => {
            const log = this.securityLog;
            if (!log) return;
            log.onChange = this.follow;
            void this.load();
        });
        onWillUnmount(() => {
            this.unmounted = true;
            const log = this.securityLog;
            if (log && log.onChange === this.follow) log.onChange = null;
        });
    }

    get breadcrumbs(): Array<{ label: string; url: string }> {
        return [
            { label: this.t("options.title"), url: "/options" },
            { label: this.t("security.title"), url: SECURITY_ROUTE },
        ];
    }

    get filters(): readonly SecurityLogFilter[] {
        return SECURITY_LOG_FILTERS;
    }

    get groups(): Array<{ day: string; entries: SecurityLogEntry[] }> {
        return groupByDay(filterLog(this.state.entries ?? [], this.state.filter), getCurrentLocale());
    }

    private readonly tr = (key: string, params?: Record<string, string | number>): string => this.t(key, params);

    time(e: SecurityLogEntry): string {
        return entryTime(e, getCurrentLocale());
    }

    icon(e: SecurityLogEntry): string {
        return SEVERITY_ICONS[e.severity];
    }

    severity(e: SecurityLogEntry): string {
        return severityLabel(e.severity, this.tr);
    }

    title(e: SecurityLogEntry): string {
        return entryTitle(e, this.tr);
    }

    summary(e: SecurityLogEntry): string {
        return entrySummary(e, this.tr);
    }

    detailLines(e: SecurityLogEntry): string[] {
        return entryDetailLines(e, this.tr, getCurrentLocale());
    }

    setFilter(f: SecurityLogFilter): void {
        this.state.filter = f;
    }

    /** Reads the log; a failed re-read keeps the entries shown. */
    async load(): Promise<void> {
        const log = this.securityLog;
        if (!log) return;
        try {
            const entries = await log.list();
            if (!this.unmounted) this.state.entries = entries;
        } catch (e) {
            console.warn("[security] log unreadable:", e instanceof Error ? e.name : typeof e);
            if (!this.unmounted && this.state.entries === undefined) this.state.entries = null;
        }
    }

    /** Shares the whole log, anonymized; the live region says when there is nothing to share or it failed. */
    async exportAs(format: "text" | "json"): Promise<void> {
        const log = this.securityLog;
        if (!log || this.state.busy) return;
        this.state.busy = true;
        this.state.notice = "";
        try {
            const result = await shareSecurityLog(format, await log.list(), this.tr, getCurrentLocale());
            if (!this.unmounted && result === "empty") this.state.notice = this.t("security.log.export_empty");
        } catch (e) {
            console.warn("[security] log not exported:", e instanceof Error ? e.name : typeof e);
            if (!this.unmounted) this.state.notice = this.t("security.log.export_failed");
        } finally {
            if (!this.unmounted) this.state.busy = false;
        }
    }

    /** Asks first, then empties the log; the page re-reads through onChange. */
    async clear(): Promise<void> {
        const log = this.securityLog;
        if (!log || this.state.busy) return;
        this.state.busy = true;
        this.state.notice = "";
        try {
            const { value } = await Dialog.confirm({
                title: this.t("security.log.clear"),
                message: this.t("security.log.clear_confirm"),
                okButtonTitle: this.t("security.log.clear"),
                cancelButtonTitle: this.t("button.cancel"),
            });
            if (!value) return;
            await log.clear();
            if (!this.unmounted) this.state.notice = this.t("security.log.cleared");
        } catch (e) {
            console.warn("[security] log not cleared:", e instanceof Error ? e.name : typeof e);
            if (!this.unmounted) this.state.notice = this.t("security.log.clear_failed");
        } finally {
            if (!this.unmounted) this.state.busy = false;
        }
    }
}
