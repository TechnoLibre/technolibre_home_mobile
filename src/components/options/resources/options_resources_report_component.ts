import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { Share } from "@capacitor/share";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { stageShareTexts } from "../../../services/share/noteShareFiles";
import { isShareCancelled } from "../../../services/share/shareCancel";
import { buildReport, readReport, reportFileBase, reportJson, reportText } from "./hardware_report";

type ReportView = "text" | "json";

interface ReportState {
    /** The report as text and as JSON; null while the reads run. */
    text: string | null;
    json: string | null;
    /** The files' name without extension, from the report's date. */
    base: string;
    view: ReportView;
    sharing: boolean;
    /** The last share failed for another reason than the chooser closed. */
    shareFailed: boolean;
}

/**
 * Options › Ressources › Rapport matériel: everything Ressources reads,
 * gathered once at mount (readReport), kept through the report's
 * whitelists (buildReport) and previewed as text or JSON. « Partager »
 * writes both as rapport-materiel-<date>.txt and .json (hardware-report-
 * in English) side by side in the share cache, then hands them to
 * Android's share sheet in one go. A chooser the user closes says
 * nothing; any other failure leaves a line in a live region.
 *
 * Off Android the page reads nothing and says the report is made on the
 * phone. Nothing is read again while the page stays open: the report is
 * the state at its opening, the date it carries.
 */
export class OptionsResourcesReportComponent extends EnhancedComponent {
    static template = xml`
        <div id="options-resources-report-component" class="devres">
            <HeadingComponent title="t('resources.report.title')" breadcrumbs="breadcrumbs"/>
            <div class="devres__body">
                <p class="devres__report-intro" t-esc="t('resources.report.intro')"/>
                <p t-if="!native" class="devres__unavailable" t-esc="t('resources.report.native_only')"/>
                <p t-elif="s.text === null" class="devres__reading" role="status" t-esc="t('resources.report.reading')"/>
                <t t-else="">
                    <div class="devres__report-views" role="group" t-att-aria-label="t('resources.report.title')">
                        <button type="button" class="devres__chip devres__report-view" data-view="text"
                                t-att-aria-pressed="s.view === 'text' ? 'true' : 'false'"
                                t-on-click="() => this.setView('text')" t-esc="t('resources.report.view_text')"/>
                        <button type="button" class="devres__chip devres__report-view" data-view="json"
                                t-att-aria-pressed="s.view === 'json' ? 'true' : 'false'"
                                t-on-click="() => this.setView('json')" t-esc="t('resources.report.view_json')"/>
                    </div>
                    <pre class="devres__report-preview" tabindex="0" t-esc="preview"/>
                    <button type="button" class="devres__test-action devres__report-share" data-share=""
                            t-att-disabled="s.sharing" t-att-aria-busy="s.sharing ? 'true' : 'false'"
                            t-on-click="share" t-esc="t('resources.report.share')"/>
                    <p t-if="s.shareFailed" class="devres__note" role="status" t-esc="t('resources.report.share_failed')"/>
                </t>
            </div>
        </div>
    `;

    static components = { HeadingComponent };

    s!: ReportState;
    private unmounted = false;

    setup(): void {
        this.s = useState<ReportState>({
            text: null,
            json: null,
            base: "",
            view: "text",
            sharing: false,
            shareFailed: false,
        });
        onMounted(() => {
            if (this.native) void this.read();
        });
        onWillUnmount(() => {
            this.unmounted = true;
        });
    }

    get native(): boolean {
        return Capacitor.isNativePlatform();
    }

    get breadcrumbs(): Array<{ label: string; url: string }> {
        return [
            { label: "Options", url: "/options" },
            { label: this.t("heading.resources"), url: "/options/resources" },
        ];
    }

    get preview(): string {
        return (this.s.view === "json" ? this.s.json : this.s.text) ?? "";
    }

    setView(view: ReportView): void {
        this.s.view = view;
    }

    /** Reads every part once and keeps the report as text and JSON. */
    private async read(): Promise<void> {
        const reads = await readReport();
        if (this.unmounted) return;
        const now = new Date();
        const report = buildReport(reads, now);
        this.s.base = reportFileBase(now);
        this.s.json = reportJson(report);
        this.s.text = reportText(report);
    }

    /** Stages the .txt then the .json and opens the share sheet with both. */
    async share(): Promise<void> {
        const { text, json, base } = this.s;
        if (text === null || json === null || this.s.sharing) return;
        this.s.sharing = true;
        this.s.shareFailed = false;
        try {
            const files = await stageShareTexts([{ name: `${base}.txt`, text }, { name: `${base}.json`, text: json }]);
            await Share.share({ title: this.t("resources.report.title"), files, dialogTitle: this.t("resources.report.share") });
        } catch (e) {
            if (!isShareCancelled(e) && !this.unmounted) {
                console.warn("[report] share failed:", e);
                this.s.shareFailed = true;
            }
        } finally {
            if (!this.unmounted) this.s.sharing = false;
        }
    }
}
