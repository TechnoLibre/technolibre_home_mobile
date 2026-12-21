// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

// The suite's Owl stub renders nothing: this file mounts the page on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<h1 class="heading-stub" t-esc="props.title"/>`;
    }
    return { HeadingComponent };
});
const opened = vi.hoisted(() => ({ fn: vi.fn(async (_url: string) => undefined) }));
vi.mock("../services/openInBrowser", () => ({ openInBrowser: (url: string) => opened.fn(url) }));
const copied = vi.hoisted(() => ({ fn: vi.fn(async (_text: string): Promise<"copied" | "failed"> => "copied") }));
vi.mock("../components/options/reader/readerText", () => ({ copyText: (text: string) => copied.fn(text) }));
/** The App listeners the page registered, by event name, and their handles. */
const app = vi.hoisted(() => ({
    listeners: new Map<string, () => void>(),
    removed: 0,
}));
vi.mock("@capacitor/app", () => ({
    App: {
        addListener: vi.fn(async (name: string, fn: () => void) => {
            app.listeners.set(name, fn);
            return { remove: vi.fn(async () => { app.removed++; app.listeners.delete(name); }) };
        }),
    },
}));

import { mount } from "@odoo/owl";
import { App } from "@capacitor/app";
import { Capacitor, __clearPluginMocks, __setPluginMock } from "@capacitor/core";
import {
    BEFORE_POINTS,
    FREE_OS_STEPS,
    FREE_SYSTEMS,
    OptionsFreeOsGuideComponent,
} from "../components/options/resources/guides/options_free_os_guide_component";
import {
    hasCustomKeySlot,
    lk2ndChip,
    patchOverAYear,
    readBootFlags,
    readBootLock,
} from "../components/options/resources/guides/boot_state";
import type { BootLock } from "../components/options/resources/guides/boot_state";
import {
    FREE_OS_LISTS, LINEAGE_DEVICES, NURA_DEVICES, lineageDeviceUrl, nuraSearchUrl,
} from "../components/options/resources/guides/guide_links";
import { FREE_OS_GUIDE_ROUTE } from "../components/options/resources/hardware_view";
import { GUIDE_ICONS } from "../components/options/resources/guides/guide_icons";
import { OPTIONS_ROWS } from "../components/options/optionsRegistry";
import { FEATURE_TREE, type FeatureNode } from "../data/featureCatalog";
import { BOOT_PROP_KEYS } from "../plugins/hardwarePlugin";
import type { BootPropKey, ChipInfo } from "../plugins/hardwarePlugin";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { t } from "../i18n";
import { declsOf, sheet } from "./themeSheets";
import { CHIP, bootState, makeHardwareMock } from "./fixtures/hardwareMock";
import type { HardwareMock } from "./fixtures/hardwareMock";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

/** Every boot property null, then `over`. */
function props(over: Partial<Record<BootPropKey, string | null>> = {}): Record<BootPropKey, string | null> {
    const all = Object.fromEntries(BOOT_PROP_KEYS.map((k) => [k, null])) as Record<BootPropKey, string | null>;
    return { ...all, ...over };
}

function chip(over: Partial<ChipInfo> = {}): ChipInfo {
    return { ...CHIP, ...over };
}

/** Today as Build.VERSION.SECURITY_PATCH writes it: never more than a year old. */
const today = () => new Date().toISOString().slice(0, 10);

let mock: HardwareMock;
let host: HTMLElement;
let owlApp: { destroy(): void } | null = null;
let urls: string[];

