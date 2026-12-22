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
vi.mock("@capacitor/app", () => ({
    App: { addListener: vi.fn(async () => ({ remove: vi.fn(async () => undefined) })) },
}));
const bio = vi.hoisted(() => ({ enabled: vi.fn(async () => true), available: vi.fn(async () => true) }));
vi.mock("../utils/biometryUtils", () => ({
    BiometryUtils: { isEnabledByUser: bio.enabled, isBiometryAvailable: bio.available },
}));
const dev = vi.hoisted(() => ({ build: vi.fn(() => false), read: vi.fn(async () => false) }));
vi.mock("../services/options/devMode", () => ({ isDevBuild: dev.build, readDevMode: dev.read }));

import { mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import {
    accountEditRoute,
    BIOMETRY_OPTIONS_ROUTE,
    buildAppFindings,
    DEVELOPER_ROUTE,
    NTFY_TOPIC_MIN_LENGTH,
    ntfyTopicLong,
    readAppFindings,
} from "../components/options/security/app_check";
import type { AppFinding, AppState } from "../components/options/security/app_check";
import { OptionsSecurityAppComponent } from "../components/options/security/options_security_app_component";
import {
    SECURITY_APP_ROUTE,
    SECURITY_SERVERS_ROUTE,
    SECURITY_TOOLS,
} from "../components/options/security/options_security_component";
import { SERVERS_OPTIONS_ROUTE } from "../components/options/security/options_security_servers_component";
import { pairLoginRoute } from "../components/options/security/server_check";
import type { Application } from "../models/application";
import { PASSWORD_MODE } from "../models/application";
import { FEATURE_TREE, type FeatureNode } from "../data/featureCatalog";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { t } from "../i18n";
import { DatabaseService } from "../services/databaseService";

const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };
const ROUTES = readFileSync("src/js/routes.ts", "utf8");

/** An invented topic as long as the one pairing draws. */
const LONG_TOPIC = "exemple-Ab3dE6gH9jK2mN5pQ8rS1t";

function application(over: Partial<Application> = {}): Application {
    return {
        ...PASSWORD_MODE,
        authMode: "apikey",
        uid: 7,
        apiKey: "cle-inventee",
        url: "https://odoo.example.org",
        username: "demo",
        password: "",
        database: "exemple",
        odooVersion: "18.0",
        autoSync: true,
        pollIntervalMinutes: 5,
        ntfyUrl: "https://ntfy.example.org",
        ntfyTopic: LONG_TOPIC,
        ntfyToken: "",
        ...over,
    };
}

/** A phone where every line is OK. */
function state(over: Partial<AppState> = {}): AppState {
    return {
        databaseEncrypted: true,
        biometry: { enabled: true, available: true },
        app: { sdk: 34, targetSdk: 36, allowBackup: false },
        apps: [application()],
        devMode: "off",
        ...over,
    };
}

const find = (fs: AppFinding[], id: string) => fs.find((f) => f.id === id)!;
const of = (over: Partial<AppState>, id: string) => find(buildAppFindings(state(over)), id);

