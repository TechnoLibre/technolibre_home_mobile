import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";
import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";

import { EnhancedComponent } from "../../../../js/enhancedComponent";
import { HeadingComponent } from "../../../heading/heading_component";
import { HardwarePlugin } from "../../../../plugins/hardwarePlugin";
import type { BootState, ChipInfo } from "../../../../plugins/hardwarePlugin";
import { openInBrowser } from "../../../../services/openInBrowser";
import { copyText } from "../../reader/readerText";
import { phoneName } from "../hardware_info_view";
import { hasCustomKeySlot, lk2ndChip, patchOverAYear, readBootFlags, readBootLock } from "./boot_state";
import type { BootLock } from "./boot_state";
import { GuideIconComponent } from "./guide_icons";
import type { GuideIconName } from "./guide_icons";
import { FREE_OS_LISTS, LINEAGE_DEVICES, NURA_DEVICES, lineageDeviceUrl, linkFailure, nuraSearchUrl } from "./guide_links";
import type { LinkFailure } from "./guide_links";
import { RESOURCES_ROUTE } from "./options_repair_guide_component";
import { scrollToHeading } from "./guide_toc";
import type { TocEntry } from "./guide_toc";

/** The free systems, in reading order; their texts are guide.free_os.systems.<id>.name / .text. */
export const FREE_SYSTEMS = ["lineage", "e_os", "nura", "ubuntu_touch", "replicant"] as const;

/** The points of « Avant de commencer », in reading order; their texts are guide.free_os.before.<id>. */
export const BEFORE_POINTS = [
    "wipe", "brick", "integrity", "warranty", "drm", "warning_screen",
    "battery", "cable", "checksum", "base_version", "carrier", "relock",
] as const;

/**
 * One general step; its text is guide.free_os.steps.<id>. `command` is
 * shown as code with a « Copier » button and is never translated;
 * `devSettings` adds the button that opens the developer options.
 */
export interface FreeOsStep {
    id: string;
    command?: string;
    devSettings?: boolean;
}

/** The general steps, in order. */
export const FREE_OS_STEPS: readonly FreeOsStep[] = [
    { id: "project" },
    { id: "backup" },
    { id: "build_number" },
    { id: "oem", devSettings: true },
    { id: "tools" },
    { id: "reboot", command: "adb reboot bootloader" },
    { id: "ability", command: "fastboot flashing get_unlock_ability" },
    { id: "unlock", command: "fastboot flashing unlock" },
    { id: "confirm" },
    { id: "install" },
    { id: "restore", command: "fastboot flashing lock" },
];

/** One link button of the page: its id (failure line), label and address. */
interface GuideLink {
    id: string;
    label: string;
    url: string;
}

/** The dictionary key of the note under the card, by lock state. */
const LOCK_NOTE: Record<BootLock, string> = {
    locked_maker: "guide.free_os.boot.note.locked",
    locked: "guide.free_os.boot.note.locked",
    locked_user: "guide.free_os.boot.note.locked_user",
    unlocked: "guide.free_os.boot.note.unlocked",
    unknown: "guide.free_os.boot.note.unknown",
    unreadable: "guide.free_os.boot.note.check",
};

/** The icon beside the lock state, by state; the state's text says it in words. */
const LOCK_ICON: Record<BootLock, GuideIconName> = {
    locked_maker: "locked",
    locked: "locked",
    locked_user: "locked",
    unlocked: "unlocked",
    unknown: "unknown",
    unreadable: "unknown",
};

/** One line of the phone card; `wide` spans the card's two columns. */
type Fact = { key: string; label: string; value: string; hint?: string; wide?: boolean };