async function mountGuide(native = true): Promise<void> {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(native);
    const eventBus = new EventTarget();
    eventBus.addEventListener("routernav", (e) => urls.push((e as CustomEvent).detail.url));
    const c: any = await mount(OptionsFreeOsGuideComponent as any, host, { props: {}, env: { eventBus } } as any);
    owlApp = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

const buttons = () => [...host.querySelectorAll<HTMLButtonElement>("button")];
const byText = (label: string) => buttons().find((b) => b.textContent!.replace(/\s+/g, " ").trim().startsWith(label));
/** The phone card's lines, « label: value ». */
const facts = () => [...host.querySelectorAll(".guide__card .guide__fact")]
    .map((f) => `${f.querySelector("dt")!.textContent!.trim()}: ${f.querySelector("dd")!.textContent!.replace(/\s+/g, " ").trim()}`);
const fact = (key: string) => host.querySelector(`.guide__card [data-fact="${key}"] dd`)?.textContent!.replace(/\s+/g, " ").trim();
const cardNotes = () => [...host.querySelectorAll(".guide__card .guide__note")].map((n) => n.textContent);
const link = (id: string) => host.querySelector<HTMLButtonElement>(`[data-link="${id}"]`);
const linkIds = () => [...host.querySelectorAll("[data-link]")].map((b) => b.getAttribute("data-link"));
/** The lock state's badge: its data-lock and the d of its icon. */
const lockBadge = () => {
    const b = host.querySelector('.guide__card [data-fact="lock"] .guide__lock')!;
    return { lock: b.getAttribute("data-lock"), icon: b.querySelector('svg[aria-hidden="true"] path')!.getAttribute("d") };
};
const devButton = () => host.querySelector<HTMLButtonElement>(".guide__dev-settings");
const status = () => host.querySelector('[role="status"]')!.textContent;

beforeEach(() => {
    mock = makeHardwareMock();
    mock.hw.getChip.mockResolvedValue(chip({ securityPatch: today() }));
    __setPluginMock("HardwarePlugin", mock.hw);
    opened.fn.mockReset();
    opened.fn.mockResolvedValue(undefined);
    copied.fn.mockReset();
    copied.fn.mockResolvedValue("copied");
    app.listeners.clear();
    app.removed = 0;
    vi.mocked(App.addListener).mockClear();
    urls = [];
    host = document.createElement("div");
    document.body.appendChild(host);
});

afterEach(() => {
    owlApp?.destroy();
    owlApp = null;
    host.remove();
    __clearPluginMocks();
    vi.restoreAllMocks();
});

describe("boot state reading", () => {
    it("reads verifiedbootstate's three values first, whatever their case or spaces", () => {
        expect(readBootLock(props({ "ro.boot.verifiedbootstate": "green", "ro.boot.flash.locked": "0" })))
            .toEqual({ lock: "locked_maker", from: "ro.boot.verifiedbootstate", unknownValue: null });
        expect(readBootLock(props({ "ro.boot.verifiedbootstate": " Yellow " })).lock).toBe("locked_user");
        expect(readBootLock(props({ "ro.boot.verifiedbootstate": "ORANGE" })).lock).toBe("unlocked");
    });

    it("falls back on flash.locked, then on vbmeta.device_state", () => {
        expect(readBootLock(props({ "ro.boot.flash.locked": "0" })))
            .toEqual({ lock: "unlocked", from: "ro.boot.flash.locked", unknownValue: null });
        expect(readBootLock(props({ "ro.boot.flash.locked": "1", "ro.boot.vbmeta.device_state": "unlocked" })))
            .toEqual({ lock: "locked", from: "ro.boot.flash.locked", unknownValue: null });
        expect(readBootLock(props({ "ro.boot.vbmeta.device_state": "unlocked" })))
            .toEqual({ lock: "unlocked", from: "ro.boot.vbmeta.device_state", unknownValue: null });
        expect(readBootLock(props({ "ro.boot.vbmeta.device_state": "LOCKED" })).lock).toBe("locked");
    });

    it("an undocumented verifiedbootstate (red) is unknown unless the other properties decide", () => {
        expect(readBootLock(props({ "ro.boot.verifiedbootstate": "red" })))
            .toEqual({ lock: "unknown", from: "ro.boot.verifiedbootstate", unknownValue: "red" });
        expect(readBootLock(props({ "ro.boot.verifiedbootstate": "red", "ro.boot.flash.locked": "0" })).lock).toBe("unlocked");
    });

    it("nothing readable, blank values included, is unreadable, never locked", () => {
        expect(readBootLock(props())).toEqual({ lock: "unreadable", from: null, unknownValue: null });
        expect(readBootLock(props({ "ro.boot.verifiedbootstate": "  ", "ro.boot.flash.locked": "" })).lock).toBe("unreadable");
        expect(readBootLock(props({ "ro.boot.flash.locked": "2" })).lock).toBe("unreadable");
    });

    it("reads the flags as true, false or unknown, the slot as written", () => {
        expect(readBootFlags(props({
            "ro.oem_unlock_supported": "1", "sys.oem_unlock_allowed": "0", "ro.boot.slot_suffix": "_b",
            "ro.treble.enabled": "true", "ro.boot.dynamic_partitions": "false",
        }))).toEqual({ unlockSupported: true, unlockAllowed: false, slot: "_b", treble: true, dynamicPartitions: false });
        expect(readBootFlags(props({ "ro.boot.slot_suffix": " ", "ro.treble.enabled": "yes" })))
            .toEqual({ unlockSupported: null, unlockAllowed: null, slot: null, treble: null, dynamicPartitions: null });
    });

    it("says a security patch is over a year old only past its anniversary", () => {
        const now = new Date(Date.UTC(2030, 5, 15, 12));
        expect(patchOverAYear("2029-06-15", now)).toBe(true);
        expect(patchOverAYear("2029-06-16", now)).toBe(false);
        expect(patchOverAYear("2030-01-01", now)).toBe(false);
        expect(patchOverAYear("", now)).toBe(false);
        expect(patchOverAYear(null, now)).toBe(false);
        expect(patchOverAYear("June 2020", now)).toBe(false);
    });

    it("gives the custom-key hint for Google Pixel phones from the Pixel 2 on", () => {
        expect(hasCustomKeySlot("Google", "Pixel 2")).toBe(true);
        expect(hasCustomKeySlot("google", "Pixel 9 Pro")).toBe(true);
        for (const model of ["Pixel", "Pixel XL", "Pixel C", "Nexus 5X", ""]) {
            expect(hasCustomKeySlot("Google", model), model).toBe(false);
        }
        expect(hasCustomKeySlot("Example", "Pixel 2")).toBe(false);
        expect(hasCustomKeySlot(null, null)).toBe(false);
    });

    it("finds an lk2nd chip in the SoC model, the platform, cpuinfo or Build.HARDWARE, a glued token refused", () => {
        expect(lk2ndChip(chip({ cpuinfoHardware: "Qualcomm Technologies, Inc MSM8916", boardPlatform: "x" }))).toBe("MSM8916");
        expect(lk2ndChip(chip({ boardPlatform: "msm8974", cpuinfoHardware: null }))).toBe("MSM8974");
        expect(lk2ndChip(chip({ socModel: "MSM8939", boardPlatform: null, cpuinfoHardware: null }))).toBe("MSM8939");
        expect(lk2ndChip(chip({ boardPlatform: null, cpuinfoHardware: null, hardware: "qcom-msm8226" }))).toBe("MSM8226");
        expect(lk2ndChip(chip({ boardPlatform: "msm89160", cpuinfoHardware: "xmsm8916", hardware: null }))).toBeNull();
        expect(lk2ndChip(CHIP)).toBeNull();
        expect(lk2ndChip(null)).toBeNull();
    });
});

describe("free-system links", () => {
    it("opens the LineageOS page of the code name, its case kept and encoded, with a final slash", () => {
        expect(lineageDeviceUrl("x1")).toBe("https://wiki.lineageos.org/devices/x1/");
        expect(lineageDeviceUrl(" X1a ")).toBe("https://wiki.lineageos.org/devices/X1a/");
        expect(lineageDeviceUrl("a/b?c")).toBe("https://wiki.lineageos.org/devices/a%2Fb%3Fc/");
        expect(lineageDeviceUrl("")).toBeNull();
        expect(lineageDeviceUrl(null)).toBeNull();
    });

    it("searches the Nura wiki for the code name", () => {
        expect(nuraSearchUrl("x1")).toBe("https://wiki.nura.eco/index.php?search=x1");
        expect(nuraSearchUrl("a b&c")).toBe("https://wiki.nura.eco/index.php?search=a%20b%26c");
        expect(nuraSearchUrl("  ")).toBeNull();
    });

    it("lists the project and documentation pages, /e/OS with its final slash", () => {
        expect(FREE_OS_LISTS.map((l) => l.url)).toEqual([
            "https://doc.e.foundation/devices/",
            "https://devices.ubuntu-touch.io/",
            "https://replicant.us/",
            "https://github.com/msm8916-mainline/lk2nd",
            "https://developer.android.com/tools/releases/platform-tools",
            "https://source.android.com/docs/core/architecture/bootloader/locking_unlocking",
        ]);
    });
});

describe("free-system guide texts", () => {
    it("every text the page builds from an id exists in both dictionaries", () => {
        const locks: BootLock[] = ["locked_maker", "locked_user", "locked", "unlocked", "unknown", "unreadable"];
        const keys = [
            ...FREE_SYSTEMS.flatMap((s) => [`guide.free_os.systems.${s}.name`, `guide.free_os.systems.${s}.text`]),
            ...BEFORE_POINTS.map((p) => `guide.free_os.before.${p}`),
            ...FREE_OS_STEPS.map((s) => `guide.free_os.steps.${s.id}`),
            ...FREE_OS_LISTS.map((l) => `guide.free_os.links.${l.id}`),
            ...locks.map((l) => `guide.free_os.boot.${l}`),
            "guide.free_os.boot.note.locked", "guide.free_os.boot.note.locked_user",
            "guide.free_os.boot.note.unlocked", "guide.free_os.boot.note.unknown", "guide.free_os.boot.note.check",
            "guide.toc",
        ];
        for (const k of keys) {
            expect(fr[k], `fr ${k}`).toBeTruthy();
            expect(en[k], `en ${k}`).toBeTruthy();
        }
    });

    it("writes each free system's text as a sentence of its own, under the name", () => {
        for (const s of FREE_SYSTEMS) {
            expect(fr[`guide.free_os.systems.${s}.text`], `fr ${s}`).toMatch(/^\p{Lu}/u);
            expect(en[`guide.free_os.systems.${s}.text`], `en ${s}`).toMatch(/^\p{Lu}/u);
        }
    });

    it("warns that unlocking erases everything and that relocking an unofficial system can break the phone", () => {
        expect(fr["guide.free_os.before.wipe"]).toMatch(/efface tout/);
        expect(en["guide.free_os.before.wipe"]).toMatch(/erases everything/);
        expect(fr["guide.free_os.before.relock"]).toMatch(/Ne reverrouillez jamais/);
        expect(en["guide.free_os.before.relock"]).toMatch(/Never relock/);
    });

    it("never offers to replace the first bootloader, and names Nura as formerly postmarketOS", () => {
        expect(fr["guide.free_os.possible.chain"]).toMatch(/En général, le premier chargeur d'amorçage ne se remplace pas/);
        expect(en["guide.free_os.possible.chain"]).toMatch(/In general, the first bootloader cannot be replaced/);
        expect(fr["guide.free_os.systems.nura.name"]).toBe("Nura (anciennement postmarketOS)");
        expect(en["guide.free_os.systems.nura.name"]).toBe("Nura (formerly postmarketOS)");
    });

    it("sends an unreadable state to the bootloader screen or fastboot getvar unlocked", () => {
        expect(fr["guide.free_os.boot.note.check"]).toContain("fastboot getvar unlocked");
        expect(en["guide.free_os.boot.note.check"]).toContain("fastboot getvar unlocked");
    });
});

describe("OptionsFreeOsGuideComponent", () => {
    it("shows the phone card from the chip and the boot state", async () => {
        await mountGuide();
        expect(mock.hw.getChip).toHaveBeenCalledTimes(1);
        expect(mock.hw.getBootState).toHaveBeenCalledTimes(1);
        expect(facts()).toEqual([
            `${t("guide.free_os.phone.model")}: Example Phone X1`,
            `${t("guide.free_os.phone.codename")}: x1`,
            `${t("guide.free_os.phone.android")}: ${t("resources.hw.chip.android_value", { release: "11", sdk: 30 })}`,
            `${t("guide.free_os.phone.patch")}: ${today()}`,
            `${t("guide.free_os.phone.bootloader")}: x1-1.0`,
            `${t("guide.free_os.boot.title")}: ${t("guide.free_os.boot.locked_maker")} (${t("guide.free_os.boot.from", { prop: "ro.boot.verifiedbootstate" })})`,
            `${t("guide.free_os.unlock.supported")}: ${t("guide.free_os.flag_unknown")}`,
            `${t("guide.free_os.unlock.allowed")}: ${t("guide.free_os.flag_unknown")}`,
            `${t("guide.free_os.ab")}: ${t("guide.free_os.flag_unknown")}`,
            `${t("guide.free_os.treble")}: ${t("guide.free_os.flag_unknown")}`,
            `${t("guide.free_os.dynamic")}: ${t("guide.free_os.flag_unknown")}`,
            `${t("guide.free_os.dev_options")}: ${t("guide.free_os.dev_off")}`,
        ]);
        expect(cardNotes()).toEqual([t("guide.free_os.boot.note.locked")]);
        expect(lockBadge()).toEqual({ lock: "locked_maker", icon: GUIDE_ICONS.locked });
        expect(host.querySelector('[data-fact="lock"]')!.classList.contains("guide__fact--wide")).toBe(true);
        expect(host.querySelector('[data-fact="model"]')!.classList.contains("guide__fact--wide")).toBe(false);
    });

    it("reads the flags, the unlocked state, and says when unlocking is not announced", async () => {
        mock.hw.getBootState.mockResolvedValue({
            ...bootState({
                "ro.boot.verifiedbootstate": "orange", "ro.oem_unlock_supported": "0", "sys.oem_unlock_allowed": "1",
                "ro.boot.slot_suffix": "_a", "ro.treble.enabled": "true", "ro.boot.dynamic_partitions": "true",
            }),
            developerOptions: true,
        });
        await mountGuide();
        expect(fact("lock")).toBe(`${t("guide.free_os.boot.unlocked")} (${t("guide.free_os.boot.from", { prop: "ro.boot.verifiedbootstate" })})`);
        expect(fact("unlock-supported")).toBe(t("resources.hw.no"));
        expect(fact("unlock-allowed")).toBe(t("guide.free_os.unlock.allowed_yes"));
        expect(fact("ab")).toBe(t("guide.free_os.ab_value", { slot: "_a" }));
        expect(fact("treble")).toBe(t("resources.hw.yes"));
        expect(fact("dynamic")).toBe(t("resources.hw.yes"));
        expect(fact("dev-options")).toBe(t("guide.free_os.dev_on"));
        expect(cardNotes()).toEqual([t("guide.free_os.boot.note.unlocked"), t("guide.free_os.unlock.not_supported_note")]);
        expect(lockBadge()).toEqual({ lock: "unlocked", icon: GUIDE_ICONS.unlocked });
        expect(host.textContent).not.toContain(t("guide.free_os.steps.dev_settings_off"));
    });

    it("names an unknown verifiedbootstate value and sends to the bootloader screen", async () => {
        mock.hw.getBootState.mockResolvedValue(bootState({ "ro.boot.verifiedbootstate": "red", "ro.boot.flash.locked": null }));
        await mountGuide();
        expect(fact("lock")).toBe(`${t("guide.free_os.boot.unknown", { value: "red" })} (${t("guide.free_os.boot.from", { prop: "ro.boot.verifiedbootstate" })})`);
        expect(cardNotes()).toEqual([t("guide.free_os.boot.note.unknown")]);
        expect(lockBadge()).toEqual({ lock: "unknown", icon: GUIDE_ICONS.unknown });
    });

    it("flags a security patch over a year old, in the card and in a note", async () => {
        mock.hw.getChip.mockResolvedValue(chip({ securityPatch: "2000-01-01" }));
        await mountGuide();
        expect(fact("patch")).toBe(`2000-01-01 (${t("guide.free_os.phone.patch_old")})`);
        expect(cardNotes()).toContain(t("guide.free_os.phone.patch_old_note"));
    });

    it("shows … while a read is pending", async () => {
        mock.hw.getBootState.mockReturnValue(new Promise(() => undefined));
        await mountGuide();
        expect(host.querySelector(".guide__card .guide__muted")!.textContent).toBe("…");
        expect(facts()).toEqual([]);
    });

    it("a failed boot read shows the state as unreadable, without the flags", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        mock.hw.getBootState.mockRejectedValue({ code: "read_failed" });
        await mountGuide();
        expect(fact("lock")).toBe(t("guide.free_os.boot.unreadable"));
        expect(fact("unlock-allowed")).toBeUndefined();
        expect(cardNotes()).toEqual([t("guide.free_os.boot.note.check")]);
        expect(devButton()).not.toBeNull();
        expect(host.textContent).not.toContain(t("guide.free_os.steps.dev_settings_off"));
    });

    it("both reads failed: no card, LineageOS's and Nura's device lists, then the lists", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        mock.hw.getChip.mockRejectedValue(new Error("x"));
        mock.hw.getBootState.mockRejectedValue(new Error("x"));
        await mountGuide();
        expect(host.querySelector(".guide__card")).toBeNull();
        expect(linkIds()).toEqual(["lineage_list", "nura_list", ...FREE_OS_LISTS.map((l) => l.id)]);
        expect(host.textContent).toContain(t("guide.free_os.links.no_codename"));
        expect(host.textContent).not.toContain(t("guide.free_os.links.lineage_note"));
        link("lineage_list")!.click();
        await settle();
        link("nura_list")!.click();
        await settle();
        expect(opened.fn.mock.calls.map((c) => c[0])).toEqual([LINEAGE_DEVICES, NURA_DEVICES]);
    });

    it("off Android reads nothing, watches nothing and hides the developer options button", async () => {
        await mountGuide(false);
        expect(mock.hw.getChip).not.toHaveBeenCalled();
        expect(mock.hw.getBootState).not.toHaveBeenCalled();
        expect(App.addListener).not.toHaveBeenCalled();
        expect(host.querySelector(".guide__card")).toBeNull();
        expect(devButton()).toBeNull();
        expect(linkIds()).toEqual(["lineage_list", "nura_list", ...FREE_OS_LISTS.map((l) => l.id)]);
    });

    it("reads the boot state again at each App resume, a failed re-read keeping what is shown", async () => {
        await mountGuide();
        expect(fact("unlock-allowed")).toBe(t("guide.free_os.flag_unknown"));
        mock.hw.getBootState.mockResolvedValue({ ...bootState({ "sys.oem_unlock_allowed": "1" }), developerOptions: true });
        app.listeners.get("resume")!();
        await settle();
        expect(mock.hw.getBootState).toHaveBeenCalledTimes(2);
        expect(fact("unlock-allowed")).toBe(t("guide.free_os.unlock.allowed_yes"));
        expect(fact("dev-options")).toBe(t("guide.free_os.dev_on"));
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        mock.hw.getBootState.mockRejectedValue(new Error("x"));
        app.listeners.get("resume")!();
        await settle();
        expect(fact("unlock-allowed")).toBe(t("guide.free_os.unlock.allowed_yes"));
        expect(mock.hw.getChip).toHaveBeenCalledTimes(1);
    });

    it("removes its resume listener when left", async () => {
        await mountGuide();
        expect(app.listeners.has("resume")).toBe(true);
        owlApp!.destroy();
        owlApp = null;
        await settle();
        expect(app.removed).toBe(1);
    });

    it("hints lk2nd for a chip its project names, and the custom key on a Pixel from the Pixel 2", async () => {
        mock.hw.getChip.mockResolvedValue(chip({ securityPatch: today(), boardPlatform: "msm8916", cpuinfoHardware: null }));
        await mountGuide();
        expect(host.textContent).toContain(t("guide.free_os.possible.lk2nd_hint", { chip: "MSM8916" }));
        expect(host.textContent).not.toContain(t("guide.free_os.before.custom_key"));
        owlApp!.destroy();
        owlApp = null;
        host.replaceChildren();
        mock.hw.getChip.mockResolvedValue(chip({ securityPatch: today(), manufacturer: "Google", model: "Pixel 4a" }));
        await mountGuide();
        expect(host.textContent).toContain(t("guide.free_os.before.custom_key"));
        expect(host.textContent).not.toContain(t("guide.free_os.possible.lk2nd_hint", { chip: "MSM8916" }));
    });

    it("lists the steps in order, each command as code with its Copier button", async () => {
        await mountGuide();
        const steps = [...host.querySelectorAll("ol.guide__steps > li")];
        expect(steps.map((s) => s.getAttribute("data-step"))).toEqual(FREE_OS_STEPS.map((s) => s.id));
        expect([...host.querySelectorAll(".guide__code")].map((c) => c.textContent)).toEqual([
            "adb reboot bootloader",
            "fastboot flashing get_unlock_ability",
            "fastboot flashing unlock",
            "fastboot flashing lock",
        ]);
        const copy = buttons().find((b) => b.getAttribute("aria-label") === t("guide.free_os.steps.copy_aria", { command: "fastboot flashing unlock" }))!;
        expect(copy.textContent).toBe(t("guide.free_os.steps.copy"));
        expect(status()).toBe("");
        copy.click();
        await settle();
        expect(copied.fn).toHaveBeenCalledWith("fastboot flashing unlock");
        expect(status()).toBe(t("guide.free_os.steps.copied", { command: "fastboot flashing unlock" }));
        copied.fn.mockResolvedValueOnce("failed");
        copy.click();
        await settle();
        expect(status()).toBe(t("guide.free_os.steps.copy_failed"));
    });

    it("opens the developer options from the OEM step, says when they are off, and a failure until the next click", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        await mountGuide();
        const oem = host.querySelector('[data-step="oem"]')!;
        expect(oem.querySelector(".guide__dev-settings")).toBe(devButton());
        expect(oem.textContent).toContain(t("guide.free_os.steps.dev_settings_off"));
        devButton()!.click();
        await settle();
        expect(mock.hw.openDeveloperSettings).toHaveBeenCalledTimes(1);
        expect(oem.querySelector(".guide__error")).toBeNull();
        mock.hw.openDeveloperSettings.mockRejectedValueOnce({ code: "no_settings" });
        devButton()!.click();
        await settle();
        expect(oem.querySelector(".guide__error")!.textContent).toBe(t("guide.free_os.steps.dev_settings_failed"));
        const live = host.querySelector('.sr-only[role="status"]')!;
        expect(live.textContent).toBe(t("guide.free_os.steps.dev_settings_failed"));
        devButton()!.click();
        await settle();
        expect(oem.querySelector(".guide__error")).toBeNull();
        expect(live.textContent).toBe("");
    });

    it("links the LineageOS page and the Nura search of the code name, then the lists, in the system browser", async () => {
        await mountGuide();
        expect(linkIds()).toEqual(["lineage", "nura", ...FREE_OS_LISTS.map((l) => l.id)]);
        const label = t("guide.free_os.links.lineage", { device: "x1" });
        expect(link("lineage")!.textContent!.replace(/\s+/g, " ").trim()).toBe(label);
        expect(link("lineage")!.getAttribute("aria-label")).toBe(t("guide.opens_browser", { label }));
        // The « opens elsewhere » icon: drawn, never read
        expect(link("lineage")!.querySelector('.guide__link-icon svg[aria-hidden="true"] path')!.getAttribute("d")).toBe(GUIDE_ICONS.external);
        expect(host.textContent).not.toContain(t("guide.free_os.links.no_codename"));
        link("lineage")!.click();
        await settle();
        link("nura")!.click();
        await settle();
        link("e_os")!.click();
        await settle();
        expect(opened.fn.mock.calls.map((c) => c[0])).toEqual([
            "https://wiki.lineageos.org/devices/x1/",
            "https://wiki.nura.eco/index.php?search=x1",
            "https://doc.e.foundation/devices/",
        ]);
    });

    it("puts a link failure under its own button and clears it on the next click", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        await mountGuide();
        opened.fn.mockRejectedValueOnce({ code: "no_app" });
        link("nura")!.click();
        await settle();
        const errors = [...host.querySelectorAll(".guide__error")];
        expect(errors.map((e) => e.textContent)).toEqual([t("card.link.no_app")]);
        expect(errors[0].previousElementSibling).toBe(link("nura"));
        const live = host.querySelector('.sr-only[role="status"]')!;
        expect(live.textContent).toBe(t("card.link.no_app"));
        opened.fn.mockRejectedValueOnce(new Error("boom"));
        link("replicant")!.click();
        await settle();
        expect([...host.querySelectorAll(".guide__error")].map((e) => e.textContent)).toEqual([t("card.link.failed")]);
        expect(host.querySelector(".guide__error")!.previousElementSibling).toBe(link("replicant"));
        link("replicant")!.click();
        await settle();
        expect(host.querySelector(".guide__error")).toBeNull();
        expect(live.textContent).toBe("");
    });

    it("titles the page, one h2 per section, the warnings as one note said in words", async () => {
        await mountGuide();
        expect(host.querySelectorAll("h1")).toHaveLength(1);
        expect(host.querySelector("h1")!.textContent).toBe(t("guide.free_os.title"));
        expect([...host.querySelectorAll("h2")].map((h) => h.textContent)).toEqual([
            t("guide.free_os.phone.title"),
            t("guide.free_os.possible.title"),
            t("guide.free_os.systems.title"),
            t("guide.free_os.before.title"),
            t("guide.free_os.steps.title"),
            t("guide.free_os.links.title"),
        ]);
        for (const s of host.querySelectorAll("section")) {
            expect(s.querySelector(`#${s.getAttribute("aria-labelledby")}`)).not.toBeNull();
        }
        const notes = [...host.querySelectorAll('[role="note"]')];
        expect(notes).toHaveLength(1);
        expect(notes[0].querySelector("strong")!.textContent).toBe(`⚠ ${t("guide.warning")}`);
        expect(notes[0].querySelector('[aria-hidden="true"]')!.textContent!.trim()).toBe("⚠");
        expect(notes[0].querySelectorAll("li")).toHaveLength(BEFORE_POINTS.length);
        expect([...host.querySelectorAll(".guide__systems strong")].map((s) => s.textContent))
            .toEqual(FREE_SYSTEMS.map((s) => t(`guide.free_os.systems.${s}.name`)));
    });

    it("Agrandir le texte enlarges the text, then names the way back", async () => {
        await mountGuide();
        const size = byText(t("guide.larger"))!;
        expect(size.hasAttribute("aria-pressed")).toBe(false);
        size.click();
        await settle();
        expect(size.textContent).toBe(t("guide.smaller"));
        expect(size.hasAttribute("aria-pressed")).toBe(false);
        expect(size.classList.contains("guide__size--on")).toBe(true);
        expect(host.querySelector(".guide__body")!.classList.contains("guide__body--large")).toBe(true);
        size.click();
        await settle();
        expect(size.textContent).toBe(t("guide.larger"));
        expect(size.classList.contains("guide__size--on")).toBe(false);
        expect(host.querySelector(".guide__body")!.classList.contains("guide__body--large")).toBe(false);
    });

    it("Sur cette page lists the sections after the card and scrolls the column to each", async () => {
        const scrolled: Element[] = [];
        const proto = Element.prototype as any;
        const had = proto.scrollIntoView;
        proto.scrollIntoView = function () { scrolled.push(this); };
        try {
            await mountGuide();
            const nav = host.querySelector("nav.guide__toc")!;
            expect(nav.querySelector(`#${nav.getAttribute("aria-labelledby")}`)!.textContent).toBe(t("guide.toc"));
            const links = [...nav.querySelectorAll<HTMLButtonElement>("button.guide__toc-link")];
            const headings = [...host.querySelectorAll("section.guide__section > h2")];
            expect(links.map((b) => b.textContent)).toEqual(headings.map((h) => h.textContent));
            expect(links.map((b) => b.dataset.toc)).toEqual(headings.map((h) => h.id));
            links[3].click();
            const steps = host.querySelector("#guide-free-os-steps")!;
            expect(scrolled).toEqual([steps.closest("section")]);
            expect(document.activeElement).toBe(steps);
        } finally {
            proto.scrollIntoView = had;
        }
    });

    it("shows each free system as its name over its text", async () => {
        await mountGuide();
        const items = [...host.querySelectorAll(".guide__systems > li")];
        expect(items.map((li) => li.querySelector("p")!.textContent))
            .toEqual(FREE_SYSTEMS.map((s) => t(`guide.free_os.systems.${s}.text`)));
    });

    it("leads back to Options and to Ressources", () => {
        const c = new (OptionsFreeOsGuideComponent as any)();
        expect(c.breadcrumbs).toEqual([
            { label: t("options.title"), url: "/options" },
            { label: t("heading.resources"), url: "/options/resources" },
        ]);
    });
});