describe("buildAppFindings", () => {
    it("gives every finding in order, all OK on a well-kept app", () => {
        const fs = buildAppFindings(state());
        expect(fs.map((f) => f.id)).toEqual(["database", "biometry", "backup", "ntfy", "pairing", "dev_mode"]);
        expect(fs.every((f) => f.status === "ok")).toBe(true);
        expect(find(fs, "backup").textKey).toBe("security.app.backup.off_transfer");
        expect(find(fs, "pairing").link?.url).toBe(SECURITY_SERVERS_ROUTE);
    });

    it("reads every missing value as unknown, never OK", () => {
        const fs = buildAppFindings({ databaseEncrypted: null, biometry: null, app: null, apps: null, devMode: null });
        expect(fs.every((f) => f.status === "unknown")).toBe(true);
    });

    it("flags a clear database and the biometric lock off or not offered", () => {
        expect(of({ databaseEncrypted: false }, "database")).toMatchObject({ status: "fix", textKey: "security.app.database.clear" });
        expect(of({ biometry: { enabled: false, available: true } }, "biometry")).toMatchObject({
            status: "fix", link: { url: BIOMETRY_OPTIONS_ROUTE, labelKey: "security.practices.action.biometry" },
        });
        expect(of({ biometry: { enabled: true, available: false } }, "biometry")).toMatchObject({
            status: "fix", textKey: "security.app.biometry.unavailable", fix: { screen: "security" },
        });
    });

    it("words the backup by what the flag covers on this Android", () => {
        expect(of({ app: { sdk: 34, targetSdk: 36, allowBackup: true } }, "backup").status).toBe("fix");
        expect(of({ app: { sdk: 30, targetSdk: 36, allowBackup: false } }, "backup").textKey).toBe("security.app.backup.off");
        expect(of({ app: { sdk: 31, targetSdk: 31, allowBackup: false } }, "backup").textKey).toBe("security.app.backup.off_transfer");
    });

    it("excludes every file of the app from the device-to-device transfer its text promises", () => {
        const manifest = readFileSync("android/app/src/main/AndroidManifest.xml", "utf8");
        expect(manifest).toContain('android:allowBackup="false"');
        expect(manifest).toContain('android:dataExtractionRules="@xml/data_extraction_rules"');
        const rules = readFileSync("android/app/src/main/res/xml/data_extraction_rules.xml", "utf8");
        const domains = ["root", "file", "database", "sharedpref", "external",
            "device_root", "device_file", "device_database", "device_sharedpref"];
        for (const section of ["cloud-backup", "device-transfer"]) {
            const body = new RegExp(`<${section}>([\\s\\S]*?)</${section}>`).exec(rules)?.[1] ?? "";
            expect(body, section).not.toContain("<include");
            for (const d of domains) expect(body, `${section} ${d}`).toContain(`<exclude domain="${d}" path="." />`);
        }
        // The text names what stays out, attached files included
        expect(fr["security.app.backup.off_transfer"]).toContain("fichiers joints");
        expect(en["security.app.backup.off_transfer"]).toContain("files attached");
    });

    it("flags an ntfy server in http, then a short topic without a token", () => {
        expect(of({ apps: [application({ ntfyUrl: "" })] }, "ntfy").textKey).toBe("security.app.ntfy.none");
        expect(of({ apps: [application({ ntfyUrl: "http://192.168.1.5" })] }, "ntfy")).toMatchObject({
            status: "fix", textKey: "security.app.ntfy.http", textParams: { servers: "odoo.example.org" },
        });
        expect(of({ apps: [application({ ntfyTopic: "alertes" })] }, "ntfy")).toMatchObject({
            status: "fix", textKey: "security.app.ntfy.short", textParams: { min: NTFY_TOPIC_MIN_LENGTH },
        });
        expect(of({ apps: [application({ ntfyTopic: "alertes", ntfyToken: "jeton-invente" })] }, "ntfy").status).toBe("ok");
        // One account in cause opens its own page, several the list of accounts
        expect(of({ apps: [application({ ntfyTopic: "alertes" })] }, "ntfy").link).toEqual({
            url: "/applications/edit/https%3A%2F%2Fodoo.example.org/demo", labelKey: "security.app.ntfy.open",
        });
        expect(accountEditRoute(application())).toBe("/applications/edit/https%3A%2F%2Fodoo.example.org/demo");
        const two = [application({ ntfyUrl: "http://192.168.1.5" }), application({ username: "essai", ntfyUrl: "http://192.168.1.5" })];
        expect(of({ apps: two }, "ntfy").link).toEqual({ url: SERVERS_OPTIONS_ROUTE, labelKey: "security.servers.open_list" });
        expect(of({}, "ntfy").link).toBeUndefined();
        expect(ntfyTopicLong("x".repeat(NTFY_TOPIC_MIN_LENGTH))).toBe(true);
        expect(ntfyTopicLong(` ${"x".repeat(NTFY_TOPIC_MIN_LENGTH - 1)} `)).toBe(false);
    });

    it("names the accounts that sign in with a password", () => {
        const fs = buildAppFindings(state({ apps: [application(), application({ ...PASSWORD_MODE, username: "essai", url: "odoo.example.net" })] }));
        expect(find(fs, "pairing")).toMatchObject({
            status: "fix", textKey: "security.app.pairing.password", textParams: { users: "essai (odoo.example.net)" },
        });
        // The one account in cause leads to its pairing by login, several to the server check
        expect(find(fs, "pairing").link).toEqual({
            url: pairLoginRoute({ url: "odoo.example.net", username: "essai" }), labelKey: "security.app.pairing.pair",
        });
        const both = buildAppFindings(state({ apps: [application({ ...PASSWORD_MODE }), application({ ...PASSWORD_MODE, username: "essai" })] }));
        expect(find(both, "pairing").link).toEqual({ url: SECURITY_SERVERS_ROUTE, labelKey: "security.app.pairing.open" });
        expect(of({ apps: [] }, "pairing").textKey).toBe("security.app.pairing.none");
    });

    it("flags developer mode on, or a development build", () => {
        expect(of({ devMode: "on" }, "dev_mode")).toMatchObject({ status: "fix", link: { url: DEVELOPER_ROUTE } });
        expect(of({ devMode: "build" }, "dev_mode")).toMatchObject({ status: "fix", textKey: "security.app.dev_mode.build" });
    });
});

