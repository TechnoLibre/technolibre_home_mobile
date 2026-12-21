import { onMounted, onWillUnmount, useRef, useState, xml } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";

import { EnhancedComponent } from "../../../../js/enhancedComponent";
import { HeadingComponent } from "../../../heading/heading_component";
import { HardwarePlugin } from "../../../../plugins/hardwarePlugin";
import type { BatteryHardware, ChipInfo } from "../../../../plugins/hardwarePlugin";
import { openInBrowser } from "../../../../services/openInBrowser";
import { useAnchorScroll } from "../../../../utils/anchorScroll";
import { phoneName } from "../hardware_info_view";
import { TORCH_ROUTE } from "../hardware_view";
import { loadOpenSections, RESOURCE_ANCHORS, saveOpenSections } from "../resources_view";
import type { ResourceAnchor, SectionId } from "../resources_view";
import { GuideIconComponent } from "./guide_icons";
import { ifixitSearchUrl, linkFailure } from "./guide_links";
import type { LinkFailure } from "./guide_links";
import { scrollToHeading } from "./guide_toc";
import type { TocEntry } from "./guide_toc";

/** Options › Ressources, where a check opens its sections. */
export const RESOURCES_ROUTE = "/options/resources";

/**
 * Where a check's « Vérifier » button leads: Ressources with `sections`
 * opened, scrolled to the element `anchor`, or the page at `route`. A
 * check without a target has nothing in the app to test with, and its
 * text says so.
 */
export type CheckTarget = { sections: SectionId[]; anchor: ResourceAnchor } | { route: string };

/** One point of « Diagnostiquer avant d'ouvrir »; its texts are guide.repair.diag.<id>.*. */
export interface RepairCheck {
    id: string;
    target: CheckTarget | null;
    /** True when the point carries a warning line (guide.repair.diag.<id>.warn). */
    warn?: boolean;
}

/** The checks, in reading order. */
export const REPAIR_CHECKS: readonly RepairCheck[] = [
    { id: "battery", target: { sections: ["battery", "hardware"], anchor: RESOURCE_ANCHORS.battery }, warn: true },
    { id: "charge", target: { sections: ["battery"], anchor: RESOURCE_ANCHORS.power } },
    { id: "torch", target: { route: TORCH_ROUTE } },
    { id: "vibrator", target: { sections: ["hardware"], anchor: RESOURCE_ANCHORS.vibrator } },
    { id: "cameras", target: { sections: ["hardware"], anchor: RESOURCE_ANCHORS.cameras } },
    { id: "audio", target: { sections: ["hardware"], anchor: RESOURCE_ANCHORS.audio } },
    { id: "sensors", target: { sections: ["sensors"], anchor: RESOURCE_ANCHORS.sensors } },
    { id: "screen", target: null },
];

/** The id of a check's card, and the hash Back returns to after its « Vérifier ». */
export function checkAnchor(id: string): string {
    return `guide-check-${id}`;
}

/** The safety points, in reading order; their texts are guide.repair.safety.<id>. */
export const SAFETY_POINTS = ["backup", "discharge", "puncture", "swollen", "connector", "static", "heat", "wet"] as const;

/** The common repairs, in reading order; their texts are guide.repair.fix.<id>.<field>. */
export const REPAIRS = ["battery", "screen", "port", "cameras", "buttons"] as const;

/**
 * What each common repair lists, in that order, under its difficulty
 * badge and the line that explains it (guide.repair.fix.<id>.difficulty).
 */
export const REPAIR_FIELDS = ["symptoms", "part", "trap"] as const;

/**
 * Options › Ressources › Matériel › Guide de réparation, read offline: the
 * phone's card, checks to run in the app before opening the phone, safety
 * rules, the common repairs in general terms, links for the phone's model
 * and a note on the right to repair. All text comes from the dictionaries;
 * nothing is fetched.
 *
 * On a native platform the page reads getChip and getBatteryHardware once
 * at mount, each on its own. The card lists what came back (maker, model,
 * code name, Android's battery health, the estimated health) and is left
 * out when both reads fail; elsewhere nothing is read and the page shows no
 * card. The iFixit button searches the maker and model when the chip read
 * gave them, iFixit's front page otherwise; it goes through openInBrowser
 * (the system browser, never the WebView), and a rejection leaves a line
 * under it until the next click. A check's « Vérifier » opens its
 * Ressources sections in the stored open state, then navigates there with
 * the hash of the element it names, which Ressources scrolls to; or it
 * navigates to its page. Either way the guide's own history entry first
 * takes the check's card as its hash, so Back lands on that card at once,
 * outlined a moment and focused, rather than at the top. « Agrandir le texte » turns the larger size on
 * and becomes « Diminuer le texte », which turns it off. « Sur cette page »
 * brings a section to the top of the column and focuses its heading.
 */