/**
 * Options › Ressources › Matériel › Installer un système libre, read
 * offline: the phone's card with the bootloader's state, what can be
 * changed in the boot chain, the free systems, the warnings, the general
 * steps with their commands, and links for the phone's code name. All
 * text comes from the dictionaries; nothing is fetched.
 *
 * On a native platform the page reads getChip and getBootState at mount,
 * each on its own, and reads getBootState again at each App resume, so
 * « Déverrouillage OEM » and the developer options toggled in the
 * settings show on return; a re-read keeps the shown values until it
 * answers, and a failed re-read keeps them. A failed boot read shows the
 * state as unreadable; the card is left out when both first reads fail,
 * and off Android, where nothing is read and the developer options button
 * is hidden. The LineageOS and Nura buttons open the code name's page,
 * which it enters through encodeURIComponent, or their device lists
 * without a code name; the other list links are always there. Every link
 * goes through openInBrowser (the system browser, never the WebView), and
 * a rejection leaves a line under its button until the next click on a
 * link, also said by the page's live region. « Copier » puts the command
 * on the clipboard and says so in the status line. « Sur cette page »
 * brings a section to the top of the column and focuses its heading.
 */
export class OptionsFreeOsGuideComponent extends EnhancedComponent {
    static template = xml`
    <div id="options-free-os-guide-component" class="guide">
      <HeadingComponent title="t('guide.free_os.title')" breadcrumbs="breadcrumbs"/>
      <div class="guide__body" t-att-class="{ 'guide__body--large': state.large }">
        <div class="guide__header">
          <p class="guide__lead" t-esc="t('guide.free_os.intro')"/>
          <button type="button" class="guide__action guide__size" t-att-class="{ 'guide__size--on': state.large }"
                  t-on-click="() => this.toggleLarge()" t-esc="t(state.large ? 'guide.smaller' : 'guide.larger')"/>
          <nav class="guide__toc" aria-labelledby="guide-free-os-toc">
            <p id="guide-free-os-toc" class="guide__toc-title" t-esc="t('guide.toc')"/>
            <ul class="guide__toc-list">
              <li t-foreach="toc" t-as="entry" t-key="entry.id">
                <button type="button" class="guide__toc-link" t-att-data-toc="entry.id"
                        t-on-click="() => this.goTo(entry.id)" t-esc="entry.label"/>
              </li>
            </ul>
          </nav>
        </div>

        <section t-if="showPhone" class="guide__card" aria-labelledby="guide-free-os-phone">
          <div class="guide__card-head">
            <span class="guide__tile"><GuideIconComponent name="'phone'"/></span>
            <h2 id="guide-free-os-phone" t-esc="t('guide.free_os.phone.title')"/>
          </div>
          <p t-if="reading" class="guide__muted">…</p>
          <t t-else="">
            <dl class="guide__facts guide__facts--grid">
              <t t-foreach="phoneFacts" t-as="fact" t-key="fact.key">
                <div class="guide__fact" t-att-class="{ 'guide__fact--wide': fact.wide }" t-att-data-fact="fact.key">
                  <dt t-esc="fact.label"/>
                  <dd t-if="fact.key === 'lock'">
                    <span class="guide__badge guide__lock" t-att-data-lock="lockState"><GuideIconComponent name="lockIcon"/><span t-esc="fact.value"/></span>
                    <span t-if="fact.hint" class="guide__muted" t-esc="' (' + fact.hint + ')'"/>
                  </dd>
                  <dd t-else="">
                    <t t-esc="fact.value"/>
                    <span t-if="fact.hint" class="guide__muted" t-esc="' (' + fact.hint + ')'"/>
                  </dd>
                </div>
              </t>
            </dl>
            <p t-foreach="phoneNotes" t-as="note" t-key="note" class="guide__note" t-esc="t(note)"/>
          </t>
        </section>

        <section class="guide__section" aria-labelledby="guide-free-os-possible">
          <h2 id="guide-free-os-possible" t-esc="t('guide.free_os.possible.title')"/>
          <p t-esc="t('guide.free_os.possible.chain')"/>
          <p t-esc="t('guide.free_os.possible.unlock')"/>
          <ul class="guide__points">
            <li t-esc="t('guide.free_os.possible.lk2nd')"/>
            <li t-esc="t('guide.free_os.possible.uboot')"/>
          </ul>
          <p t-esc="t('guide.free_os.possible.check')"/>
          <p t-if="lk2nd" class="guide__note" t-esc="t('guide.free_os.possible.lk2nd_hint', {chip: lk2nd})"/>
        </section>

        <section class="guide__section" aria-labelledby="guide-free-os-systems">
          <h2 id="guide-free-os-systems" t-esc="t('guide.free_os.systems.title')"/>
          <ul class="guide__systems">
            <li t-foreach="systems" t-as="system" t-key="system" class="guide__panel">
              <strong t-esc="t('guide.free_os.systems.' + system + '.name')"/>
              <p t-esc="t('guide.free_os.systems.' + system + '.text')"/>
            </li>
          </ul>
          <p t-esc="t('guide.free_os.systems.firmware')"/>
        </section>

        <section class="guide__section" aria-labelledby="guide-free-os-before">
          <h2 id="guide-free-os-before" t-esc="t('guide.free_os.before.title')"/>
          <div class="guide__warning guide__callout" role="note">
            <p class="guide__warning-title">
              <strong><span class="guide__warning-icon" aria-hidden="true">⚠ </span><t t-esc="t('guide.warning')"/></strong>
            </p>
            <ul class="guide__points">
              <li t-foreach="beforePoints" t-as="point" t-key="point" t-esc="t('guide.free_os.before.' + point)"/>
            </ul>
          </div>
          <p t-if="customKey" class="guide__note" t-esc="t('guide.free_os.before.custom_key')"/>
        </section>

        <section class="guide__section" aria-labelledby="guide-free-os-steps">
          <h2 id="guide-free-os-steps" t-esc="t('guide.free_os.steps.title')"/>
          <p t-esc="t('guide.free_os.steps.intro')"/>
          <ol class="guide__steps">
            <li t-foreach="steps" t-as="step" t-key="step.id" class="guide__step" t-att-data-step="step.id">
              <p t-esc="t('guide.free_os.steps.' + step.id)"/>
              <div t-if="step.command" class="guide__command">
                <code class="guide__code" t-esc="step.command"/>
                <button type="button" class="guide__action guide__copy"
                        t-att-aria-label="t('guide.free_os.steps.copy_aria', {command: step.command})"
                        t-on-click="() => this.copy(step.command)" t-esc="t('guide.free_os.steps.copy')"/>
              </div>
              <t t-if="step.devSettings and native">
                <p t-if="devOptionsOff" class="guide__muted" t-esc="t('guide.free_os.steps.dev_settings_off')"/>
                <button type="button" class="guide__action guide__dev-settings"
                        t-on-click="() => this.openDevSettings()" t-esc="t('guide.free_os.steps.dev_settings')"/>
                <p t-if="state.devSettingsFailed" class="guide__error" t-esc="t('guide.free_os.steps.dev_settings_failed')"/>
              </t>
            </li>
          </ol>
          <p class="guide__status" role="status" t-esc="state.status"/>
        </section>

        <section class="guide__section" aria-labelledby="guide-free-os-links">
          <h2 id="guide-free-os-links" t-esc="t('guide.free_os.links.title')"/>
          <p t-esc="t('guide.free_os.links.intro')"/>
          <p t-if="!codeName" t-esc="t('guide.free_os.links.no_codename')"/>
          <t t-foreach="links" t-as="link" t-key="link.id">
            <button type="button" class="guide__action guide__link" t-att-data-link="link.id"
                    t-att-aria-label="t('guide.opens_browser', {label: link.label})"
                    t-on-click="() => this.openLink(link)">
              <span class="guide__link-label" t-esc="link.label"/>
              <span class="guide__link-icon"><GuideIconComponent name="'external'"/></span>
            </button>
            <p t-if="link.id === 'lineage'" class="guide__muted" t-esc="t('guide.free_os.links.lineage_note')"/>
            <p t-if="state.linkFailure and state.linkFailure.id === link.id" class="guide__error" t-esc="linkFailureText"/>
          </t>
        </section>
        <p class="sr-only" role="status" t-esc="failureLive"/>
      </div>
    </div>
  `;

