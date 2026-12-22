// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

// The suite's Owl stub renders nothing: this file mounts the pages on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<h1 class="heading-stub" t-esc="props.title"/>`;
    }
    return { HeadingComponent };
});
/** The App listeners the page registered, by event name. */
const app = vi.hoisted(() => ({ listeners: new Map<string, () => void>(), removed: 0 }));
vi.mock("@capacitor/app", () => ({
    App: {
        addListener: vi.fn(async (name: string, fn: () => void) => {
            app.listeners.set(name, fn);
            return { remove: vi.fn(async () => { app.removed++; app.listeners.delete(name); }) };
        }),
    },
}));

import { mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import {
    buildFindings,
    countFindings,
    FINDING_IDS,
    FREE_OS_ROUTE,
    PERMISSIONS_OPTIONS_ROUTE,
    patchAgeDays,
    PATCH_ALERT_DAYS,
    PATCH_WARN_DAYS,
} from "../components/options/security/device_check";
import type { Finding } from "../components/options/security/device_check";
import { OptionsSecurityDeviceComponent, STATUS_ICONS } from "../components/options/security/options_security_device_component";
import {
    OptionsSecurityComponent,
    SECURITY_DEVICE_ROUTE,
    SECURITY_ROUTE,
    SECURITY_TOOLS,
} from "../components/options/security/options_security_component";
import type { DeviceCheck } from "../plugins/securityPlugin";
import type { BootState } from "../plugins/hardwarePlugin";
import { FEATURE_TREE, type FeatureNode } from "../data/featureCatalog";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { t } from "../i18n";
import { bootState, makeHardwareMock } from "./fixtures/hardwareMock";
import type { HardwareMock } from "./fixtures/hardwareMock";

const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

const NOW = new Date(Date.UTC(2026, 5, 15, 12));
/** A patch ten days old at the real clock, which the mounted pages read. */
const RECENT = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);
const ROUTES = readFileSync("src/js/routes.ts", "utf8");

/** A phone of an invented make where every setting is safe. */
function check(over: Partial<DeviceCheck> = {}): DeviceCheck {
    return {
        sdk: 34,
        release: "14",
        securityPatch: "2026-06-01",
        screenLock: true,
        encryption: "per_user",
        developerOptions: false,
        usbDebugging: false,
        wirelessDebugging: false,
        unknownSources: { scope: "per_app", allowed: null, apps: [], complete: true, visibility: "full", readable: true },
        root: { suPaths: [], testKeys: false },
        ...over,
    };
}

const LOCKED: BootState = bootState({ "ro.boot.verifiedbootstate": "green" });
const tr = (key: string, params?: Record<string, string>) => t(key, params);
const build = (c: DeviceCheck, boot: BootState | null = LOCKED) => buildFindings(c, boot, NOW, tr);
const find = (fs: Finding[], id: string) => fs.find((f) => f.id === id)!;

describe("patchAgeDays", () => {
    it("counts whole days from the patch date, read as UTC", () => {
        expect(patchAgeDays("2026-06-01", NOW)).toBe(14);
        expect(patchAgeDays(" 2026-06-15 ", NOW)).toBe(0);
        expect(patchAgeDays("2027-01-01", NOW)).toBe(0);
    });

    it("gives null for an empty or unparsable date", () => {
        for (const v of [null, "", "2026-6-1", "juin 2026"]) expect(patchAgeDays(v, NOW)).toBeNull();
    });
});

