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

import { App } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { SecurityLogService } from "../services/security/securityLogService";
import { sha1Hex, splitHash } from "../services/security/hibp";
import {
    OptionsSecurityHibpComponent,
    SECURITY_HIBP_SETTINGS_URL,
} from "../components/options/security/options_security_hibp_component";
import { SECURITY_HIBP_ROUTE, SECURITY_TOOLS } from "../components/options/security/options_security_component";
import { PASSWORD_MODE, type Application } from "../models/application";
import type { Server } from "../models/server";
import type { HibpState } from "../plugins/securityPlugin";
import { FEATURE_TREE, type FeatureNode } from "../data/featureCatalog";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { t } from "../i18n";

const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

const ROUTES = readFileSync("src/js/routes.ts", "utf8");
const NOW = Date.UTC(2026, 2, 10, 17, 0, 0);

/** Invented secrets: the first is in the fake range below, the second is not. */
const LEAKED = "correct-horse-1";
const CLEAN = "battery-staple-2";

const app = (over: Partial<Application> = {}): Application => ({
    url: "https://erp.example.com", username: "alice", password: "", database: "erp", odooVersion: "18.0",
    autoSync: false, pollIntervalMinutes: 15, ntfyUrl: "", ntfyTopic: "", ntfyToken: "", ...PASSWORD_MODE, ...over,
});
const server = (over: Partial<Server> = {}): Server => ({
    host: "192.0.2.9", port: 22, username: "deploy", authType: "password", password: "", privateKey: "",
    passphrase: "", label: "", deployPath: "~/erplibre", ...over,
});

let leaked: { prefix: string; suffix: string };
let sec: {
    getHibp: ReturnType<typeof vi.fn>;
    pwnedRange: ReturnType<typeof vi.fn>;
};
let log: SecurityLogService;
let host: HTMLElement;
let owlApp: { destroy(): void } | null = null;
let urls: string[];
let servers: Server[];

async function mountPage(state: HibpState = { inBuild: true, option: true }, native = true): Promise<{ state: unknown }> {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(native);
    sec.getHibp.mockResolvedValue(state);
    const eventBus = new EventTarget();
    eventBus.addEventListener("routernav", (e) => urls.push((e as CustomEvent).detail.url));
    const env = {
        eventBus,
        securityLog: log,
        appService: {
            getApps: vi.fn(async () => [
                app({ password: LEAKED }), app({ username: "bob", password: CLEAN }), app({ username: "carol" }),
            ]),
        },
        serverService: { getServers: vi.fn(async () => servers) },
    };
    const owl = new App(OptionsSecurityHibpComponent, { env, props: {} });
    const c = (await owl.mount(host)) as unknown as { state: unknown };
    owlApp = owl;
    await settle();
    return c;
}

const text = (el: Element | null) => el!.textContent!.replace(/\s+/g, " ").trim();
const input = () => host.querySelector<HTMLInputElement>("#security-hibp-input");

