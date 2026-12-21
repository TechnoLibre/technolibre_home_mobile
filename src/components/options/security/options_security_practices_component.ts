import { onWillUnmount, useState, xml } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { HardwarePlugin } from "../../../plugins/hardwarePlugin";
import { scrollToHeading } from "../guides/guide_toc";
import type { TocEntry } from "../guides/guide_toc";
import { SECURITY_LOST_ROUTE, SECURITY_ROUTE } from "./options_security_component";

/**
 * A button under a topic: `url` navigates in the app (a hash names the
 * Options row to scroll to); `devSettings` opens Android's developer
 * options, on a native platform only. Its label is
 * security.practices.action.<id>.
 */
export interface PracticeAction {
    id: string;
    url?: string;
    devSettings?: boolean;
}

/**
 * One topic of the guide, a section of its own. Its texts are
 * security.practices.<id>.title, then one security.practices.<id>.<point>
 * per point, in order; `warn` adds the line security.practices.<id>.warn
 * under « Attention : ».
 */
export interface PracticeTopic {
    id: string;
    points: readonly string[];
    warn?: boolean;
    actions?: readonly PracticeAction[];
}

/** The topics, in reading order. */
export const PRACTICE_TOPICS: readonly PracticeTopic[] = [
    { id: "account", points: ["password", "totp", "pairing_code", "mail"] },
    { id: "pairing", points: ["key", "qr", "review", "revoke"], actions: [{ id: "servers", url: "/options/erplibre" }] },
    { id: "https", points: ["why", "default", "address"], actions: [{ id: "sync", url: "/options#sync" }] },
    {
        id: "ntfy",
        points: ["topic", "tokens", "link", "revoked"],
        actions: [{ id: "notifications", url: "/options#chat-notifications" }],
    },
    { id: "app_lock", points: ["database", "biometry", "start_only"], actions: [{ id: "biometry", url: "/options#biometry" }] },
    { id: "phone", points: ["lock", "sleep", "updates", "apps"] },
    { id: "backups", points: ["local", "sync", "server"], warn: true },
    { id: "wifi", points: ["open", "http", "prefer", "twin", "forget"] },
    { id: "phishing", points: ["never", "code", "links", "qr"] },
    { id: "sharing", points: ["copy", "choose", "place", "clipboard"] },
    {
        id: "developer",
        points: ["android", "authorizations", "app"],
        actions: [{ id: "dev_settings", devSettings: true }, { id: "app_developer", url: "/options#developer" }],
    },
    {
        id: "lost",
        points: ["revoke", "password", "find", "ntfy", "block"],
        actions: [{ id: "lost_guide", url: SECURITY_LOST_ROUTE }],
    },
];

/** The id of a topic's heading: the target of « Sur cette page ». */
export function topicHeading(id: string): string {
    return `security-practices-${id}`;
}

/**
 * Options › Sécurité › Bonnes pratiques, read offline: one section per
 * topic of PRACTICE_TOPICS, each a list of points, an optional warning and
 * the buttons that open the matching screen. All text comes from the
 * dictionaries; nothing is read or fetched.
 *
 * A route button navigates; the developer options button shows on a
 * native platform only and calls openDeveloperSettings, whose rejection
 * leaves a line under it until the next click, also said by the page's
 * live region. « Agrandir le texte » turns the larger size on and becomes
 * « Diminuer le texte »; « Sur cette page » brings a section to the top of
 * the column and focuses its heading.
 */