describe("app check texts", () => {
    function producedKeys(): Set<string> {
        const out = new Set<string>();
        const appsets: Array<Application[] | null> = [null, [], [application()], [application({ ntfyUrl: "http://x" })],
            [application({ ntfyTopic: "a", ...PASSWORD_MODE })], [application({ ntfyUrl: "" })],
            [application({ ...PASSWORD_MODE, ntfyUrl: "http://x" }), application({ ...PASSWORD_MODE, username: "b", ntfyUrl: "http://x" })]];
        for (const enc of [true, false, null]) for (const b of [null, { enabled: false, available: true }, { enabled: true, available: false },
            { enabled: true, available: true }]) for (const app of [null, { sdk: 34, targetSdk: 36, allowBackup: true },
            { sdk: 34, targetSdk: 36, allowBackup: false }, { sdk: 29, targetSdk: 36, allowBackup: false }]) for (const apps of appsets) {
            for (const devMode of ["off", "on", "build", null] as const) {
                for (const f of buildAppFindings({ databaseEncrypted: enc, biometry: b, app, apps, devMode })) {
                    out.add(f.textKey);
                    if (f.link) out.add(f.link.labelKey);
                }
            }
        }
        return out;
    }

    it.each([["fr", fr], ["en", en]] as const)("every text the page builds exists in %s", (_lang, dict) => {
        const produced = producedKeys();
        expect(produced.size).toBeGreaterThan(25);
        const keys = ["security.tools.app", "security.app.title", "security.app.intro", "security.app.native_only",
            "security.app.reading", "security.app.failed",
            ...["database", "biometry", "backup", "ntfy", "pairing", "dev_mode"].map((id) => `security.app.${id}.title`)];
        for (const key of [...keys, ...produced]) expect(dict[key]?.trim(), key).toBeTruthy();
    });

    it("names the Options rows as the Options page does", () => {
        expect(fr["security.app.biometry.off"]).toContain(`Options › ${fr["options.biometry"]}`);
        expect(en["security.app.biometry.off"]).toContain(`Options › ${en["options.biometry"]}`);
        expect(fr["security.app.pairing.open"]).toContain(fr["security.servers.title"]);
    });
});

describe("readAppFindings", () => {
    afterEach(() => {
        __clearPluginMocks();
        vi.restoreAllMocks();
    });

    it("reads each value apart: one that throws gives unknown, the others still count", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        __setPluginMock("SecurityPlugin", { getAppCheck: vi.fn(async () => { throw new Error("x"); }) });
        bio.enabled.mockResolvedValueOnce(false);
        dev.read.mockResolvedValueOnce(true);
        const fs = await readAppFindings({
            isDatabaseEncrypted: async () => true,
            getApps: async () => [application()],
        });
        expect(fs.map((f) => [f.id, f.status])).toEqual([
            ["database", "ok"], ["biometry", "fix"], ["backup", "unknown"], ["ntfy", "ok"], ["pairing", "ok"], ["dev_mode", "fix"],
        ]);
    });
});