describe("free-system guide sheet", () => {
    const CSS = sheet("components/options/resources/guides/guide_page.scss");

    it("draws the commands in the theme's button colours, a monospace that wraps", () => {
        const code = declsOf(CSS, ".guide__code");
        expect(code.background).toBe("var(--surface-btn)");
        expect(code.color).toBe("var(--text)");
        expect(code["font-family"]).toBe("monospace");
        expect(code["overflow-wrap"]).toBe("anywhere");
        expect(declsOf(CSS, ".guide__command")["flex-wrap"]).toBe("wrap");
        expect(declsOf(CSS, ".guide__note")["border-left"]).toBe("3px solid var(--section-border-color)");
    });

    it("numbers the steps in discs on the accent fill, the prompt kept out of the copied text", () => {
        expect(declsOf(CSS, ".guide__body .guide__steps")["counter-reset"]).toBe("guide-step");
        expect(declsOf(CSS, ".guide__step")["counter-increment"]).toBe("guide-step");
        const disc = declsOf(CSS, ".guide__step::before");
        expect(disc.content).toBe("counter(guide-step)");
        expect(disc.background).toBe("var(--accent-color)");
        expect(disc.color).toBe("var(--on-accent)");
        // The alternative text after « / » is empty: a screen reader skips the prompt
        expect(declsOf(CSS, ".guide__code::before").content).toBe('"$ "/""');
    });
});

