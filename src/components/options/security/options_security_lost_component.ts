import { onWillUnmount, useState, xml } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { SecurityPlugin } from "../../../plugins/securityPlugin";
import type { SettingsScreen } from "../../../plugins/securityPlugin";
import { openInBrowser } from "../../../services/openInBrowser";
import { GuideIconComponent } from "../guides/guide_icons";
import { linkFailure } from "../guides/guide_links";
import type { LinkFailure } from "../guides/guide_links";
import { scrollToHeading } from "../guides/guide_toc";
import type { TocEntry } from "../guides/guide_toc";
import { SECURITY_ROUTE, SECURITY_SERVERS_ROUTE } from "./options_security_component";

/** Google's Find Hub on the web, where a lost Android phone is rung, locked or erased. */
export const FIND_HUB_URL = "https://www.google.com/android/find/";

/**
 * A button under a step, labelled security.lost.action.<id>. Exactly one
 * target: `url` navigates in the app, `screen` opens an Android settings
 * screen (native platform only), `link` opens an address in the system
 * browser.
 */
export interface LostAction {
    id: string;
    url?: string;
    screen?: SettingsScreen;
    link?: string;
}

/**
 * One step of a phase, a panel of its own. Its texts are
 * security.lost.<id>.title, then one security.lost.<id>.<point> per point,
 * in order; `warn` adds the line security.lost.<id>.warn under
 * « Attention : ».
 */
export interface LostStep {
    id: string;
    points: readonly string[];
    warn?: boolean;
    actions?: readonly LostAction[];
}

/** A phase of the guide: security.lost.<id>.title, security.lost.<id>.intro, then its steps. */
export interface LostPhase {
    id: string;
    steps: readonly LostStep[];
}

/** The phases, in reading order: before a loss, when it happens, after. */
export const LOST_PHASES: readonly LostPhase[] = [
    {
        id: "before",
        steps: [
            { id: "lock", points: ["code", "biometry"], actions: [{ id: "screen_lock", screen: "screen_lock" }] },
            { id: "find_hub", points: ["on", "check", "other"], actions: [{ id: "find_hub", link: FIND_HUB_URL }] },
            { id: "imei", points: ["what", "where", "dial", "note"], actions: [{ id: "about_phone", screen: "device_info" }] },
            { id: "pairing", points: ["list", "app", "sync"], actions: [{ id: "paired_devices", url: SECURITY_SERVERS_ROUTE }] },
        ],
    },
    {
        id: "when",
        steps: [
            {
                id: "locate",
                points: ["open", "sound", "secure", "erase", "online"],
                warn: true,
                actions: [{ id: "find_hub", link: FIND_HUB_URL }],
            },
            { id: "revoke", points: ["where", "confirm", "effect", "each", "admin", "local"] },
            { id: "password", points: ["odoo", "sessions", "key", "totp", "others"] },
            { id: "ntfy", points: ["stop", "token"] },
            { id: "report", points: ["operator", "police", "admin"] },
        ],
    },
    {
        id: "after",
        steps: [
            { id: "found", points: ["pair", "blocked", "erased"] },
            { id: "new_phone", points: ["review", "activity", "again"] },
        ],
    },
];

/** The id of a phase's heading: the target of « Sur cette page ». */
export function phaseHeading(id: string): string {
    return `security-lost-${id}`;
}

/** The id of a step's heading, which labels its panel. */
export function stepHeading(id: string): string {
    return `security-lost-step-${id}`;
}

/** What failed under a button: a settings screen Android did not open, or a link no browser took. */
type ActionFailure = "settings" | LinkFailure;

/**
 * Options › Sécurité › Téléphone perdu ou volé, read offline: what to
 * prepare before a loss (screen lock, Find Hub, the IMEI, which paired
 * device this phone is), what to do when the phone is gone (locate, lock
 * or erase it, revoke it in Odoo, change passwords, ntfy, the operator),
 * then after. All text comes from the dictionaries; nothing is read or
 * fetched.
 *
 * A step's buttons: a route navigates; a settings screen, shown on a
 * native platform only, calls SecurityPlugin.openSettings; a link goes
 * through openInBrowser (the system browser, never the WebView). A
 * rejection leaves a line under its button until the next click, also said
 * by the page's live region. « Agrandir le texte » turns the larger size
 * on and becomes « Diminuer le texte »; « Sur cette page » brings a phase
 * to the top of the column and focuses its heading.
 */