export class OptionsRepairGuideComponent extends EnhancedComponent {
    static template = xml`
    <div id="options-repair-guide-component" class="guide" t-ref="root">
      <HeadingComponent title="t('guide.repair.title')" breadcrumbs="breadcrumbs"/>
      <div class="guide__body" t-att-class="{ 'guide__body--large': state.large }">
        <div class="guide__header">
          <p class="guide__lead" t-esc="t('guide.repair.intro')"/>
          <button type="button" class="guide__action guide__size" t-att-class="{ 'guide__size--on': state.large }"
                  t-on-click="() => this.toggleLarge()" t-esc="t(state.large ? 'guide.smaller' : 'guide.larger')"/>
          <nav class="guide__toc" aria-labelledby="guide-repair-toc">
            <p id="guide-repair-toc" class="guide__toc-title" t-esc="t('guide.toc')"/>
            <ul class="guide__toc-list">
              <li t-foreach="toc" t-as="entry" t-key="entry.id">
                <button type="button" class="guide__toc-link" t-att-data-toc="entry.id"
                        t-on-click="() => this.goTo(entry.id)" t-esc="entry.label"/>
              </li>
            </ul>
          </nav>
        </div>

        <section t-if="showPhone" class="guide__card" aria-labelledby="guide-repair-phone">
          <div class="guide__card-head">
            <span class="guide__tile"><GuideIconComponent name="'phone'"/></span>
            <h2 id="guide-repair-phone" t-esc="t('guide.repair.phone.title')"/>
          </div>
          <p t-if="reading" class="guide__muted">…</p>
          <dl t-else="" class="guide__facts guide__facts--grid">
            <t t-foreach="phoneFacts" t-as="fact" t-key="fact.key">
              <div class="guide__fact" t-att-class="{ 'guide__fact--wide': fact.key === 'health-estimate' }">
                <dt t-esc="fact.label"/>
                <dd>
                  <t t-esc="fact.value"/>
                  <span t-if="fact.hint" class="guide__muted" t-esc="' (' + fact.hint + ')'"/>
                </dd>
              </div>
            </t>
          </dl>
        </section>

        <section class="guide__section" aria-labelledby="guide-repair-diag">
          <h2 id="guide-repair-diag" t-esc="t('guide.repair.diag.title')"/>
          <p t-esc="t('guide.repair.diag.intro')"/>
          <ul class="guide__checks">
            <li t-foreach="checks" t-as="check" t-key="check.id" class="guide__check" t-att-id="checkAnchor(check.id)">
              <div class="guide__check-head">
                <span class="guide__tile"><GuideIconComponent name="check.id"/></span>
                <h3 t-esc="t('guide.repair.diag.' + check.id + '.name')"/>
              </div>
              <p t-esc="t('guide.repair.diag.' + check.id + '.text')"/>
              <p t-if="check.warn" class="guide__warning" role="note">
                <strong><span class="guide__warning-icon" aria-hidden="true">⚠ </span><t t-esc="t('guide.warning')"/></strong>
                <t t-esc="' ' + t('guide.repair.diag.' + check.id + '.warn')"/>
              </p>
              <button t-if="check.target" type="button" class="guide__action guide__go"
                      t-att-aria-label="t('guide.repair.diag.check_aria', {name: t('guide.repair.diag.' + check.id + '.name')})"
                      t-on-click="() => this.openCheck(check)">
                <t t-esc="t('guide.repair.diag.check')"/> <span aria-hidden="true">›</span>
              </button>
            </li>
          </ul>
        </section>

        <section class="guide__section" aria-labelledby="guide-repair-safety">
          <h2 id="guide-repair-safety" t-esc="t('guide.repair.safety.title')"/>
          <div class="guide__warning guide__callout" role="note">
            <p class="guide__warning-title">
              <strong><span class="guide__warning-icon" aria-hidden="true">⚠ </span><t t-esc="t('guide.warning')"/></strong>
            </p>
            <ul class="guide__points">
              <li t-foreach="safetyPoints" t-as="point" t-key="point" t-esc="t('guide.repair.safety.' + point)"/>
            </ul>
          </div>
        </section>

        <section class="guide__section" aria-labelledby="guide-repair-fixes">
          <h2 id="guide-repair-fixes" t-esc="t('guide.repair.fix.title')"/>
          <p t-esc="t('guide.repair.fix.intro')"/>
          <div t-foreach="repairs" t-as="fix" t-key="fix" class="guide__panel guide__fix" t-att-data-fix="fix">
            <div class="guide__fix-head">
              <h3 t-esc="t('guide.repair.fix.' + fix + '.name')"/>
              <p class="guide__badge" t-esc="t('guide.repair.fix.level', {level: t('guide.repair.fix.' + fix + '.level')})"/>
            </div>
            <p class="guide__fix-why" t-esc="t('guide.repair.fix.' + fix + '.difficulty')"/>
            <dl class="guide__facts">
              <div t-foreach="repairFields" t-as="field" t-key="field" class="guide__fact">
                <dt t-esc="t('guide.repair.fix.' + field)"/>
                <dd t-esc="t('guide.repair.fix.' + fix + '.' + field)"/>
              </div>
            </dl>
          </div>
          <p class="guide__note" t-esc="t('guide.repair.fix.seal')"/>
        </section>

        <section class="guide__section" aria-labelledby="guide-repair-links">
          <h2 id="guide-repair-links" t-esc="t('guide.repair.links.title')"/>
          <p t-esc="t('guide.repair.links.ifixit_text')"/>
          <button type="button" class="guide__action guide__link"
                  t-att-aria-label="t('guide.opens_browser', {label: ifixitLabel})"
                  t-on-click="() => this.openIfixit()">
            <span class="guide__link-label" t-esc="ifixitLabel"/>
            <span class="guide__link-icon"><GuideIconComponent name="'external'"/></span>
          </button>
          <p t-if="state.linkFailure" class="guide__error" t-esc="linkFailureText"/>
          <p class="sr-only" role="status" t-esc="state.linkFailure ? linkFailureText : ''"/>
          <p t-esc="makerText"/>
        </section>

        <section class="guide__section" aria-labelledby="guide-repair-rights">
          <h2 id="guide-repair-rights" t-esc="t('guide.repair.rights.title')"/>
          <p t-esc="t('guide.repair.rights.text')"/>
          <p t-esc="t('guide.repair.rights.scope')"/>
        </section>
      </div>
    </div>
  `;