describe("DatabaseService.isEncrypted", () => {
    it("gives the plugin's answer for the app's database, null when it cannot tell", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const db = new DatabaseService();
        const isDatabaseEncrypted = vi.fn(async () => ({ result: true }));
        (db as any).sqlite = { isDatabaseEncrypted };
        expect(await db.isEncrypted()).toBe(true);
        expect(isDatabaseEncrypted).toHaveBeenCalledWith("erplibre_mobile");
        isDatabaseEncrypted.mockResolvedValueOnce({} as any);
        expect(await db.isEncrypted()).toBeNull();
        isDatabaseEncrypted.mockRejectedValueOnce(new Error("Database unknown"));
        expect(await db.isEncrypted()).toBeNull();
    });
});

// ── The page ─────────────────────────────────────────────────────────────────

let host: HTMLElement;
let owlApp: { destroy(): void } | null = null;

beforeEach(() => {
    __setPluginMock("SecurityPlugin", { getAppCheck: vi.fn(async () => ({ sdk: 34, targetSdk: 36, allowBackup: false })) });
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

const text = (el: Element | null) => el!.textContent!.replace(/\s+/g, " ").trim();

describe("OptionsSecurityAppComponent", () => {
    it("shows one card per finding and the score, from the app's services", async () => {
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
        const env = {
            eventBus: new EventTarget(),
            databaseService: { isEncrypted: vi.fn(async () => true) },
            appService: { getApps: vi.fn(async () => [application({ ntfyTopic: "court" })]) },
        };
        const c: any = await mount(OptionsSecurityAppComponent as any, host, { props: {}, env } as any);
        owlApp = { destroy: () => c.__owl__.app.destroy() };
        await settle();
        expect(host.querySelector("#options-security-app-component")).not.toBeNull();
        expect([...host.querySelectorAll<HTMLElement>("[data-finding]")].map((f) => f.dataset.finding))
            .toEqual(["database", "biometry", "backup", "ntfy", "pairing", "dev_mode"]);
        expect(text(host.querySelector('[data-finding="ntfy"] .security__status'))).toBe(`⚠${t("security.status.fix")}`);
        expect(text(host.querySelector(".security__score"))).toBe(t("security.score", { ok: 5, fix: 1, unknown: 0 }));
        expect(env.databaseService.isEncrypted).toHaveBeenCalled();
    });
});

describe("app check wiring", () => {
    it("lists the check among the tools and routes it before /options", () => {
        expect(SECURITY_TOOLS.map((tool) => tool.id)).toEqual(["practices", "device", "network", "servers", "app", "ports", "lan", "audit", "log", "hibp", "lost"]);
        expect(SECURITY_TOOLS.find((tool) => tool.id === "app")).toMatchObject({
            url: SECURITY_APP_ROUTE, titleKey: "security.app.title", textKey: "security.tools.app",
        });
        const at = ROUTES.indexOf(`{ pathname: "${SECURITY_APP_ROUTE}", component: OptionsSecurityAppComponent }`);
        expect(at).toBeGreaterThan(0);
        expect(at).toBeLessThan(ROUTES.indexOf('{ pathname: "/options", '));
    });

    it("lists the check in the catalog", () => {
        const walk = (ns: FeatureNode[], id: string): FeatureNode | undefined =>
            ns.map((n) => (n.id === id ? n : walk(n.children ?? [], id))).find(Boolean);
        const node = walk(FEATURE_TREE, "security.app")!;
        expect(node.files).toContain("src/components/options/security/app_check.ts");
        expect(node.demo).toEqual({ kind: "route", url: SECURITY_APP_ROUTE });
    });

    it("finds the Options row by the check's words", () => {
        for (const w of ["sqlcipher", "sauvegarde", "ntfy"]) expect(fr["options.keywords.security"]).toContain(w);
        for (const w of ["sqlcipher", "backup", "ntfy"]) expect(en["options.keywords.security"]).toContain(w);
    });
});