describe("free-system guide wiring", () => {
    it("routes the guide before /options", () => {
        const routes = readFileSync("src/js/routes.ts", "utf8");
        const at = routes.indexOf(`{ pathname: "${FREE_OS_GUIDE_ROUTE}", component: OptionsFreeOsGuideComponent }`);
        expect(at).toBeGreaterThan(0);
        expect(at).toBeLessThan(routes.indexOf('{ pathname: "/options", '));
    });

    it("has an Options row that search finds by its words", () => {
        const row = OPTIONS_ROWS.find((r) => r.id === "free-os-guide")!;
        expect(row).toMatchObject({ kind: "route", url: FREE_OS_GUIDE_ROUTE, titleKey: "guide.free_os.title", icon: "power" });
        for (const d of [fr, en]) {
            for (const w of ["lineageos", "nura", "postmarketos", "bootloader", "fastboot"]) expect(d[row.keywordsKey]).toContain(w);
        }
        expect(fr[row.keywordsKey]).toMatch(/déverrouiller/);
        expect(en[row.keywordsKey]).toMatch(/unlock/);
    });

    it("lists the page in the catalog", () => {
        const walk = (ns: FeatureNode[]): FeatureNode | undefined =>
            ns.map((n) => (n.id === "system.free-os-guide" ? n : walk(n.children ?? []))).find(Boolean);
        const node = walk(FEATURE_TREE)!;
        expect(node.files).toContain("src/components/options/resources/guides/options_free_os_guide_component.ts");
        expect(node.files).toContain("src/components/options/resources/guides/boot_state.ts");
        expect(node.demo).toEqual({ kind: "route", url: FREE_OS_GUIDE_ROUTE });
    });
});