    static components = { HeadingComponent, GuideIconComponent };

    private unmounted = false;
    private removeResume: (() => void) | null = null;

    setup(): void {
        const native = Capacitor.isNativePlatform();
        this.state = useState({
            // undefined while read, null when the read failed or the platform has no plugin
            chip: (native ? undefined : null) as ChipInfo | null | undefined,
            boot: (native ? undefined : null) as BootState | null | undefined,
            large: false,
            status: "",
            linkFailure: null as { id: string; failure: LinkFailure } | null,
            devSettingsFailed: false,
        });
        onMounted(() => {
            if (!native) return;
            this.load();
            App.addListener("resume", () => this.rereadBoot()).then(
                (handle) => {
                    if (this.unmounted) void handle.remove();
                    else this.removeResume = () => void handle.remove();
                },
                (e) => console.warn("[free-os guide] resume not watched:", e),
            );
        });
        onWillUnmount(() => {
            this.unmounted = true;
            this.removeResume?.();
            this.removeResume = null;
        });
    }

    get breadcrumbs(): Array<{ label: string; url: string }> {
        return [
            { label: this.t("options.title"), url: "/options" },
            { label: this.t("heading.resources"), url: RESOURCES_ROUTE },
        ];
    }

    get native(): boolean {
        return Capacitor.isNativePlatform();
    }

