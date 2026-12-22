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
const browser = vi.hoisted(() => ({ open: vi.fn(async (_url: string) => undefined) }));
vi.mock("../services/openInBrowser", () => ({ openInBrowser: browser.open }));

import { mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import {
    addressScope,
    buildServerFindings,
    channelUsable,
    deviceRevokeUrl,
    hostCovered,
    hstsMaxAge,
    listsDevices,
    odooUtcToIso,
    offInternet,
    pairLoginRoute,
    PROBE_TIMEOUT_MS,
    probeServer,
    readPairedDevices,
    serverEntries,
} from "../components/options/security/server_check";
import type { ServerFinding } from "../components/options/security/server_check";
import { SYNC_OPTIONS_ROUTE } from "../components/options/security/network_check";
import {
    OptionsSecurityServersComponent,
    SERVERS_OPTIONS_ROUTE,
} from "../components/options/security/options_security_servers_component";
import {
    SECURITY_ROUTE,
    SECURITY_SERVERS_ROUTE,
    SECURITY_TOOLS,
} from "../components/options/security/options_security_component";
import type { ProbeCertificate, ServerProbe } from "../plugins/securityPlugin";
import type { Application } from "../models/application";
import { PASSWORD_MODE } from "../models/application";
import { FEATURE_TREE, type FeatureNode } from "../data/featureCatalog";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { t } from "../i18n";

const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

const DAY = 86_400_000;
const NOW = new Date(Date.UTC(2026, 5, 15, 12));
const ROUTES = readFileSync("src/js/routes.ts", "utf8");

/** A 90-day certificate issued 10 days ago by an invented authority. */
function leaf(over: Partial<ProbeCertificate> = {}): ProbeCertificate {
    return {
        subject: "odoo.example.org",
        issuer: "Essai R1 (Autorité d'exemple)",
        notBefore: NOW.getTime() - 10 * DAY,
        notAfter: NOW.getTime() + 80 * DAY,
        selfSigned: false,
        sha256: "ab12",
        ...over,
    };
}

/** A well-run https server: every line OK. */
function probe(over: Partial<ServerProbe> = {}, tls: Partial<NonNullable<ServerProbe["tls"]>> = {}): ServerProbe {
    return {
        scheme: "https",
        host: "odoo.example.org",
        port: 443,
        addresses: ["203.0.113.10"],
        tls: {
            protocol: "TLSv1.3",
            cipher: "TLS_AES_128_GCM_SHA256",
            trusted: true,
            trustError: null,
            hostnameMatch: true,
            chain: [leaf()],
            san: ["odoo.example.org"],
            ...tls,
        },
        http: { status: 200, headers: { "strict-transport-security": "max-age=31536000", server: "nginx" } },
        httpError: null,
        ...over,
    };
}

const find = (fs: ServerFinding[], id: string) => fs.find((f) => f.id === id)!;
const build = (p: ServerProbe) => buildServerFindings(p, NOW);

describe("addressScope", () => {
    it.each([
        ["127.0.0.1", "loopback"],
        ["10.1.2.3", "private"],
        ["172.16.0.1", "private"],
        ["172.31.255.255", "private"],
        ["172.32.0.1", "public"],
        ["192.168.0.10", "private"],
        ["100.64.0.1", "private"],
        ["100.128.0.1", "public"],
        ["169.254.1.1", "link_local"],
        ["203.0.113.10", "public"],
        ["::1", "loopback"],
        ["fd12:3456::1", "private"],
        ["fe80::1%wlan0", "link_local"],
        ["2001:db8::1", "public"],
        ["::ffff:192.168.1.2", "private"],
    ])("%s is %s", (ip, scope) => {
        expect(addressScope(ip)).toBe(scope);
    });

    it("reads no scope from a name or a malformed address", () => {
        expect(addressScope("odoo.example.org")).toBeNull();
        expect(addressScope("300.1.1.1")).toBeNull();
        expect(offInternet([])).toBeNull();
        expect(offInternet(["192.168.1.2", "fd00::2"])).toBe(true);
        expect(offInternet(["192.168.1.2", "203.0.113.10"])).toBe(false);
    });
});

describe("hostCovered and hstsMaxAge", () => {
    it("matches a name, letter case aside, and a wildcard for one first label only", () => {
        expect(hostCovered("Odoo.Example.org", ["odoo.example.org"])).toBe(true);
        expect(hostCovered("a.example.org", ["*.example.org"])).toBe(true);
        expect(hostCovered("example.org", ["*.example.org"])).toBe(false);
        expect(hostCovered("a.b.example.org", ["*.example.org"])).toBe(false);
        expect(hostCovered("192.0.2.10", ["192.0.2.10"])).toBe(true);
        expect(hostCovered("192.0.2.10", ["*.0.2.10"])).toBe(false);
        expect(hostCovered("odoo.example.org", [])).toBe(false);
    });

    it("reads max-age among the directives", () => {
        expect(hstsMaxAge("max-age=31536000; includeSubDomains")).toBe(31536000);
        expect(hstsMaxAge("includeSubDomains; MAX-AGE=\"600\"")).toBe(600);
        expect(hstsMaxAge("max-age=0")).toBe(0);
        expect(hstsMaxAge("includeSubDomains")).toBeNull();
        expect(hstsMaxAge("max-age=soon")).toBeNull();
    });
});

describe("buildServerFindings", () => {
    it("gives every https finding in order, all OK on a well-run server", () => {
        const fs = build(probe());
        expect(fs.map((f) => f.id)).toEqual(["transport", "trust", "hostname", "validity", "protocol", "hsts", "software"]);
        expect(fs.every((f) => f.status === "ok")).toBe(true);
        expect(find(fs, "validity").textParams).toEqual({ date: "2026-09-03", days: 80 });
        expect(find(fs, "hsts").textParams).toEqual({ days: 365 });
        expect(find(fs, "software").textKey).toBe("security.servers.software.name");
    });

    it("words http by where its addresses lead, and links to the sync options", () => {
        const http = (addresses: string[]) => find(build(probe({ scheme: "http", port: 80, tls: null, addresses })), "transport");
        expect(http(["192.168.1.20"])).toMatchObject({ status: "fix", textKey: "security.servers.transport.http_lan" });
        expect(http(["203.0.113.10"])).toMatchObject({
            status: "fix",
            textKey: "security.servers.transport.http_public",
            textParams: { addresses: "203.0.113.10" },
            link: { url: SYNC_OPTIONS_ROUTE },
        });
        expect(http([]).status).toBe("unknown");
        expect(build(probe({ scheme: "http", tls: null })).map((f) => f.id)).toEqual(["transport", "software"]);
    });

    it("tells a self-signed certificate from one Android refuses otherwise", () => {
        const refused = { trusted: false, hostnameMatch: null, protocol: null, cipher: null };
        const self = build(probe({ http: null, httpError: "untrusted" }, { ...refused, chain: [leaf({ selfSigned: true })] }));
        expect(find(self, "trust")).toMatchObject({ status: "fix", textKey: "security.servers.trust.self_signed" });
        expect(find(self, "protocol").status).toBe("unknown");
        expect(find(self, "hsts")).toMatchObject({ status: "unknown", textKey: "security.servers.unread.untrusted" });
        const other = build(probe({ http: null, httpError: "untrusted" }, refused));
        expect(find(other, "trust")).toMatchObject({ status: "fix", textKey: "security.servers.trust.refused" });
        // Without Android's verdict, the names of the certificate decide
        expect(find(other, "hostname").status).toBe("ok");
        expect(find(build(probe({}, { chain: [] })), "trust").status).toBe("unknown");
    });

    it("leaves unknown a chain the trust accepted before the handshake failed", () => {
        const failed = build(probe({ http: null, httpError: "handshake_failed" },
            { trusted: null, hostnameMatch: null, protocol: null, cipher: null }));
        expect(find(failed, "trust")).toMatchObject({
            status: "unknown", textKey: "security.servers.trust.handshake", textParams: { issuer: "Essai R1 (Autorité d'exemple)" },
        });
        expect(find(failed, "hsts")).toMatchObject({ status: "unknown", textKey: "security.servers.unread.handshake_failed" });
        expect(failed.some((f) => f.textKey === "security.servers.trust.refused")).toBe(false);
        expect(channelUsable(probe({}, { trusted: null }))).toBe(false);
    });

    it("says which names the certificate covers when the host is not one", () => {
        const fs = build(probe({ http: null, httpError: "hostname" }, { hostnameMatch: false, san: ["autre.example.org", "*.example.net"] }));
        expect(find(fs, "hostname")).toMatchObject({
            status: "fix",
            textKey: "security.servers.hostname.mismatch",
            textParams: { host: "odoo.example.org", names: "autre.example.org, *.example.net" },
        });
        const none = build(probe({}, { hostnameMatch: null, san: [] }));
        expect(find(none, "hostname").status).toBe("unknown");
        expect(find(build(probe({}, { hostnameMatch: false, san: [] })), "hostname").textKey).toBe("security.servers.hostname.no_names");
    });

    it("flags an expired, a future and a late certificate", () => {
        const at = (l: Partial<ProbeCertificate>) => find(build(probe({}, { chain: [leaf(l)] })), "validity");
        expect(at({ notAfter: NOW.getTime() - DAY })).toMatchObject({ status: "fix", textKey: "security.servers.validity.expired" });
        expect(at({ notBefore: NOW.getTime() + DAY })).toMatchObject({ status: "fix", textKey: "security.servers.validity.not_yet" });
        // 90 days long, 29 left: less than a third
        expect(at({ notBefore: NOW.getTime() - 61 * DAY, notAfter: NOW.getTime() + 29 * DAY })).toMatchObject({
            status: "fix", textKey: "security.servers.validity.late", textParams: { days: 29 },
        });
        expect(at({ notBefore: NOW.getTime() - 59 * DAY, notAfter: NOW.getTime() + 31 * DAY }).status).toBe("ok");
    });

    it("holds a long certificate to a month's notice, not to a third of its lifetime", () => {
        const at = (l: Partial<ProbeCertificate>) => find(build(probe({}, { chain: [leaf(l)] })), "validity");
        // 397 days long, 120 left: less than a third, but four months to go
        expect(at({ notBefore: NOW.getTime() - 277 * DAY, notAfter: NOW.getTime() + 120 * DAY }).status).toBe("ok");
        // 200 days long, 60 left
        expect(at({ notBefore: NOW.getTime() - 140 * DAY, notAfter: NOW.getTime() + 60 * DAY }).status).toBe("ok");
        // 397 days long, 20 left
        expect(at({ notBefore: NOW.getTime() - 377 * DAY, notAfter: NOW.getTime() + 20 * DAY })).toMatchObject({
            status: "fix", textKey: "security.servers.validity.soon", textParams: { days: 20 },
        });
        // 100 days is still short: the third applies
        expect(at({ notBefore: NOW.getTime() - 70 * DAY, notAfter: NOW.getTime() + 30 * DAY }).textKey).toBe("security.servers.validity.late");
    });

    it("flags an old TLS, a missing or void HSTS and a version in the headers", () => {
        expect(find(build(probe({}, { protocol: "TLSv1.1" })), "protocol")).toMatchObject({ status: "fix", textParams: { protocol: "TLSv1.1" } });
        const headers = (h: Record<string, string>) => build(probe({ http: { status: 200, headers: h } }));
        expect(find(headers({}), "hsts").textKey).toBe("security.servers.hsts.none");
        expect(find(headers({}), "software").textKey).toBe("security.servers.software.none");
        expect(find(headers({ "strict-transport-security": "max-age=0" }), "hsts").textKey).toBe("security.servers.hsts.zero");
        expect(find(headers({ "strict-transport-security": "preload" }), "hsts")).toMatchObject({
            status: "fix", textKey: "security.servers.hsts.invalid", textParams: { value: "preload" },
        });
        expect(find(headers({ server: "nginx/1.0.0", "x-powered-by": "Exemple" }), "software")).toMatchObject({
            status: "fix", textKey: "security.servers.software.version", textParams: { value: "nginx/1.0.0 · Exemple" },
        });
        expect(find(build(probe({ http: null, httpError: "timeout" })), "software").textKey).toBe("security.servers.unread.timeout");
    });

    it("lets the app send a key over trusted https that covers the host, or http", () => {
        expect(channelUsable(probe())).toBe(true);
        expect(channelUsable(probe({}, { trusted: false }))).toBe(false);
        expect(channelUsable(probe({}, { hostnameMatch: false }))).toBe(false);
        expect(channelUsable(probe({ scheme: "http", tls: null }))).toBe(true);
    });
});

describe("server check texts", () => {
    /** Every text key buildServerFindings can give, from a spread of probes. */
    function producedKeys(): Set<string> {
        const out = new Set<string>();
        const certs = [leaf(), leaf({ selfSigned: true }), leaf({ notAfter: 0 }), leaf({ notBefore: NOW.getTime() + DAY }),
            leaf({ notBefore: NOW.getTime() - 80 * DAY, notAfter: NOW.getTime() + DAY }),
            leaf({ notBefore: NOW.getTime() - 380 * DAY, notAfter: NOW.getTime() + DAY })];
        const heads: Record<string, string>[] = [{}, { "strict-transport-security": "max-age=0", server: "x/1" }, { "strict-transport-security": "y", server: "x" },
            { "strict-transport-security": "max-age=9" }];
        for (const chain of [[], ...certs.map((c) => [c])]) for (const trusted of [true, false, null]) {
            for (const match of [true, false, null]) for (const san of [[], ["odoo.example.org"], ["x.example.net"]]) {
                for (const protocol of ["TLSv1.2", "TLSv1", null]) for (const headers of heads) {
                    for (const httpError of ["untrusted", "hostname", "handshake_failed", "timeout", "read_failed"] as const) {
                        const http = httpError === "read_failed" && headers === heads[0] ? null : { status: 200, headers };
                        for (const p of [
                            probe({ http, httpError: http ? null : httpError }, { chain, trusted, hostnameMatch: match, san, protocol }),
                            probe({ scheme: "http", tls: null, addresses: san.length ? ["10.0.0.2"] : chain.length ? ["203.0.113.1"] : [] }),
                        ]) {
                            for (const f of build(p)) { out.add(f.textKey); if (f.link) out.add(f.link.labelKey); }
                        }
                    }
                }
            }
        }
        return out;
    }

    const PAGE_KEYS = [
        "security.tools.servers", "security.servers.title", "security.servers.intro", "security.servers.native_only",
        "security.servers.reading", "security.servers.failed", "security.servers.none", "security.servers.open_list",
        "security.servers.accounts", "security.servers.odoo_version", "security.servers.check", "security.servers.check_again",
        "security.servers.checking", "security.servers.live.checking", "security.servers.live.done",
        ...["bad_url", "unresolved", "unreachable", "timeout", "tls_failed", "probe_failed"].map((c) => `security.servers.error.${c}`),
        ...["transport", "trust", "hostname", "validity", "protocol", "hsts", "software"].map((id) => `security.servers.${id}.title`),
        ...["title", "unpaired", "pair", "skipped", "reading", "failed", "none", "unnamed", "this_phone", "revoke", "open_failed",
            "last_activity", "never"].map((k) => `security.servers.devices.${k}`),
    ];

    it.each([["fr", fr], ["en", en]] as const)("every text the page builds exists in %s", (_lang, dict) => {
        const produced = producedKeys();
        expect(produced.size).toBeGreaterThan(25);
        for (const key of [...PAGE_KEYS, ...produced]) expect(dict[key]?.trim(), key).toBeTruthy();
    });
});

// ── Servers, probe and devices ───────────────────────────────────────────────

function application(over: Partial<Application> = {}): Application {
    return {
        ...PASSWORD_MODE,
        url: "https://odoo.example.org",
        username: "demo",
        password: "",
        database: "exemple",
        odooVersion: "18.0",
        autoSync: true,
        pollIntervalMinutes: 5,
        ntfyUrl: "",
        ntfyTopic: "",
        ntfyToken: "",
        ...over,
    };
}

const PAIRED = { authMode: "apikey" as const, uid: 7, apiKey: "cle-inventee", deviceUuid: "uuid-ici" };

describe("serverEntries, devices", () => {
    it("groups the applications by server, however its URL is spelled", () => {
        const entries = serverEntries([
            application({ url: "odoo.example.org/" }),
            application({ url: "HTTPS://Odoo.Example.org", username: "autre" }),
            application({ url: "http://192.168.1.20:8069" }),
            application({ url: " " }),
        ]);
        expect(entries.map((e) => [e.url, e.host, e.apps.length])).toEqual([
            ["https://odoo.example.org", "odoo.example.org", 2],
            ["http://192.168.1.20:8069", "192.168.1.20:8069", 1],
        ]);
    });

    it("lists devices for a paired account only, and opens each on its Odoo page", () => {
        expect(listsDevices(application(PAIRED))).toBe(true);
        expect(listsDevices(application())).toBe(false);
        expect(listsDevices(application({ ...PAIRED, database: "" }))).toBe(false);
        expect(deviceRevokeUrl("odoo.example.org/", 12)).toBe(
            "https://odoo.example.org/odoo/action-erplibre_mobile_pairing.action_erplibre_mobile_device/12");
        expect(odooUtcToIso("2026-06-15 10:00:00")).toBe("2026-06-15T10:00:00Z");
        expect(odooUtcToIso(false)).toBeNull();
    });

    it("reads the account's own active devices with its key and marks this phone", async () => {
        const rpc = { searchRead: vi.fn(async () => [
            { id: 3, name: "Téléphone A", phone_model: "Modèle X", last_activity: "2026-06-15 10:00:00", device_uuid: "uuid-ici" },
            { id: 4, name: false, phone_model: false, last_activity: false, device_uuid: "autre" },
        ]) };
        const devices = await readPairedDevices(rpc as any, application(PAIRED));
        const [creds, model, domain] = (rpc.searchRead.mock.calls[0] as unknown) as [any, string, any[]];
        expect(model).toBe("erplibre.mobile.device");
        expect(domain).toEqual([["user_id", "=", 7], ["state", "=", "active"]]);
        expect(creds).toMatchObject({ authMode: "apikey", key: { uid: 7, key: "cle-inventee" } });
        expect(devices).toEqual([
            { id: 3, name: "Téléphone A", model: "Modèle X", lastActivity: "2026-06-15T10:00:00Z", current: true },
            { id: 4, name: "", model: "", lastActivity: null, current: false },
        ]);
    });
});

describe("probeServer", () => {
    afterEach(() => {
        __clearPluginMocks();
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("asks the phone with its timeout, and gives the codes it rejects with", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const sec = { probeServer: vi.fn(async () => probe()) };
        __setPluginMock("SecurityPlugin", sec);
        expect(await probeServer("https://odoo.example.org")).toEqual(probe());
        expect(sec.probeServer).toHaveBeenCalledWith({ url: "https://odoo.example.org", timeoutMs: PROBE_TIMEOUT_MS });
        sec.probeServer.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "unresolved" }));
        expect(await probeServer("https://odoo.example.org")).toBe("unresolved");
        sec.probeServer.mockRejectedValueOnce(new Error("plugin missing"));
        expect(await probeServer("https://odoo.example.org")).toBe("probe_failed");
    });

    it("gives timeout when the phone never answers", async () => {
        vi.useFakeTimers();
        __setPluginMock("SecurityPlugin", { probeServer: () => new Promise(() => undefined) });
        const p = probeServer("https://odoo.example.org", 1000);
        await vi.advanceTimersByTimeAsync(1000);
        expect(await p).toBe("timeout");
    });
});