beforeEach(async () => {
    leaked = splitHash(await sha1Hex(LEAKED));
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    await db.createSecurityLogTable();
    log = new SecurityLogService(db, () => new Date(NOW));
    sec = {
        getHibp: vi.fn(),
        pwnedRange: vi.fn(async ({ prefix }: { prefix: string }) => ({
            body: prefix === leaked.prefix
                ? `${leaked.suffix}:42\r\nABCDEF0123456789ABCDEF0123456789ABC:0`
                : "ABCDEF0123456789ABCDEF0123456789ABC:7",
        })),
    };
    __setPluginMock("SecurityPlugin", sec);
    urls = [];
    servers = [server({ password: LEAKED })];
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

describe("OptionsSecurityHibpComponent", () => {
    it("explains k-anonymity in its lead", async () => {
        await mountPage();
        expect(text(host.querySelector(".guide__lead"))).toBe(t("security.hibp.intro"));
        expect(text(host.querySelector(".heading-stub"))).toBe(t("security.hibp.title"));
    });

    it("removed from this build says so and offers no check", async () => {
        await mountPage({ inBuild: false, option: true });
        expect(host.textContent).toContain(t("security.hibp.removed"));
        expect(host.querySelector("[data-check-stored]")).toBeNull();
        expect(input()).toBeNull();
    });

    it("option off links to the switch", async () => {
        await mountPage({ inBuild: true, option: false });
        expect(host.textContent).toContain(t("security.hibp.option_off"));
        expect(host.querySelector("[data-check-stored]")).toBeNull();
        expect(input()).toBeNull();
        host.querySelector<HTMLButtonElement>("[data-open-settings]")!.click();
        expect(urls).toEqual([SECURITY_HIBP_SETTINGS_URL]);
        expect(SECURITY_HIBP_SETTINGS_URL).toBe("/options/security#security-settings");
    });

    it("off Android says the check runs in the app", async () => {
        await mountPage({ inBuild: true, option: true }, false);
        expect(host.textContent).toContain(t("security.hibp.native_only"));
        expect(sec.getHibp).not.toHaveBeenCalled();
        expect(input()).toBeNull();
    });

    it("checks the stored passwords on demand only", async () => {
        const c = await mountPage();
        expect(sec.pwnedRange).not.toHaveBeenCalled();
        expect(host.querySelectorAll("[data-finding]")).toHaveLength(0);
        host.querySelector<HTMLButtonElement>("[data-check-stored]")!.click();
        await settle();
        // Two passwords share a prefix: one range per distinct prefix
        expect(sec.pwnedRange).toHaveBeenCalledTimes(2);
        const cards = [...host.querySelectorAll<HTMLElement>("[data-finding]")];
        expect(cards.map((el) => el.dataset.status)).toEqual(["fix", "ok", "fix"]);
        expect(text(cards[0].querySelector("h3"))).toBe("alice @ erp.example.com");
        expect(cards[0].textContent).toContain(t("security.hibp.found", { count: (42).toLocaleString("fr") }));
        cards[0].querySelector<HTMLButtonElement>("[data-link]")!.click();
        expect(urls).toEqual(["/applications/edit/https%3A%2F%2Ferp.example.com/alice"]);
        expect(cards[2].querySelector("[data-link]")).toBeNull();
        const kept = JSON.stringify(c.state);
        expect(kept).not.toContain(LEAKED);
        expect(kept).not.toContain(CLEAN);
        expect(kept).not.toMatch(/"password"\s*:/);
        const entries = await log.list();
        expect(entries.map((e) => [e.type, e.account, e.detail.source])).toEqual(expect.arrayContaining([
            ["hibp_found", "https://erp.example.com|alice", "stored"],
            ["hibp_not_found", "https://erp.example.com|bob", "stored"],
            ["hibp_found", "server:192.0.2.9|deploy", "stored"],
        ]));
        expect(entries).toHaveLength(3);
    });

    it("a page left during the check fetches no further range", async () => {
        let release: (v: { body: string }) => void = () => undefined;
        sec.pwnedRange.mockImplementationOnce(() => new Promise((r) => { release = r; }));
        await mountPage();
        host.querySelector<HTMLButtonElement>("[data-check-stored]")!.click();
        await settle();
        expect(sec.pwnedRange).toHaveBeenCalledTimes(1);
        owlApp!.destroy();
        owlApp = null;
        release({ body: `${leaked.suffix}:42` });
        await settle();
        // The two other prefixes of the list are never fetched
        expect(sec.pwnedRange).toHaveBeenCalledTimes(1);
        expect(await log.list()).toHaveLength(1);
    });

    it("logs which secret of an SSH server leaked", async () => {
        servers = [server({ authType: "key", privateKey: "invented-key", passphrase: LEAKED })];
        await mountPage();
        host.querySelector<HTMLButtonElement>("[data-check-stored]")!.click();
        await settle();
        const ssh = (await log.list()).filter((e) => e.account === "server:192.0.2.9|deploy");
        expect(ssh.map((e) => [e.type, e.detail.secret])).toEqual([["hibp_found", "passphrase"]]);
    });

    it("the typed password is emptied once checked, whatever the result", async () => {
        const c = await mountPage();
        const outcomes: Array<[string, () => void]> = [
            [LEAKED, () => undefined],
            [CLEAN, () => undefined],
            [LEAKED, () => sec.pwnedRange.mockRejectedValueOnce(Object.assign(new Error("no"), { code: "unreachable" }))],
        ];
        const statuses: string[] = [];
        for (const [typed, arrange] of outcomes) {
            arrange();
            input()!.value = typed;
            host.querySelector<HTMLButtonElement>("[data-check-typed]")!.click();
            expect(input()!.value).toBe("");
            await settle();
            expect(input()!.value).toBe("");
            expect(JSON.stringify(c.state)).not.toContain(typed);
            statuses.push(host.querySelector<HTMLElement>('[data-finding="typed"]')!.dataset.status!);
        }
        expect(statuses).toEqual(["fix", "ok", "unknown"]);
        expect(text(host.querySelector('[data-finding="typed"] .security__finding-text')))
            .toBe(t("security.hibp.error.unreachable"));
    });

    it("an empty field checks nothing", async () => {
        await mountPage();
        host.querySelector<HTMLButtonElement>("[data-check-typed]")!.click();
        await settle();
        expect(sec.pwnedRange).not.toHaveBeenCalled();
    });

    it("logs a typed check without account", async () => {
        await mountPage();
        input()!.value = CLEAN;
        host.querySelector<HTMLButtonElement>("[data-check-typed]")!.click();
        await settle();
        const entries = await log.list();
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({ type: "hibp_not_found", severity: "info", account: null, detail: { source: "manual" } });
    });
});

describe("leaked password wiring", () => {
    it("lists the tool after the log, before the lost phone", () => {
        const ids = SECURITY_TOOLS.map((tool) => tool.id);
        expect(ids.indexOf("hibp")).toBe(ids.indexOf("log") + 1);
        expect(SECURITY_TOOLS.find((tool) => tool.id === "hibp")).toEqual({
            id: "hibp", url: SECURITY_HIBP_ROUTE, icon: "unlock", titleKey: "security.hibp.title", textKey: "security.tools.hibp",
        });
    });

    it("routes the page before /options", () => {
        const at = ROUTES.indexOf(`{ pathname: "${SECURITY_HIBP_ROUTE}", component: OptionsSecurityHibpComponent }`);
        expect(at).toBeGreaterThan(0);
        expect(at).toBeLessThan(ROUTES.indexOf('{ pathname: "/options", '));
    });

    it.each([["fr", fr], ["en", en]] as const)("every text of the check exists in %s", (_lang, dict) => {
        const keys = [
            "security.hibp.title", "security.tools.hibp", "security.hibp.intro", "security.hibp.option",
            "security.hibp.removed", "security.hibp.option_off", "security.hibp.open_settings", "security.hibp.native_only",
            "security.hibp.reading", "security.hibp.read_failed", "security.hibp.save_failed",
            "security.hibp.found", "security.hibp.not_found", "security.hibp.offer.title", "security.hibp.offer.message",
            "security.hibp.error.removed", "security.hibp.error.option_off", "security.hibp.error.rate_limited",
            "security.hibp.error.unreachable", "security.hibp.error.failed", "security.hibp.stored.title",
            "security.hibp.stored.intro", "security.hibp.stored.none", "security.hibp.stored.failed",
            "security.hibp.stored.passphrase", "security.hibp.typed.title", "security.hibp.typed.label",
            "security.hibp.typed.result", "security.hibp.check_stored", "security.hibp.checking", "security.hibp.check_typed",
            "security.hibp.change", "security.settings.title", "security.log.type.hibp_found",
            "security.log.type.hibp_not_found", "security.log.detail.hibp_count", "security.log.detail.hibp_count_few",
            "security.log.detail.hibp_source.manual",
            "security.log.detail.hibp_source.stored", "security.log.detail.hibp_source.saved",
            "security.log.detail.hibp_secret.passphrase",
        ];
        for (const key of keys) expect(dict[key]?.trim(), key).toBeTruthy();
        expect(dict["options.keywords.security"]).toMatch(/hibp have i been pwned/);
    });

    it("lists the check in the catalog", () => {
        const walk = (ns: FeatureNode[], id: string): FeatureNode | undefined =>
            ns.map((n) => (n.id === id ? n : walk(n.children ?? [], id))).find(Boolean);
        const node = walk(FEATURE_TREE, "security.hibp")!;
        expect(node.dependsOn).toEqual(["security.log"]);
        expect(node.permissions).toEqual(["internet"]);
        expect(node.demo).toEqual({ kind: "route", url: SECURITY_HIBP_ROUTE });
        for (const f of [
            "src/services/security/hibp.ts", "src/services/security/pwnedOffer.ts",
            "src/components/options/security/options_security_hibp_component.ts",
            "android/app/src/main/java/ca/erplibre/home/HibpMath.java",
            "android/app/src/hibp/java/ca/erplibre/home/HibpRanges.java",
            "android/app/src/nohibp/java/ca/erplibre/home/HibpRanges.java",
        ]) expect(node.files, f).toContain(f);
    });
});