export class OptionsSecurityLostComponent extends EnhancedComponent {
    static template = xml`
    <div id="options-security-lost-component" class="guide">
      <HeadingComponent title="t('security.lost.title')" breadcrumbs="breadcrumbs"/>
      <div class="guide__body" t-att-class="{ 'guide__body--large': state.large }">
        <div class="guide__header">
          <p class="guide__lead" t-esc="t('security.lost.intro')"/>
          <button type="button" class="guide__action guide__size" t-att-class="{ 'guide__size--on': state.large }"
                  t-on-click="() => this.toggleLarge()" t-esc="t(state.large ? 'guide.smaller' : 'guide.larger')"/>
          <nav class="guide__toc" aria-labelledby="security-lost-toc">
            <p id="security-lost-toc" class="guide__toc-title" t-esc="t('guide.toc')"/>
            <ul class="guide__toc-list">
              <li t-foreach="toc" t-as="entry" t-key="entry.id">
                <button type="button" class="guide__toc-link" t-att-data-toc="entry.id"
                        t-on-click="() => this.goTo(entry.id)" t-esc="entry.label"/>
              </li>
            </ul>
          </nav>
        </div>

        <section t-foreach="phases" t-as="phase" t-key="phase.id" class="guide__section"
                 t-att-data-phase="phase.id" t-att-aria-labelledby="phaseHeading(phase.id)">
          <h2 t-att-id="phaseHeading(phase.id)" t-esc="t('security.lost.' + phase.id + '.title')"/>
          <p t-esc="t('security.lost.' + phase.id + '.intro')"/>
          <div t-foreach="phase.steps" t-as="step" t-key="step.id" class="guide__panel security__lost-step"
               role="group" t-att-data-step="step.id" t-att-aria-labelledby="stepHeading(step.id)">
            <h3 t-att-id="stepHeading(step.id)" t-esc="t('security.lost.' + step.id + '.title')"/>
            <ul class="guide__points">
              <li t-foreach="step.points" t-as="point" t-key="point" t-esc="t('security.lost.' + step.id + '.' + point)"/>
            </ul>
            <p t-if="step.warn" class="guide__warning" role="note">
              <strong><span class="guide__warning-icon" aria-hidden="true">⚠ </span><t t-esc="t('guide.warning')"/></strong>
              <t t-esc="' ' + t('security.lost.' + step.id + '.warn')"/>
            </p>
            <t t-foreach="actionsOf(step)" t-as="action" t-key="action.id">
              <button t-if="action.link" type="button" class="guide__action guide__link security__lost-action"
                      t-att-data-action="action.id"
                      t-att-aria-label="t('guide.opens_browser', {label: t('security.lost.action.' + action.id)})"
                      t-on-click="() => this.run(step, action)">
                <span class="guide__link-label" t-esc="t('security.lost.action.' + action.id)"/>
                <span class="guide__link-icon"><GuideIconComponent name="'external'"/></span>
              </button>
              <button t-else="" type="button" class="guide__action security__lost-action" t-att-data-action="action.id"
                      t-on-click="() => this.run(step, action)">
                <t t-esc="t('security.lost.action.' + action.id)"/> <span aria-hidden="true">›</span>
              </button>
              <p t-if="state.failedAt === failureKey(step, action)" class="guide__error" t-esc="failureText"/>
            </t>
          </div>
        </section>
        <p class="sr-only" role="status" t-esc="state.failedAt ? failureText : ''"/>
      </div>
    </div>
  `;

    static components = { HeadingComponent, GuideIconComponent };

    private unmounted = false;
    private native = false;

    setup(): void {
        this.native = Capacitor.isNativePlatform();
        this.state = useState({
            large: false,
            // "<step>:<action>" of the button whose last click failed
            failedAt: null as string | null,
            failure: null as ActionFailure | null,
        });
        onWillUnmount(() => {
            this.unmounted = true;
        });
    }

    get breadcrumbs(): Array<{ label: string; url: string }> {
        return [
            { label: this.t("options.title"), url: "/options" },
            { label: this.t("security.title"), url: SECURITY_ROUTE },
        ];
    }

    get phases(): readonly LostPhase[] {
        return LOST_PHASES;
    }

    phaseHeading(id: string): string {
        return phaseHeading(id);
    }

    stepHeading(id: string): string {
        return stepHeading(id);
    }

    /** The step's buttons that apply here: a settings screen on a native platform only. */
    actionsOf(step: LostStep): readonly LostAction[] {
        return (step.actions ?? []).filter((a) => !a.screen || this.native);
    }

    failureKey(step: LostStep, action: LostAction): string {
        return `${step.id}:${action.id}`;
    }

    get failureText(): string {
        switch (this.state.failure) {
            case "settings":
                return this.t("security.lost.action.settings_failed");
            case "no_app":
                return this.t("card.link.no_app");
            case "failed":
                return this.t("card.link.failed");
            default:
                return "";
        }
    }

    /** Runs the button: navigates, opens the settings screen, or opens the link in the system browser. */
    async run(step: LostStep, action: LostAction): Promise<void> {
        this.state.failedAt = null;
        this.state.failure = null;
        if (action.url) {
            this.navigate(action.url);
            return;
        }
        let failure: ActionFailure | null = null;
        try {
            if (action.screen) await SecurityPlugin.openSettings({ screen: action.screen });
            else if (action.link) await openInBrowser(action.link);
        } catch (e) {
            failure = action.screen ? "settings" : linkFailure(e);
            if (failure !== "no_app") console.warn("[security lost] action not run:", action.id, e);
        }
        if (failure === null || this.unmounted) return;
        this.state.failure = failure;
        this.state.failedAt = this.failureKey(step, action);
    }

    /** « Sur cette page »: the three phases, by their heading. */
    get toc(): TocEntry[] {
        return LOST_PHASES.map((phase) => ({
            id: phaseHeading(phase.id),
            label: this.t(`security.lost.${phase.id}.title`),
        }));
    }

    goTo(id: string): void {
        scrollToHeading(id);
    }

    toggleLarge(): void {
        this.state.large = !this.state.large;
    }
}