// ── The page ─────────────────────────────────────────────────────────────────

let sec: { probeServer: ReturnType<typeof vi.fn> };
let rpc: { searchRead: ReturnType<typeof vi.fn> };
let apps: Application[];
let host: HTMLElement;
let owlApp: { destroy(): void } | null = null;
let urls: string[];

async function mountPage(native = true, extra: Record<string, unknown> = {}): Promise<void> {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(native);
    const eventBus = new EventTarget();
    eventBus.addEventListener("routernav", (e) => urls.push((e as CustomEvent).detail.url));
    const env = { eventBus, appService: { getApps: vi.fn(async () => apps) }, syncService: { rpc }, ...extra };
    const c: any = await mount(OptionsSecurityServersComponent as any, host, { props: {}, env } as any);
    owlApp = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

const text = (el: Element | null) => el!.textContent!.replace(/\s+/g, " ").trim();
const server = (h: string) => host.querySelector<HTMLElement>(`[data-server="${h}"]`)!;

/** probe() with the certificate's dates around the real clock, which the page reads. */
const liveProbe = () => probe({}, { chain: [leaf({ notBefore: Date.now() - 10 * DAY, notAfter: Date.now() + 80 * DAY })] });

beforeEach(() => {
    sec = { probeServer: vi.fn(async () => liveProbe()) };
    __setPluginMock("SecurityPlugin", sec);
    rpc = { searchRead: vi.fn(async () => [
        { id: 3, name: "Téléphone A", phone_model: "Modèle X", last_activity: false, device_uuid: "uuid-ici" },
    ]) };
    apps = [application(PAIRED), application({ url: "http://192.168.1.20:8069", username: "essai", odooVersion: "" })];
    browser.open.mockReset();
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

describe("OptionsSecurityServersComponent", () => {
    it("shows one card per server, and probes nothing before « Vérifier »", async () => {
        await mountPage();
        expect([...host.querySelectorAll<HTMLElement>("[data-server]")].map((s) => s.dataset.server))
            .toEqual(["odoo.example.org", "192.168.1.20:8069"]);
        expect(text(server("odoo.example.org").querySelector(".security__server-line"))).toBe(
            `https://odoo.example.org · ${t("security.servers.accounts", { users: "demo" })} · ${t("security.servers.odoo_version", { version: "18.0" })}`);
        const button = server("odoo.example.org").querySelector<HTMLElement>("[data-check]")!;
        expect(text(button)).toBe(`${t("security.servers.check")} : odoo.example.org ›`);
        expect(sec.probeServer).not.toHaveBeenCalled();
        expect(rpc.searchRead).not.toHaveBeenCalled();
    });

    it("lists the findings and the account's devices after « Vérifier »", async () => {
        await mountPage();
        server("odoo.example.org").querySelector<HTMLElement>("[data-check]")!.click();
        await settle();
        const s = server("odoo.example.org");
        expect([...s.querySelectorAll<HTMLElement>("[data-finding]")].map((c) => c.dataset.finding))
            .toEqual(["transport", "trust", "hostname", "validity", "protocol", "hsts", "software"]);
        const score = t("security.score", { ok: 7, fix: 0, unknown: 0 });
        expect(text(s.querySelector(".security__score"))).toBe(score);
        expect(text(host.querySelector('[role="status"]'))).toBe(t("security.servers.live.done", { host: "odoo.example.org", score }));
        expect(s.querySelector('[aria-labelledby="security-finding-s0-transport"]')).not.toBeNull();
        expect(text(s.querySelector("[data-check]"))).toBe(`${t("security.servers.check_again")} : odoo.example.org ›`);
        const device = s.querySelector<HTMLElement>('[data-device="3"]')!;
        expect(text(device.querySelector(".security__device-name"))).toBe(`Téléphone A · ${t("security.servers.devices.this_phone")}`);
        expect(text(device.querySelector(".security__device-line"))).toBe(`Modèle X · ${t("security.servers.devices.never")}`);
        device.querySelector<HTMLElement>("[data-revoke]")!.click();
        await settle();
        expect(browser.open).toHaveBeenCalledWith(deviceRevokeUrl("https://odoo.example.org", 3));
    });

    it("a probed https server is passed to the event log", async () => {
        const securityEvents = { serverProbed: vi.fn(async () => undefined) };
        await mountPage(true, { securityEvents });
        server("odoo.example.org").querySelector<HTMLElement>("[data-check]")!.click();
        await settle();
        expect(securityEvents.serverProbed).toHaveBeenCalledTimes(1);
        const [url, given] = securityEvents.serverProbed.mock.calls[0] as unknown as [string, ServerProbe];
        expect(url).toBe("https://odoo.example.org:443");
        expect(given.tls!.chain[0].sha256).toBe("ab12");
        sec.probeServer.mockResolvedValueOnce(probe({ scheme: "http", host: "192.168.1.20", port: 8069, tls: null }));
        server("192.168.1.20:8069").querySelector<HTMLElement>("[data-check]")!.click();
        await settle();
        expect(securityEvents.serverProbed).toHaveBeenCalledTimes(1);
    });

    it("checks a server without the event log", async () => {
        await mountPage();
        server("odoo.example.org").querySelector<HTMLElement>("[data-check]")!.click();
        await settle();
        expect(server("odoo.example.org").querySelectorAll("[data-finding]").length).toBe(7);
    });

    it("sends no key to a server whose certificate the app refuses", async () => {
        sec.probeServer.mockResolvedValue(probe({ http: null, httpError: "untrusted" }, { trusted: false, hostnameMatch: null }));
        await mountPage();
        server("odoo.example.org").querySelector<HTMLElement>("[data-check]")!.click();
        await settle();
        expect(rpc.searchRead).not.toHaveBeenCalled();
        expect(text(server("odoo.example.org").querySelector(".security__devices p"))).toBe(t("security.servers.devices.skipped"));
    });

    it("says an unpaired account, a failed read and a refused browser", async () => {
        apps = [application(), application({ ...PAIRED, username: "autre" })];
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        rpc.searchRead.mockRejectedValue(new Error("x"));
        await mountPage();
        server("odoo.example.org").querySelector<HTMLElement>("[data-check]")!.click();
        await settle();
        const blocks = [...server("odoo.example.org").querySelectorAll<HTMLElement>(".security__devices")];
        expect(blocks.map((b) => text(b.querySelector("p")))).toEqual([
            t("security.servers.devices.unpaired"), t("security.servers.devices.failed"),
        ]);
        // The unpaired account leads to the pairing by login, its server and user filled in
        expect(blocks[1].querySelector("[data-pair]")).toBeNull();
        const pair = blocks[0].querySelector<HTMLElement>("[data-pair]")!;
        expect(text(pair)).toBe(`${t("security.servers.devices.pair")} : demo ›`);
        pair.click();
        expect(urls).toEqual([pairLoginRoute(apps[0])]);
        expect(urls[0]).toBe("/applications/pair/login/https%3A%2F%2Fodoo.example.org/demo");
    });

    it("heads each server h2 and its findings and devices h3, for TalkBack's heading navigation", async () => {
        await mountPage();
        server("odoo.example.org").querySelector<HTMLElement>("[data-check]")!.click();
        await settle();
        const outline = [...host.querySelectorAll("h1, h2, h3")].map((h) => `${h.tagName} ${text(h)}`);
        const first = outline.indexOf("H2 odoo.example.org");
        const second = outline.indexOf("H2 192.168.1.20:8069");
        expect(first).toBeGreaterThanOrEqual(0);
        expect(second).toBeGreaterThan(first);
        const inside = outline.slice(first + 1, second);
        expect(inside.length).toBeGreaterThan(7);
        expect(inside.every((h) => h.startsWith("H3 "))).toBe(true);
        expect(inside).toContain(`H3 ${t("security.servers.trust.title")}`);
        expect(inside[inside.length - 1]).toBe(`H3 ${t("security.servers.devices.title", { user: "demo" })}`);
    });

    it("says why a probe failed, in the card and the live region", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        sec.probeServer.mockRejectedValue(Object.assign(new Error("x"), { code: "unreachable" }));
        await mountPage();
        server("192.168.1.20:8069").querySelector<HTMLElement>("[data-check]")!.click();
        await settle();
        const failed = t("security.servers.error.unreachable");
        expect(text(server("192.168.1.20:8069").querySelector(".security__server-error"))).toBe(failed);
        expect(text(host.querySelector('[role="status"]'))).toBe(failed);
        expect(server("192.168.1.20:8069").querySelector("[data-finding]")).toBeNull();
    });

    it("leads to Options › ERPLibre without a server, and reads nothing off Android", async () => {
        apps = [];
        await mountPage();
        expect(text(host.querySelector(".security__none"))).toBe(t("security.servers.none"));
        host.querySelector<HTMLElement>(".security__servers-open")!.click();
        expect(urls).toEqual([SERVERS_OPTIONS_ROUTE]);
        owlApp!.destroy();
        owlApp = null;
        await mountPage(false);
        expect(text(host.querySelector(".security__native-only"))).toBe(t("security.servers.native_only"));
        expect(host.querySelector("[data-server]")).toBeNull();
    });

    it("leads back to Options and to Sécurité", () => {
        const c = new (OptionsSecurityServersComponent as any)();
        expect(c.breadcrumbs).toEqual([
            { label: t("options.title"), url: "/options" },
            { label: t("security.title"), url: SECURITY_ROUTE },
        ]);
    });
});

describe("server check wiring", () => {
    it("lists the check among the tools and routes it before /options", () => {
        expect(SECURITY_TOOLS.find((tool) => tool.id === "servers")).toMatchObject({
            url: SECURITY_SERVERS_ROUTE, icon: "server", titleKey: "security.servers.title", textKey: "security.tools.servers",
        });
        const at = ROUTES.indexOf(`{ pathname: "${SECURITY_SERVERS_ROUTE}", component: OptionsSecurityServersComponent }`);
        expect(at).toBeGreaterThan(0);
        expect(at).toBeLessThan(ROUTES.indexOf('{ pathname: "/options", '));
    });

    it("lists the check in the catalog", () => {
        const walk = (ns: FeatureNode[], id: string): FeatureNode | undefined =>
            ns.map((n) => (n.id === id ? n : walk(n.children ?? [], id))).find(Boolean);
        const node = walk(FEATURE_TREE, "security.servers")!;
        expect(node.files).toContain("src/components/options/security/server_check.ts");
        expect(node.files).toContain("android/app/src/main/java/ca/erplibre/home/ServerProbe.java");
        expect(node.demo).toEqual({ kind: "route", url: SECURITY_SERVERS_ROUTE });
    });

    it("finds the Options row by the check's words", () => {
        for (const w of ["serveur", "tls", "hsts", "appareils jumelés"]) expect(fr["options.keywords.security"]).toContain(w);
        for (const w of ["server", "tls", "hsts", "paired devices"]) expect(en["options.keywords.security"]).toContain(w);
    });
});