    private load(): void {
        void this.read("chip", () => HardwarePlugin.getChip()).then((c) => {
            if (!this.unmounted) this.state.chip = c;
        });
        void this.read("boot state", () => HardwarePlugin.getBootState()).then((b) => {
            if (!this.unmounted) this.state.boot = b;
        });
    }

    /** Reads the boot state again; a failure keeps what is shown. */
    private rereadBoot(): void {
        void this.read("boot state", () => HardwarePlugin.getBootState()).then((b) => {
            if (!this.unmounted && b) this.state.boot = b;
        });
    }

    /** `read()`'s value, or null when it rejects. */
    private async read<T>(kind: string, read: () => Promise<T>): Promise<T | null> {
        try {
            return await read();
        } catch (e) {
            console.warn(`[free-os guide] ${kind} unavailable:`, e);
            return null;
        }
    }

    get systems(): readonly string[] {
        return FREE_SYSTEMS;
    }

    get beforePoints(): readonly string[] {
        return BEFORE_POINTS;
    }

    get steps(): readonly FreeOsStep[] {
        return FREE_OS_STEPS;
    }

    /** True while a read is pending, or when one of them gave something. */
    get showPhone(): boolean {
        return this.state.chip !== null || this.state.boot !== null;
    }

    /** True until both first reads have answered. */
    get reading(): boolean {
        return this.state.chip === undefined || this.state.boot === undefined;
    }

    private get chip(): ChipInfo | null {
        return this.state.chip ?? null;
    }

    private get boot(): BootState | null {
        return this.state.boot ?? null;
    }

    /** The phone's code name, trimmed; null without one. */
    get codeName(): string | null {
        return this.chip?.device?.trim() || null;
    }

    /** « Oui » / « Non » for a flag, or the unknown text for null. */
    private yesNo(v: boolean | null): string {
        if (v === null) return this.t("guide.free_os.flag_unknown");
        return this.t(v ? "resources.hw.yes" : "resources.hw.no");
    }