    static components = { HeadingComponent, GuideIconComponent };

    private unmounted = false;

    setup(): void {
        const native = Capacitor.isNativePlatform();
        this.state = useState({
            // undefined while read, null when the read failed or the platform has no plugin
            chip: (native ? undefined : null) as ChipInfo | null | undefined,
            battery: (native ? undefined : null) as BatteryHardware | null | undefined,
            large: false,
            linkFailure: null as LinkFailure | null,
        });
        onMounted(() => {
            if (native) this.load();
        });
        onWillUnmount(() => {
            this.unmounted = true;
        });
        const root = useRef("root");
        useAnchorScroll(REPAIR_CHECKS.map((c) => checkAnchor(c.id)), () => root.el, {
            flashClass: "guide__check--flash",
            smooth: false,
        });
    }

    get breadcrumbs(): Array<{ label: string; url: string }> {
        return [
            { label: this.t("options.title"), url: "/options" },
            { label: this.t("heading.resources"), url: RESOURCES_ROUTE },
        ];
    }

    private load(): void {
        void this.read("chip", () => HardwarePlugin.getChip()).then((c) => {
            if (!this.unmounted) this.state.chip = c;
        });
        void this.read("battery", () => HardwarePlugin.getBatteryHardware()).then((b) => {
            if (!this.unmounted) this.state.battery = b;
        });
    }

    /** `read()`'s value, or null when it rejects. */
    private async read<T>(kind: string, read: () => Promise<T>): Promise<T | null> {
        try {
            return await read();
        } catch (e) {
            console.warn(`[repair guide] ${kind} unavailable:`, e);
            return null;
        }
    }

    get checks(): readonly RepairCheck[] {
        return REPAIR_CHECKS;
    }

    get safetyPoints(): readonly string[] {
        return SAFETY_POINTS;
    }

    get repairs(): readonly string[] {
        return REPAIRS;
    }

    get repairFields(): readonly string[] {
        return REPAIR_FIELDS;
    }

