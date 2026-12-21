// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

// The suite's Owl stub renders nothing: this file mounts the page on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<h1 class="heading-stub" t-esc="props.title"/>`;
    }
    return { HeadingComponent };
});
const app = vi.hoisted(() => ({ listeners: new Map<string, () => void>() }));
vi.mock("@capacitor/app", () => ({
    App: {
        addListener: vi.fn(async (name: string, fn: () => void) => {
            app.listeners.set(name, fn);
            return { remove: vi.fn(async () => { app.listeners.delete(name); }) };
        }),
    },
}));
const geo = vi.hoisted(() => ({ requestPermissions: vi.fn() }));
vi.mock("@capacitor/geolocation", () => ({ Geolocation: geo }));

import { mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import {
    buildNetworkFindings,
    caLabel,
    NETWORK_FINDING_IDS,
    proxyLabel,
    SYNC_OPTIONS_ROUTE,
} from "../components/options/security/network_check";
import type { NetworkFinding } from "../components/options/security/network_check";
import { OptionsSecurityNetworkComponent } from "../components/options/security/options_security_network_component";
import {
    SECURITY_NETWORK_ROUTE,
    SECURITY_ROUTE,
    SECURITY_TOOLS,
} from "../components/options/security/options_security_component";
import type { NetworkCheck, WifiSecurity } from "../plugins/securityPlugin";
import { ALLOW_HTTP_KEY } from "../services/odoo/httpPolicy";
import { FEATURE_TREE, type FeatureNode } from "../data/featureCatalog";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { t } from "../i18n";

const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

const NOW = new Date(Date.UTC(2026, 5, 15, 12));
const ROUTES = readFileSync("src/js/routes.ts", "utf8");
const DAY = 86_400_000;

/** A phone on a WPA3 network, private DNS on, nothing added: every line OK. */
function check(over: Partial<NetworkCheck> = {}): NetworkCheck {
    return {
        sdk: 34,
        wifi: { connected: true, security: "sae", source: "connection", needsPermission: false, locationOff: null },
        privateDns: { supported: true, mode: "opportunistic", specifier: null, active: true, serverName: null },
        vpn: false,
        proxy: { set: false, host: null, port: null, pac: null },
        userCas: { readable: true, certs: [] },
        app: { cleartext: false, trustsUserCa: false },
        ...over,
    };
}

const tr = (key: string, params?: Record<string, string>) => t(key, params);
const build = (c: NetworkCheck, http = false) => buildNetworkFindings(c, http, NOW, tr);
const find = (fs: NetworkFinding[], id: string) => fs.find((f) => f.id === id)!;
const wifiOf = (w: Partial<NetworkCheck["wifi"]>, over: Partial<NetworkCheck> = {}) =>
    find(build(check({ wifi: { ...check().wifi, ...w }, ...over })), "wifi");
const dnsOf = (p: Partial<NetworkCheck["privateDns"]>, over: Partial<NetworkCheck> = {}) =>
    find(build(check({ privateDns: { ...check().privateDns, ...p }, ...over })), "private_dns");

describe("buildNetworkFindings", () => {
    it("gives every finding in order, all OK on a safe network", () => {
        const fs = build(check());
        expect(fs.map((f) => f.id)).toEqual(NETWORK_FINDING_IDS);
        expect(fs.filter((f) => f.status !== "ok").map((f) => f.id)).toEqual([]);
    });

    it("reads every null as unknown, never as OK", () => {
        const fs = build(check({
            wifi: { connected: true, security: null, source: null, needsPermission: false, locationOff: null },
            privateDns: { supported: true, mode: null, specifier: null, active: null, serverName: null },
            vpn: null,
            proxy: { set: null, host: null, port: null, pac: null },
            userCas: { readable: false, certs: [] },
            app: { cleartext: null, trustsUserCa: false },
        }));
        expect(fs.filter((f) => f.status !== "unknown").map((f) => f.id)).toEqual([]);
    });

    it("sends an open, WEP or WPA Wi-Fi to the Wi-Fi settings", () => {
        for (const s of ["open", "wep", "wpa"] as WifiSecurity[]) {
            expect(wifiOf({ security: s }), s).toMatchObject({
                status: "fix", textKey: `security.network.wifi.${s}`, fix: { screen: "wifi" },
            });
        }
        expect(wifiOf({ security: "open" }, { vpn: true })).toMatchObject({ status: "ok", textKey: "security.network.wifi.open_vpn" });
    });

    it("reads the encrypted types as OK, each with its own text", () => {
        for (const s of ["owe", "psk", "sae", "enterprise", "wapi", "dpp"] as WifiSecurity[]) {
            expect(wifiOf({ security: s }), s).toMatchObject({ status: "ok", textKey: `security.network.wifi.${s}` });
        }
        expect(wifiOf({ connected: false, security: null }).status).toBe("ok");
    });

    it("below Android 12, asks for location, or to turn it on, to read the type", () => {
        const need = wifiOf({ security: null, needsPermission: true });
        expect(need).toMatchObject({ status: "unknown", grant: "location" });
        expect(need.fix).toBeUndefined();
        expect(wifiOf({ security: null, locationOff: true })).toMatchObject({ status: "unknown", fix: { screen: "location" } });
        const none = wifiOf({ security: null, locationOff: false });
        expect(none).toMatchObject({ status: "unknown", textKey: "security.network.wifi.unknown" });
        expect(none.grant).toBeUndefined();
    });

    it("offers the VPN settings on an active VPN, which stays OK", () => {
        expect(find(build(check({ vpn: true })), "vpn")).toMatchObject({ status: "ok", verify: true, fix: { screen: "vpn" } });
        expect(find(build(check()), "vpn").fix).toBeUndefined();
    });

    it("tells private DNS in use from queries sent in clear", () => {
        expect(dnsOf({ mode: "hostname", serverName: "dns.example.org" })).toMatchObject({
            status: "ok", textKey: "security.network.private_dns.strict", textParams: { host: "dns.example.org" },
        });
        expect(dnsOf({}).textKey).toBe("security.network.private_dns.auto_active");
        const cases: Array<[NetworkCheck["privateDns"]["mode"], string]> = [
            ["off", "off"], ["opportunistic", "auto_inactive"], ["hostname", "strict_inactive"], [null, "inactive"],
        ];
        for (const [mode, key] of cases) {
            expect(dnsOf({ mode, active: false, specifier: "dns.example.org" }), String(mode)).toMatchObject({
                status: "fix", textKey: `security.network.private_dns.${key}`, fix: { screen: "private_dns" },
            });
        }
        expect(dnsOf({ mode: "off", active: false }, { vpn: true })).toMatchObject({ status: "ok", textKey: "security.network.private_dns.vpn" });
    });

    it("below Android 9, says there is no private DNS, with nothing to open", () => {
        const old = dnsOf({ supported: false, mode: null, active: null }, { sdk: 27 });
        expect(old).toMatchObject({ status: "fix", textKey: "security.network.private_dns.unsupported" });
        expect(old.fix).toBeUndefined();
        expect(dnsOf({ supported: false, active: null }, { sdk: 27, vpn: true }).status).toBe("ok");
    });

    it("names a proxy, by host and port or by its PAC file", () => {
        const p = find(build(check({ proxy: { set: true, host: "proxy.example.org", port: 3128, pac: null } })), "proxy");
        expect(p).toMatchObject({ status: "fix", textParams: { proxy: "proxy.example.org:3128" }, fix: { screen: "wifi" } });
        expect(proxyLabel({ set: true, host: null, port: null, pac: "http://wpad.example.org/proxy.pac" })).toBe("http://wpad.example.org/proxy.pac");
        expect(proxyLabel({ set: true, host: "proxy.example.org", port: null, pac: null })).toBe("proxy.example.org");
    });

    it("lists the user's certificate authorities, with their expiry, and says whether this build trusts them", () => {
        const certs = [
            { subject: "Autorité d'essai", notAfter: NOW.getTime() + 30 * DAY },
            { subject: null, notAfter: NOW.getTime() - DAY },
        ];
        const u = find(build(check({ userCas: { readable: true, certs } })), "user_cas");
        expect(u).toMatchObject({ status: "fix", textKey: "security.network.user_cas.some", fix: { screen: "user_credentials" } });
        expect(u.textParams).toMatchObject({ count: 2 });
        const text = t(u.textKey, u.textParams as Record<string, string>);
        expect(text).toContain(t("security.network.user_cas.valid", { subject: "Autorité d'essai", date: "2026-07-15" }));
        expect(text).toContain(t("security.network.user_cas.expired", { subject: t("security.network.user_cas.no_subject"), date: "2026-06-14" }));
        const bench = find(build(check({ userCas: { readable: true, certs }, app: { cleartext: true, trustsUserCa: true } })), "user_cas");
        expect(bench.textKey).toBe("security.network.user_cas.some_trusted");
        expect(fr["security.network.user_cas.some"]).toContain("ne leur fait pas confiance");
        expect(caLabel({ subject: "X", notAfter: null }, NOW, tr)).toBe("X");
    });

    it("flags the cleartext and bench builds, the option on linking to the sync options", () => {
        const app = (cleartext: boolean | null, trustsUserCa: boolean, http = false) =>
            find(build(check({ app: { cleartext, trustsUserCa } }), http), "app");
        expect(app(false, false)).toMatchObject({ status: "ok", textKey: "security.network.app.default" });
        expect(app(false, false, true).status).toBe("ok");
        const lan = app(true, false);
        expect(lan).toMatchObject({ status: "fix", textKey: "security.network.app.cleartext" });
        expect(lan.fix).toBeUndefined();
        expect(app(true, false, true)).toMatchObject({
            status: "fix", textKey: "security.network.app.cleartext_http_on", link: { url: SYNC_OPTIONS_ROUTE },
        });
        expect(app(true, true)).toMatchObject({ status: "fix", textKey: "security.network.app.bench" });
        expect(app(null, false).status).toBe("unknown");
    });
});

describe("network check texts", () => {
    const keys = [
        "security.network.title", "security.network.intro", "security.network.native_only",
        "security.network.reading", "security.network.failed", "security.tools.network",
        "security.finding.grant_location", "security.finding.grant_failed", "security.score",
        "security.finding.fix", "security.finding.verify", "security.finding.fix_failed",
        "security.network.user_cas.no_subject", "security.network.user_cas.valid", "security.network.user_cas.expired",
        ...NETWORK_FINDING_IDS.map((id) => `security.network.${id}.title`),
    ];

    /** Every text key buildNetworkFindings can give, from a spread of phones. */
    function producedKeys(): Set<string> {
        const out = new Set<string>();
        const securities: Array<WifiSecurity | null> = ["open", "owe", "wep", "wpa", "psk", "sae", "enterprise", "wapi", "dpp", null];
        const modes: Array<NetworkCheck["privateDns"]["mode"]> = ["off", "opportunistic", "hostname", null];
        for (const security of securities) for (const vpn of [true, false, null]) for (const b of [true, false, null]) {
            for (const mode of modes) for (const supported of [true, false]) {
                const fs = build(check({
                    wifi: { connected: b !== null, security, source: null, needsPermission: b === true, locationOff: b },
                    privateDns: { supported, mode, specifier: "dns.example.org", active: b, serverName: b ? "dns.example.org" : null },
                    vpn,
                    proxy: { set: b, host: b ? "proxy.example.org" : null, port: null, pac: null },
                    userCas: { readable: b !== null, certs: b ? [{ subject: "A", notAfter: 0 }] : [] },
                    app: { cleartext: b, trustsUserCa: vpn === true },
                }), vpn === false);
                for (const f of fs) { out.add(f.textKey); if (f.link) out.add(f.link.labelKey); }
            }
        }
        return out;
    }

    it.each([["fr", fr], ["en", en]] as const)("every text the page builds exists in %s", (_lang, dict) => {
        const produced = producedKeys();
        expect(produced.size).toBeGreaterThan(30);
        for (const key of [...keys, ...produced]) expect(dict[key]?.trim(), key).toBeTruthy();
    });

    it("names the http option as the sync options do", () => {
        expect(fr["security.network.app.cleartext"]).toContain(`« ${fr["sync.allow_http"]} »`);
        expect(en["security.network.app.cleartext"]).toContain(`« ${en["sync.allow_http"]} »`);
    });
});

// ── The page ─────────────────────────────────────────────────────────────────

let sec: { getNetworkCheck: ReturnType<typeof vi.fn>; openSettings: ReturnType<typeof vi.fn> };
let host: HTMLElement;
let owlApp: { destroy(): void } | null = null;
let urls: string[];

async function mountPage(native = true): Promise<void> {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(native);
    const eventBus = new EventTarget();
    eventBus.addEventListener("routernav", (e) => urls.push((e as CustomEvent).detail.url));
    const c: any = await mount(OptionsSecurityNetworkComponent as any, host, { props: {}, env: { eventBus } } as any);
    owlApp = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

const text = (el: Element | null) => el!.textContent!.replace(/\s+/g, " ").trim();
const card = (id: string) => host.querySelector<HTMLElement>(`[data-finding="${id}"]`)!;

beforeEach(() => {
    sec = {
        getNetworkCheck: vi.fn(async () => check({
            sdk: 29,
            wifi: { connected: true, security: null, source: null, needsPermission: true, locationOff: null },
            vpn: true,
            proxy: { set: true, host: "proxy.example.org", port: 8080, pac: null },
        })),
        openSettings: vi.fn(async () => undefined),
    };
    __setPluginMock("SecurityPlugin", sec);
    geo.requestPermissions.mockReset();
    urls = [];
    app.listeners.clear();
    localStorage.removeItem(ALLOW_HTTP_KEY);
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

describe("OptionsSecurityNetworkComponent", () => {
    it("shows one card per finding with its status word, and the score", async () => {
        await mountPage();
        expect([...host.querySelectorAll<HTMLElement>("[data-finding]")].map((c) => c.dataset.finding)).toEqual(NETWORK_FINDING_IDS);
        expect(host.querySelector("#options-security-network-component")).not.toBeNull();
        expect(text(card("wifi").querySelector("h2"))).toBe(t("security.network.wifi.title"));
        expect(text(card("proxy").querySelector(".security__status"))).toBe(`⚠${t("security.status.fix")}`);
        expect(text(card("proxy").querySelector(".security__finding-text"))).toContain("proxy.example.org:8080");
        const score = t("security.score", { ok: 4, fix: 1, unknown: 1 });
        expect(text(host.querySelector(".security__score"))).toBe(score);
        expect(text(host.querySelector('[role="status"]'))).toBe(score);
    });

    it("offers « Vérifier » on the active VPN, and « Corriger » on the proxy", async () => {
        await mountPage();
        const fixes = [...host.querySelectorAll<HTMLElement>("[data-fix]")];
        expect(fixes.map((b) => b.dataset.fix)).toEqual(["vpn", "proxy"]);
        expect(text(fixes[0])).toBe(`${t("security.finding.verify")} : ${t("security.network.vpn.title")} ›`);
        expect(text(fixes[1])).toBe(`${t("security.finding.fix")} : ${t("security.network.proxy.title")} ›`);
        fixes[1].click();
        await settle();
        expect(sec.openSettings).toHaveBeenCalledWith({ screen: "wifi" });
    });

    it("asks for location from the Wi-Fi line, then reads again", async () => {
        await mountPage();
        const b = host.querySelector<HTMLElement>('[data-grant="wifi"]')!;
        expect(text(b)).toBe(`${t("security.finding.grant_location")} : ${t("security.network.wifi.title")} ›`);
        geo.requestPermissions.mockResolvedValue({ location: "granted", coarseLocation: "granted" });
        sec.getNetworkCheck.mockResolvedValue(check({ sdk: 29 }));
        b.click();
        await settle();
        expect(geo.requestPermissions).toHaveBeenCalledTimes(1);
        expect(card("wifi").dataset.status).toBe("ok");
        expect(host.querySelector("[data-grant]")).toBeNull();
    });

    it("says under the button when location is refused", async () => {
        await mountPage();
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        geo.requestPermissions.mockRejectedValue(new Error("Location services are not enabled"));
        host.querySelector<HTMLElement>('[data-grant="wifi"]')!.click();
        await settle();
        const failed = t("security.finding.grant_failed");
        expect(text(card("wifi").querySelector(".guide__error"))).toBe(failed);
        expect(text(host.querySelector('[role="status"]'))).toBe(failed);
        expect(sec.getNetworkCheck).toHaveBeenCalledTimes(1);
    });

    it("links the cleartext build's line to the sync options while « Autoriser http » is on", async () => {
        localStorage.setItem(ALLOW_HTTP_KEY, "true");
        sec.getNetworkCheck.mockResolvedValue(check({ app: { cleartext: true, trustsUserCa: false } }));
        await mountPage();
        host.querySelector<HTMLButtonElement>('[data-link="app"]')!.click();
        expect(urls).toEqual([SYNC_OPTIONS_ROUTE]);
    });

    it("says a failed read, and reads nothing off Android", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        sec.getNetworkCheck.mockRejectedValue(new Error("x"));
        await mountPage();
        expect(text(host.querySelector(".security__failed"))).toBe(t("security.network.failed"));
        owlApp!.destroy();
        owlApp = null;
        sec.getNetworkCheck.mockClear();
        await mountPage(false);
        expect(sec.getNetworkCheck).not.toHaveBeenCalled();
        expect(text(host.querySelector(".security__native-only"))).toBe(t("security.network.native_only"));
    });

    it("reads again at each App resume", async () => {
        await mountPage();
        sec.getNetworkCheck.mockResolvedValue(check());
        app.listeners.get("resume")!();
        await settle();
        expect(host.querySelector("[data-fix]")).toBeNull();
    });

    it("leads back to Options and to Sécurité", () => {
        const c = new (OptionsSecurityNetworkComponent as any)();
        expect(c.breadcrumbs).toEqual([
            { label: t("options.title"), url: "/options" },
            { label: t("security.title"), url: SECURITY_ROUTE },
        ]);
    });
});

describe("network check wiring", () => {
    it("lists the check among the tools and routes it before /options", () => {
        expect(SECURITY_TOOLS.find((tool) => tool.id === "network")).toMatchObject({
            url: SECURITY_NETWORK_ROUTE, titleKey: "security.network.title", textKey: "security.tools.network",
        });
        const at = ROUTES.indexOf(`{ pathname: "${SECURITY_NETWORK_ROUTE}", component: OptionsSecurityNetworkComponent }`);
        expect(at).toBeGreaterThan(0);
        expect(at).toBeLessThan(ROUTES.indexOf('{ pathname: "/options", '));
    });

    it("lists the check in the catalog", () => {
        const walk = (ns: FeatureNode[], id: string): FeatureNode | undefined =>
            ns.map((n) => (n.id === id ? n : walk(n.children ?? [], id))).find(Boolean);
        const node = walk(FEATURE_TREE, "security.network")!;
        expect(node.files).toContain("src/components/options/security/network_check.ts");
        expect(node.files).toContain("android/app/src/main/java/ca/erplibre/home/NetworkSecurityReader.java");
        expect(node.demo).toEqual({ kind: "route", url: SECURITY_NETWORK_ROUTE });
    });

    it("finds the Options row by the check's words", () => {
        for (const w of ["vpn", "dns", "proxy", "certificat"]) expect(fr["options.keywords.security"]).toContain(w);
        for (const w of ["vpn", "dns", "proxy", "certificate"]) expect(en["options.keywords.security"]).toContain(w);
    });
});