    /** The card's lines: the chip's when it answered, then the boot state's (unreadable when its read failed). */
    get phoneFacts(): Fact[] {
        const c = this.chip;
        const out: Fact[] = [];
        if (c) {
            const phone = phoneName(c.manufacturer, c.model);
            if (phone) out.push({ key: "model", label: this.t("guide.free_os.phone.model"), value: phone });
            if (c.device) out.push({ key: "codename", label: this.t("guide.free_os.phone.codename"), value: c.device });
            if (c.release) {
                out.push({
                    key: "android",
                    label: this.t("guide.free_os.phone.android"),
                    value: this.t("resources.hw.chip.android_value", { release: c.release, sdk: c.sdk }),
                });
            }
            if (c.securityPatch) {
                out.push({
                    key: "patch",
                    label: this.t("guide.free_os.phone.patch"),
                    value: c.securityPatch,
                    hint: this.patchOld ? this.t("guide.free_os.phone.patch_old") : undefined,
                });
            }
            if (c.bootloader) {
                out.push({ key: "bootloader", label: this.t("guide.free_os.phone.bootloader"), value: c.bootloader, wide: true });
            }
        }
        if (this.state.boot === undefined) return out;
        const b = this.boot;
        const lock = readBootLock(b ? b.props : ({} as BootState["props"]));
        out.push({
            key: "lock",
            label: this.t("guide.free_os.boot.title"),
            value: this.t(`guide.free_os.boot.${lock.lock}`, { value: lock.unknownValue ?? "" }),
            hint: lock.from ? this.t("guide.free_os.boot.from", { prop: lock.from }) : undefined,
            wide: true,
        });
        if (!b) return out;
        const f = readBootFlags(b.props);
        out.push({ key: "unlock-supported", label: this.t("guide.free_os.unlock.supported"), value: this.yesNo(f.unlockSupported) });
        out.push({
            key: "unlock-allowed",
            label: this.t("guide.free_os.unlock.allowed"),
            value: f.unlockAllowed === null
                ? this.t("guide.free_os.flag_unknown")
                : this.t(f.unlockAllowed ? "guide.free_os.unlock.allowed_yes" : "guide.free_os.unlock.allowed_no"),
        });
        out.push({
            key: "ab",
            label: this.t("guide.free_os.ab"),
            value: f.slot ? this.t("guide.free_os.ab_value", { slot: f.slot }) : this.t("guide.free_os.flag_unknown"),
        });
        out.push({ key: "treble", label: this.t("guide.free_os.treble"), value: this.yesNo(f.treble) });
        out.push({ key: "dynamic", label: this.t("guide.free_os.dynamic"), value: this.yesNo(f.dynamicPartitions) });
        out.push({
            key: "dev-options",
            label: this.t("guide.free_os.dev_options"),
            value: b.developerOptions === null
                ? this.t("guide.free_os.flag_unknown")
                : this.t(b.developerOptions ? "guide.free_os.dev_on" : "guide.free_os.dev_off"),
        });
        return out;
    }

    /** The lock state the card shows, null before the boot read answers. */
    get lockState(): BootLock | null {
        if (this.state.boot === undefined) return null;
        const b = this.boot;
        return readBootLock(b ? b.props : ({} as BootState["props"])).lock;
    }

    /** The icon of the lock state's badge. */
    get lockIcon(): GuideIconName {
        return LOCK_ICON[this.lockState ?? "unreadable"];
    }

    /** The notes under the card's lines, as dictionary keys: the boot state's, then the unlock and patch ones. */
    get phoneNotes(): string[] {
        const notes: string[] = [];
        if (this.state.boot !== undefined) {
            const b = this.boot;
            notes.push(LOCK_NOTE[readBootLock(b ? b.props : ({} as BootState["props"])).lock]);
            if (b && readBootFlags(b.props).unlockSupported === false) notes.push("guide.free_os.unlock.not_supported_note");
        }
        if (this.patchOld) notes.push("guide.free_os.phone.patch_old_note");
        return notes;
    }

    /** True when the chip read gave a security patch older than a year. */
    get patchOld(): boolean {
        return patchOverAYear(this.chip?.securityPatch ?? null, new Date());
    }