    /** True while a read is pending, or when one of them gave something. */
    get showPhone(): boolean {
        return this.state.chip !== null || this.state.battery !== null;
    }

    /** True until both reads have answered. */
    get reading(): boolean {
        return this.state.chip === undefined || this.state.battery === undefined;
    }

    /** The card's lines, each only when its value is known. */
    get phoneFacts(): Array<{ key: string; label: string; value: string; hint?: string }> {
        const c: ChipInfo | null = this.state.chip;
        const b: BatteryHardware | null = this.state.battery;
        const out: Array<{ key: string; label: string; value: string; hint?: string }> = [];
        if (c?.manufacturer) out.push({ key: "maker", label: this.t("guide.repair.phone.maker"), value: c.manufacturer });
        if (c?.model) out.push({ key: "model", label: this.t("guide.repair.phone.model"), value: c.model });
        if (c?.device) out.push({ key: "codename", label: this.t("guide.repair.phone.codename"), value: c.device });
        if (b?.health) {
            out.push({ key: "health", label: this.t("resources.hw.battery_hw.health"), value: this.t(`resources.health.${b.health}`) });
        }
        if (b && b.estimatedHealthPct !== null) {
            out.push({
                key: "health-estimate",
                label: this.t("resources.hw.battery_hw.health_estimate"),
                value: `≈ ${b.estimatedHealthPct} %`,
                hint: this.t("resources.hw.battery_hw.health_estimate_hint"),
            });
        }
        if (out.length === 0) out.push({ key: "none", label: this.t("guide.repair.phone.title"), value: this.t("resources.unavailable") });
        return out;
    }

    /** The maker and model the chip read gave, as the Puce card names the phone; null without them. */
    get phone(): string | null {
        const c: ChipInfo | null | undefined = this.state.chip;
        return c ? phoneName(c.manufacturer, c.model) : null;
    }

    get ifixitLabel(): string {
        const phone = this.phone;
        return phone ? this.t("guide.repair.links.ifixit", { model: phone }) : this.t("guide.repair.links.ifixit_generic");
    }

    get makerText(): string {
        const maker = this.state.chip?.manufacturer;
        return maker
            ? this.t("guide.repair.links.maker", { maker })
            : this.t("guide.repair.links.maker_generic");
    }

    get linkFailureText(): string {
        return this.t(this.state.linkFailure === "no_app" ? "card.link.no_app" : "card.link.failed");
    }

    /** Opens the iFixit search in the system browser; a rejection stays under the button until the next click. */
    async openIfixit(): Promise<void> {
        this.state.linkFailure = null;
        try {
            await openInBrowser(ifixitSearchUrl(this.phone));
        } catch (e) {
            if (this.unmounted) return;
            const failure = linkFailure(e);
            if (failure === "failed") console.warn("[repair guide] link not opened:", e);
            this.state.linkFailure = failure;
        }
    }

    checkAnchor(id: string): string {
        return checkAnchor(id);
    }

    /**
     * Gives the guide's history entry the check's card as its hash, then
     * opens the check's Ressources sections in the stored open state, the
     * others as they were, and goes to `/options/resources#<anchor>`; a
     * check with a page goes to it.
     */
    openCheck(check: RepairCheck): void {
        const target = check.target;
        if (!target) return;
        const here = window.location.pathname + window.location.search;
        history.replaceState(history.state, "", `${here}#${checkAnchor(check.id)}`);
        if ("route" in target) {
            this.navigate(target.route);
            return;
        }
        const open = loadOpenSections();
        for (const id of target.sections) open[id] = true;
        saveOpenSections(open);
        this.navigate(`${RESOURCES_ROUTE}#${target.anchor}`);
    }

    /** « Sur cette page »: each section after the phone card, by its heading. */
    get toc(): TocEntry[] {
        return [
            { id: "guide-repair-diag", label: this.t("guide.repair.diag.title") },
            { id: "guide-repair-safety", label: this.t("guide.repair.safety.title") },
            { id: "guide-repair-fixes", label: this.t("guide.repair.fix.title") },
            { id: "guide-repair-links", label: this.t("guide.repair.links.title") },
            { id: "guide-repair-rights", label: this.t("guide.repair.rights.title") },
        ];
    }

    goTo(id: string): void {
        scrollToHeading(id);
    }

    toggleLarge(): void {
        this.state.large = !this.state.large;
    }
}