export class OptionsSecurityPracticesComponent extends EnhancedComponent {
    static template = xml`
    <div id="options-security-practices-component" class="guide">
      <HeadingComponent title="t('security.practices.title')" breadcrumbs="breadcrumbs"/>
      <div class="guide__body" t-att-class="{ 'guide__body--large': state.large }">
        <div class="guide__header">
          <p class="guide__lead" t-esc="t('security.practices.intro')"/>
          <button type="button" class="guide__action guide__size" t-att-class="{ 'guide__size--on': state.large }"
                  t-on-click="() => this.toggleLarge()" t-esc="t(state.large ? 'guide.smaller' : 'guide.larger')"/>
          <nav class="guide__toc" aria-labelledby="security-practices-toc">
            <p id="security-practices-toc" class="guide__toc-title" t-esc="t('guide.toc')"/>
            <ul class="guide__toc-list">
              <li t-foreach="toc" t-as="entry" t-key="entry.id">
                <button type="button" class="guide__toc-link" t-att-data-toc="entry.id"
                        t-on-click="() => this.goTo(entry.id)" t-esc="entry.label"/>
              </li>
            </ul>
          </nav>
        </div>

        <section t-foreach="topics" t-as="topic" t-key="topic.id" class="guide__section"
                 t-att-data-topic="topic.id" t-att-aria-labelledby="topicHeading(topic.id)">
          <h2 t-att-id="topicHeading(topic.id)" t-esc="t('security.practices.' + topic.id + '.title')"/>
          <ul class="guide__points">
            <li t-foreach="topic.points" t-as="point" t-key="point" t-esc="t('security.practices.' + topic.id + '.' + point)"/>
          </ul>
          <p t-if="topic.warn" class="guide__warning" role="note">
            <strong><span class="guide__warning-icon" aria-hidden="true">⚠ </span><t t-esc="t('guide.warning')"/></strong>
            <t t-esc="' ' + t('security.practices.' + topic.id + '.warn')"/>
          </p>
          <t t-foreach="actionsOf(topic)" t-as="action" t-key="action.id">
            <button type="button" class="guide__action security__practice-action" t-att-data-action="action.id"
                    t-on-click="() => this.run(action)">
              <t t-esc="t('security.practices.action.' + action.id)"/> <span aria-hidden="true">›</span>
            </button>
            <p t-if="action.devSettings and state.devSettingsFailed" class="guide__error"
               t-esc="t('security.practices.action.dev_settings_failed')"/>
          </t>
        </section>
        <p class="sr-only" role="status" t-esc="state.devSettingsFailed ? t('security.practices.action.dev_settings_failed') : ''"/>
      </div>
    </div>
  `;

    static components = { HeadingComponent };

    private unmounted = false;
    private native = false;

    setup(): void {
        this.native = Capacitor.isNativePlatform();
        this.state = useState({ large: false, devSettingsFailed: false });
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

    get topics(): readonly PracticeTopic[] {
        return PRACTICE_TOPICS;
    }

    topicHeading(id: string): string {
        return topicHeading(id);
    }

    /** The topic's buttons that apply here: the developer options one on a native platform only. */
    actionsOf(topic: PracticeTopic): readonly PracticeAction[] {
        return (topic.actions ?? []).filter((a) => !a.devSettings || this.native);
    }

    /** Navigates to the action's page, or opens the developer options. */
    run(action: PracticeAction): void {
        if (action.devSettings) {
            void this.openDevSettings();
            return;
        }
        if (action.url) this.navigate(action.url);
    }

    /** Opens Android's developer options; a rejection leaves a line under the button until the next click. */
    async openDevSettings(): Promise<void> {
        this.state.devSettingsFailed = false;
        try {
            await HardwarePlugin.openDeveloperSettings();
        } catch (e) {
            if (this.unmounted) return;
            console.warn("[security practices] developer options not opened:", e);
            this.state.devSettingsFailed = true;
        }
    }

    /** « Sur cette page »: every topic, by its heading. */
    get toc(): TocEntry[] {
        return PRACTICE_TOPICS.map((topic) => ({
            id: topicHeading(topic.id),
            label: this.t(`security.practices.${topic.id}.title`),
        }));
    }

    goTo(id: string): void {
        scrollToHeading(id);
    }

    toggleLarge(): void {
        this.state.large = !this.state.large;
    }
}