describe("buildFindings", () => {
    it("gives every finding in order, all OK on a safe phone", () => {
        const fs = build(check());
        expect(fs.map((f) => f.id)).toEqual(FINDING_IDS);
        expect(fs.filter((f) => f.status !== "ok").map((f) => f.id)).toEqual([]);
        expect(countFindings(fs)).toEqual({ ok: FINDING_IDS.length, fix: 0, unknown: 0 });
    });

    it("reads every null as unknown, never as OK", () => {
        const fs = build(check({
            securityPatch: null, screenLock: null, encryption: null, developerOptions: null,
            usbDebugging: null, wirelessDebugging: null,
            unknownSources: { scope: "per_app", allowed: null, apps: [], complete: false, visibility: "partial", readable: false },
        }), null);
        expect(fs.filter((f) => f.status !== "unknown").map((f) => f.id)).toEqual(["root"]);
    });

    it("sends a missing screen lock, and an encryption key without one, to the screen lock settings", () => {
        const fs = build(check({ screenLock: false, encryption: "default_key" }));
        expect(find(fs, "screen_lock")).toMatchObject({ status: "fix", fix: { screen: "screen_lock" } });
        expect(find(fs, "encryption")).toMatchObject({ status: "fix", fix: { screen: "screen_lock" } });
    });

    it("tells each encryption state; unsupported has nothing to open", () => {
        expect(find(build(check({ encryption: "active" })), "encryption").status).toBe("ok");
        expect(find(build(check({ encryption: "inactive" })), "encryption")).toMatchObject({ status: "fix", fix: { screen: "security" } });
        const none = find(build(check({ encryption: "unsupported" })), "encryption");
        expect(none.status).toBe("fix");
        expect(none.fix).toBeUndefined();
        expect(find(build(check({ encryption: "activating" })), "encryption").status).toBe("unknown");
    });

    it("asks for an update past 90 days and alerts past a year, saying the threshold", () => {
        const at = (days: number) => new Date(Date.UTC(2026, 0, 1) + days * 86_400_000).toISOString().slice(0, 10);
        const of = (days: number) => find(build(check({ securityPatch: at(-days + 165) })), "patch");
        // NOW is 165 days after 2026-01-01
        expect(of(PATCH_WARN_DAYS)).toMatchObject({ status: "ok", textKey: "security.device.patch.ok" });
        expect(of(PATCH_WARN_DAYS + 1)).toMatchObject({
            status: "fix", textKey: "security.device.patch.warn", fix: { screen: "system_update" },
            textParams: { days: PATCH_WARN_DAYS + 1, warn: PATCH_WARN_DAYS },
        });
        expect(of(PATCH_ALERT_DAYS)).toMatchObject({ textKey: "security.device.patch.warn" });
        expect(of(PATCH_ALERT_DAYS + 1)).toMatchObject({ status: "fix", textKey: "security.device.patch.alert" });
        expect(fr["security.device.patch.warn"]).toContain("{warn}");
        expect(fr["security.device.patch.alert"]).toContain("plus d'un an");
    });

    it("follows the version while its patch is under a year old, else points to free systems", () => {
        expect(find(build(check()), "android")).toMatchObject({ status: "ok", textParams: { release: "14", sdk: 34 } });
        const old = find(build(check({ securityPatch: "2024-01-05" })), "android");
        expect(old).toMatchObject({ status: "fix", fix: { screen: "system_update" }, link: { url: FREE_OS_ROUTE } });
        expect(find(build(check({ securityPatch: null })), "android").status).toBe("unknown");
    });

    it("reads the bootloader from the boot state, with no settings screen to fix it", () => {
        const of = (boot: BootState | null) => find(build(check(), boot), "bootloader");
        expect(of(bootState({ "ro.boot.verifiedbootstate": "yellow" }))).toMatchObject({ status: "ok", textKey: "security.device.bootloader.locked_user" });
        expect(of(bootState({ "ro.boot.verifiedbootstate": null })).status).toBe("ok");
        const open = of(bootState({ "ro.boot.verifiedbootstate": "orange" }));
        expect(open).toMatchObject({ status: "fix", link: { url: FREE_OS_ROUTE } });
        expect(open.fix).toBeUndefined();
        expect(of(bootState({ "ro.boot.verifiedbootstate": null, "ro.boot.flash.locked": null })).status).toBe("unknown");
        expect(of(null).status).toBe("unknown");
    });

    it("sends developer options and both debuggings, when on, to the developer options", () => {
        const fs = build(check({ developerOptions: true, usbDebugging: true, wirelessDebugging: true }));
        for (const id of ["developer", "usb_debugging", "wireless_debugging"]) {
            expect(find(fs, id), id).toMatchObject({ status: "fix", fix: { screen: "developer" } });
        }
    });

    it("below Android 11, reads wireless debugging as off only when ADB is off", () => {
        const old = (usb: boolean | null) => find(build(check({ sdk: 29, release: "10", usbDebugging: usb, wirelessDebugging: null })), "wireless_debugging");
        expect(old(false)).toMatchObject({ status: "ok", textKey: "security.device.wireless_debugging.no_adb" });
        expect(old(true)).toMatchObject({ status: "unknown", textKey: "security.device.wireless_debugging.old" });
        expect(old(null).status).toBe("unknown");
    });

    it("names the apps that may install others, opening the app's own page when there is one", () => {
        const one = { packageName: "org.example.files", label: "Fichiers exemple" };
        const two = { packageName: "org.example.browser", label: "" };
        const u = (o: Partial<DeviceCheck["unknownSources"]>) =>
            find(build(check({ unknownSources: { scope: "per_app", allowed: null, apps: [], complete: true, visibility: "full", readable: true, ...o } })), "unknown_sources");
        expect(u({ apps: [one] })).toMatchObject({
            status: "fix", textKey: "security.device.unknown_sources.apps",
            textParams: { apps: "Fichiers exemple" }, fix: { screen: "unknown_sources", packageName: one.packageName },
        });
        const both = u({ apps: [one, two], complete: false });
        expect(both).toMatchObject({ textKey: "security.device.unknown_sources.apps_partial", textParams: { apps: "Fichiers exemple, org.example.browser" } });
        expect(both.fix).toEqual({ screen: "unknown_sources" });
        expect(u({ complete: false })).toMatchObject({ status: "unknown", textKey: "security.device.unknown_sources.partial" });
        expect(u({ readable: false }).status).toBe("unknown");
    });

    it("option off says so and links to the switch", () => {
        const u = (apps: DeviceCheck["unknownSources"]["apps"]) => find(build(check({
            unknownSources: { scope: "per_app", allowed: null, apps, complete: false, visibility: "option_off", readable: true },
        })), "unknown_sources");
        const none = u([]);
        expect(none).toMatchObject({
            status: "unknown", textKey: "security.device.unknown_sources.option_off",
            link: { url: "/options#permissions", labelKey: "security.device.unknown_sources.open_option" },
        });
        expect(PERMISSIONS_OPTIONS_ROUTE).toBe("/options#permissions");
        const one = u([{ packageName: "org.example.files", label: "Fichiers exemple" }]);
        expect(one).toMatchObject({
            status: "fix", textKey: "security.device.unknown_sources.apps_option_off",
            textParams: { apps: "Fichiers exemple" }, link: { url: PERMISSIONS_OPTIONS_ROUTE },
        });
    });

    it("reads the global switch below Android 8", () => {
        const g = (allowed: boolean | null) =>
            find(build(check({ sdk: 25, unknownSources: { scope: "global", allowed, apps: [], complete: true, visibility: "full", readable: allowed !== null } })), "unknown_sources");
        expect(g(true)).toMatchObject({ status: "fix", fix: { screen: "unknown_sources" } });
        expect(g(false).status).toBe("ok");
        expect(g(null).status).toBe("unknown");
    });

    it("lists the root hints found, as hints, with nothing to open", () => {
        const r = find(build(check({ root: { suPaths: ["/system/xbin/su"], testKeys: true } })), "root");
        expect(r.status).toBe("fix");
        expect(r.fix).toBeUndefined();
        const text = t(r.textKey, r.textParams as Record<string, string>);
        expect(text).toContain("/system/xbin/su");
        expect(text).toContain(t("security.device.root.hint_test_keys"));
        expect(fr["security.device.root.found"]).toMatch(/indice n'est pas une preuve/);
        expect(fr["security.device.root.none"]).toMatch(/ne prouve pas/);
    });
});

describe("device check texts", () => {
    const keys = [
        "security.device.title", "security.device.intro", "security.device.native_only", "security.device.reading",
        "security.device.failed", "security.score", "security.device.open", "security.finding.fix",
        "security.finding.verify", "security.finding.fix_failed", "security.device.free_os", "security.tools.device",
        "security.status.ok", "security.status.fix", "security.status.unknown",
        "security.device.root.hint_su", "security.device.root.hint_test_keys",
        ...FINDING_IDS.map((id) => `security.device.${id}.title`),
    ];

    /** Every text key buildFindings can give, from a spread of phones. */
    function producedKeys(): Set<string> {
        const out = new Set<string>();
        const bools = [true, false, null];
        const boots = [LOCKED, null, ...["yellow", "orange"].map((v) => bootState({ "ro.boot.verifiedbootstate": v })), bootState({ "ro.boot.verifiedbootstate": null }), bootState({ "ro.boot.verifiedbootstate": null, "ro.boot.flash.locked": null })];
        const encs = ["per_user", "active", "default_key", "inactive", "activating", "unsupported", null] as const;
        const sources: DeviceCheck["unknownSources"][] = [
            { scope: "per_app", allowed: null, apps: [], complete: true, visibility: "full", readable: true },
            { scope: "per_app", allowed: null, apps: [], complete: false, visibility: "partial", readable: true },
            { scope: "per_app", allowed: null, apps: [{ packageName: "a.b", label: "A" }], complete: true, visibility: "full", readable: true },
            { scope: "per_app", allowed: null, apps: [{ packageName: "a.b", label: "A" }], complete: false, visibility: "partial", readable: true },
            { scope: "per_app", allowed: null, apps: [], complete: false, visibility: "partial", readable: false },
            { scope: "per_app", allowed: null, apps: [], complete: false, visibility: "option_off", readable: true },
            { scope: "per_app", allowed: null, apps: [{ packageName: "a.b", label: "A" }], complete: false, visibility: "option_off", readable: true },
            { scope: "global", allowed: true, apps: [], complete: true, visibility: "full", readable: true },
            { scope: "global", allowed: false, apps: [], complete: true, visibility: "full", readable: true },
            { scope: "global", allowed: null, apps: [], complete: true, visibility: "full", readable: true },
        ];
        for (const b of bools) for (const sdk of [25, 34]) for (const patch of [null, "2026-06-01", "2026-01-01", "2024-01-01"]) {
            for (const [i, enc] of encs.entries()) {
                const fs = buildFindings(check({
                    sdk, securityPatch: patch, screenLock: b, encryption: enc, developerOptions: b, usbDebugging: b,
                    wirelessDebugging: b, unknownSources: sources[i % sources.length],
                    root: { suPaths: b ? ["/sbin/su"] : [], testKeys: b === false },
                }), boots[i % boots.length], NOW, tr);
                for (const f of fs) { out.add(f.textKey); if (f.link) out.add(f.link.labelKey); }
            }
        }
        for (const s of sources) for (const f of build(check({ unknownSources: s }))) out.add(f.textKey);
        return out;
    }

    it.each([["fr", fr], ["en", en]] as const)("every text the page builds exists in %s", (_lang, dict) => {
        for (const key of [...keys, ...producedKeys()]) expect(dict[key]?.trim(), key).toBeTruthy();
    });

    it("words the three statuses as the page asks", () => {
        expect([fr["security.status.ok"], fr["security.status.fix"], fr["security.status.unknown"]]).toEqual(["OK", "À corriger", "Inconnu"]);
    });
});

// ── The page ─────────────────────────────────────────────────────────────────

let hw: HardwareMock;
let sec: { getDeviceCheck: ReturnType<typeof vi.fn>; openSettings: ReturnType<typeof vi.fn> };
let host: HTMLElement;
let owlApp: { destroy(): void } | null = null;
let urls: string[];

async function mountPage(component: unknown, native = true): Promise<void> {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(native);
    const eventBus = new EventTarget();
    eventBus.addEventListener("routernav", (e) => urls.push((e as CustomEvent).detail.url));
    const c: any = await mount(component as any, host, { props: {}, env: { eventBus } } as any);
    owlApp = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

const text = (el: Element | null) => el!.textContent!.replace(/\s+/g, " ").trim();
const card = (id: string) => host.querySelector<HTMLElement>(`[data-finding="${id}"]`)!;

beforeEach(() => {
    hw = makeHardwareMock();
    hw.hw.getBootState.mockResolvedValue(LOCKED);
    sec = {
        getDeviceCheck: vi.fn(async () => check({ screenLock: false, securityPatch: null })),
        openSettings: vi.fn(async () => undefined),
    };
    __setPluginMock("HardwarePlugin", hw.hw);
    __setPluginMock("SecurityPlugin", sec);
    urls = [];
    app.listeners.clear();
    app.removed = 0;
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

describe("OptionsSecurityDeviceComponent", () => {
    it("shows one card per finding: title, status icon and word, text", async () => {
        await mountPage(OptionsSecurityDeviceComponent);
        const cards = [...host.querySelectorAll<HTMLElement>("[data-finding]")];
        expect(cards.map((c) => c.dataset.finding)).toEqual(FINDING_IDS);
        const lock = card("screen_lock");
        expect(lock.getAttribute("aria-labelledby")).toBe("security-finding-screen_lock");
        expect(text(lock.querySelector("h2"))).toBe(t("security.device.screen_lock.title"));
        const status = lock.querySelector(".security__status")!;
        expect(status.querySelector('[aria-hidden="true"]')!.textContent).toBe(STATUS_ICONS.fix);
        expect(text(status)).toBe(`${STATUS_ICONS.fix}${t("security.status.fix")}`);
        expect(text(card("encryption").querySelector(".security__status"))).toBe(`${STATUS_ICONS.ok}${t("security.status.ok")}`);
        expect(text(card("patch").querySelector(".security__status"))).toBe(`${STATUS_ICONS.unknown}${t("security.status.unknown")}`);
        expect(text(lock.querySelector(".security__finding-text"))).toBe(t("security.device.screen_lock.fix"));
    });

    it("counts each status on the score line and says it in the live region", async () => {
        await mountPage(OptionsSecurityDeviceComponent);
        // screen lock to fix; patch and android unknown; the rest OK
        const score = t("security.score", { ok: FINDING_IDS.length - 3, fix: 1, unknown: 2 });
        expect(text(host.querySelector(".security__score"))).toBe(score);
        expect(text(host.querySelector('[role="status"]'))).toBe(score);
    });

    it("offers « Corriger » only on a finding to fix with a screen, read with the finding's title", async () => {
        await mountPage(OptionsSecurityDeviceComponent);
        const fixes = [...host.querySelectorAll<HTMLElement>("[data-fix]")];
        expect(fixes.map((b) => b.dataset.fix)).toEqual(["screen_lock"]);
        expect(text(fixes[0])).toBe(`${t("security.finding.fix")} : ${t("security.device.screen_lock.title")} ›`);
        expect(fixes[0].classList.contains("guide__go")).toBe(true);
        fixes[0].click();
        await settle();
        expect(sec.openSettings).toHaveBeenCalledWith({ screen: "screen_lock" });
    });

    it("offers « Vérifier » on an unknown finding that has a screen", async () => {
        sec.getDeviceCheck.mockResolvedValue(check({
            unknownSources: { scope: "per_app", allowed: null, apps: [], complete: false, visibility: "partial", readable: true },
        }));
        await mountPage(OptionsSecurityDeviceComponent);
        const b = host.querySelector<HTMLElement>('[data-fix="unknown_sources"]')!;
        expect(text(b)).toBe(`${t("security.finding.verify")} : ${t("security.device.unknown_sources.title")} ›`);
        expect(b.classList.contains("guide__go")).toBe(false);
    });

    it("says under the button when Android opens no screen", async () => {
        await mountPage(OptionsSecurityDeviceComponent);
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        sec.openSettings.mockRejectedValueOnce(new Error("no_settings"));
        host.querySelector<HTMLButtonElement>('[data-fix="screen_lock"]')!.click();
        await settle();
        const failed = t("security.finding.fix_failed");
        expect(text(card("screen_lock").querySelector(".guide__error"))).toBe(failed);
        expect(text(host.querySelector('[role="status"]'))).toBe(failed);
    });

    it("links an unlocked bootloader to the free systems guide", async () => {
        hw.hw.getBootState.mockResolvedValue(bootState({ "ro.boot.verifiedbootstate": "orange" }));
        await mountPage(OptionsSecurityDeviceComponent);
        expect(card("bootloader").querySelector("[data-fix]")).toBeNull();
        host.querySelector<HTMLButtonElement>('[data-link="bootloader"]')!.click();
        expect(urls).toEqual([FREE_OS_ROUTE]);
    });

    it("reads again at each App resume, a failed re-read keeping the cards", async () => {
        await mountPage(OptionsSecurityDeviceComponent);
        sec.getDeviceCheck.mockResolvedValue(check({ securityPatch: RECENT }));
        app.listeners.get("resume")!();
        await settle();
        expect(host.querySelector("[data-fix]")).toBeNull();
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        sec.getDeviceCheck.mockRejectedValue(new Error("x"));
        app.listeners.get("resume")!();
        await settle();
        expect(host.querySelectorAll("[data-finding]").length).toBe(FINDING_IDS.length);
        owlApp!.destroy();
        owlApp = null;
        await settle();
        expect(app.removed).toBe(1);
    });

    it("says a failed first read, and leaves the bootloader unknown without the boot state", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        hw.hw.getBootState.mockRejectedValue(new Error("x"));
        await mountPage(OptionsSecurityDeviceComponent);
        expect(card("bootloader").dataset.status).toBe("unknown");
        owlApp!.destroy();
        sec.getDeviceCheck.mockRejectedValue(new Error("x"));
        await mountPage(OptionsSecurityDeviceComponent);
        expect(text(host.querySelector(".security__failed"))).toBe(t("security.device.failed"));
        expect(host.querySelector("[data-finding]")).toBeNull();
    });

    it("reads nothing off Android and says the check runs on the phone", async () => {
        await mountPage(OptionsSecurityDeviceComponent, false);
        expect(sec.getDeviceCheck).not.toHaveBeenCalled();
        expect(text(host.querySelector(".security__native-only"))).toBe(t("security.device.native_only"));
        expect(app.listeners.size).toBe(0);
    });

    it("leads back to Options and to Sécurité", () => {
        const c = new (OptionsSecurityDeviceComponent as any)();
        expect(c.breadcrumbs).toEqual([
            { label: t("options.title"), url: "/options" },
            { label: t("security.title"), url: SECURITY_ROUTE },
        ]);
    });
});

describe("the hub's device card", () => {
    it("shows the score and opens the check", async () => {
        await mountPage(OptionsSecurityComponent);
        const box = host.querySelector(".security__device")!;
        expect(text(box.querySelector("h2"))).toBe(t("security.device.title"));
        expect(text(box.querySelector(".security__score"))).toBe(t("security.score", { ok: FINDING_IDS.length - 3, fix: 1, unknown: 2 }));
        box.querySelector<HTMLButtonElement>(".security__device-open")!.click();
        expect(urls).toEqual([SECURITY_DEVICE_ROUTE]);
    });

    it("says a failed read", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        sec.getDeviceCheck.mockRejectedValue(new Error("x"));
        await mountPage(OptionsSecurityComponent);
        expect(text(host.querySelector(".security__device .guide__error"))).toBe(t("security.device.failed"));
    });

    it("off Android, says the check runs on the phone, without a button", async () => {
        await mountPage(OptionsSecurityComponent, false);
        expect(sec.getDeviceCheck).not.toHaveBeenCalled();
        expect(text(host.querySelector(".security__device .guide__muted"))).toBe(t("security.device.native_only"));
        expect(host.querySelector(".security__device-open")).toBeNull();
    });

    it("lists the check among the tools", () => {
        expect(SECURITY_TOOLS.find((tool) => tool.id === "device")).toMatchObject({ url: SECURITY_DEVICE_ROUTE, titleKey: "security.device.title" });
    });
});

describe("device check wiring", () => {
    it("routes the page before /options", () => {
        const at = ROUTES.indexOf(`{ pathname: "${SECURITY_DEVICE_ROUTE}", component: OptionsSecurityDeviceComponent }`);
        expect(at).toBeGreaterThan(0);
        expect(at).toBeLessThan(ROUTES.indexOf('{ pathname: "/options", '));
        expect(ROUTES).toContain(`pathname: "${FREE_OS_ROUTE}"`);
    });

    it("lists the check in the catalog", () => {
        const walk = (ns: FeatureNode[], id: string): FeatureNode | undefined =>
            ns.map((n) => (n.id === id ? n : walk(n.children ?? [], id))).find(Boolean);
        const node = walk(FEATURE_TREE, "security.device")!;
        expect(node.files).toContain("src/components/options/security/device_check.ts");
        expect(node.files).toContain("android/app/src/main/java/ca/erplibre/home/SecurityPlugin.java");
        expect(node.demo).toEqual({ kind: "route", url: SECURITY_DEVICE_ROUTE });
    });

    it("finds the Options row by the check's words", () => {
        for (const w of ["chiffrement", "débogage", "root"]) expect(fr["options.keywords.security"]).toContain(w);
        for (const w of ["encryption", "debugging", "root"]) expect(en["options.keywords.security"]).toContain(w);
    });
});