    /** The lk2nd chip the phone names, null when none. */
    get lk2nd(): string | null {
        return lk2ndChip(this.chip);
    }

    /** True on a phone where AVB documents avb_custom_key. */
    get customKey(): boolean {
        const c = this.chip;
        return !!c && hasCustomKeySlot(c.manufacturer, c.model);
    }

    /** True when the boot read says the developer options are off. */
    get devOptionsOff(): boolean {
        return this.boot?.developerOptions === false;
    }

    /** The link buttons: LineageOS and Nura for the code name, or their device lists without one, then the lists. */
    get links(): GuideLink[] {
        const device = this.codeName;
        const out: GuideLink[] = [];
        const lineage = lineageDeviceUrl(device);
        const nura = nuraSearchUrl(device);
        out.push(lineage
            ? { id: "lineage", label: this.t("guide.free_os.links.lineage", { device: device! }), url: lineage }
            : { id: "lineage_list", label: this.t("guide.free_os.links.lineage_list"), url: LINEAGE_DEVICES });
        out.push(nura
            ? { id: "nura", label: this.t("guide.free_os.links.nura", { device: device! }), url: nura }
            : { id: "nura_list", label: this.t("guide.free_os.links.nura_list"), url: NURA_DEVICES });
        for (const l of FREE_OS_LISTS) out.push({ id: l.id, label: this.t(`guide.free_os.links.${l.id}`), url: l.url });
        return out;
    }

    get linkFailureText(): string {
        return this.t(this.state.linkFailure?.failure === "no_app" ? "card.link.no_app" : "card.link.failed");
    }

    /**
     * The failure lines shown under their buttons, joined for the page's
     * live region: a region present from the start is announced when its
     * text changes, which a line inserted with its text is not reliably.
     */
    get failureLive(): string {
        const out: string[] = [];
        if (this.state.devSettingsFailed) out.push(this.t("guide.free_os.steps.dev_settings_failed"));
        if (this.state.linkFailure) out.push(this.linkFailureText);
        return out.join(" ");
    }

    /** Opens `link` in the system browser; a rejection stays under its button until the next click on a link. */
    async openLink(link: GuideLink): Promise<void> {
        this.state.linkFailure = null;
        try {
            await openInBrowser(link.url);
        } catch (e) {
            if (this.unmounted) return;
            const failure = linkFailure(e);
            if (failure === "failed") console.warn("[free-os guide] link not opened:", e);
            this.state.linkFailure = { id: link.id, failure };
        }
    }

    /** Opens Android's developer options; any rejection leaves a line under the button until the next click. */
    async openDevSettings(): Promise<void> {
        this.state.devSettingsFailed = false;
        try {
            await HardwarePlugin.openDeveloperSettings();
        } catch (e) {
            if (this.unmounted) return;
            console.warn("[free-os guide] developer options not opened:", e);
            this.state.devSettingsFailed = true;
        }
    }

    /** Copies `command` and says in the status line whether the clipboard took it. */
    async copy(command: string): Promise<void> {
        const result = await copyText(command);
        if (this.unmounted) return;
        this.state.status = result === "copied"
            ? this.t("guide.free_os.steps.copied", { command })
            : this.t("guide.free_os.steps.copy_failed");
    }

    /** « Sur cette page »: each section after the phone card, by its heading. */
    get toc(): TocEntry[] {
        return [
            { id: "guide-free-os-possible", label: this.t("guide.free_os.possible.title") },
            { id: "guide-free-os-systems", label: this.t("guide.free_os.systems.title") },
            { id: "guide-free-os-before", label: this.t("guide.free_os.before.title") },
            { id: "guide-free-os-steps", label: this.t("guide.free_os.steps.title") },
            { id: "guide-free-os-links", label: this.t("guide.free_os.links.title") },
        ];
    }

    goTo(id: string): void {
        scrollToHeading(id);
    }

    toggleLarge(): void {
        this.state.large = !this.state.large;
    }
}
