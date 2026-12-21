// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the forms on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub"/>`;
    }
    return { HeadingComponent };
});
vi.mock("../components/applications/pairing/applications_pairing_section_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class ApplicationsPairingSectionComponent extends Component {
        static template = xml`<div class="pairing-stub"/>`;
    }
    return { ApplicationsPairingSectionComponent };
});
vi.mock("../services/chat/chatModule", () => ({
    moduleState: vi.fn(async () => "installed"),
    installModule: vi.fn(),
    upgradeModule: vi.fn(),
}));

import { mount } from "@odoo/owl";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { ApplicationsAddComponent } from "../components/applications/add/applications_add_component";
import { ApplicationsEditComponent } from "../components/applications/edit/applications_edit_component";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { DEFAULT_AUTO_SYNC, DEFAULT_POLL_MINUTES, PASSWORD_MODE, type Application } from "../models/application";
import { DatabaseService } from "../services/databaseService";
import { APP_MIGRATIONS } from "../services/migrations";
import { enableApplicationAutoSync } from "../services/migrations/enableApplicationAutoSync";
import { networkService } from "../services/networkService";

const MIGRATION = 2026122001;

/** The migrations a test kit database runs (syncTestKit skips the same two, which need a device). */
const SKIPPED = new Set([2026031801, 2026032401]);

const row = (username: string, autoSync: boolean, pollIntervalMinutes: number): Application => ({
    url: "https://odoo.example.test", username, password: "pw", database: "db1", odooVersion: "18.0",
    autoSync, pollIntervalMinutes, ntfyUrl: "", ntfyTopic: "", ntfyToken: "", ...PASSWORD_MODE,
});

/** A database at the schema before MIGRATION, holding `apps`. */
async function databaseBefore(apps: Application[]): Promise<DatabaseService> {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    for (const m of APP_MIGRATIONS) {
        if (m.version < MIGRATION && !SKIPPED.has(m.version)) await m.run(db);
    }
    for (const app of apps) await db.addApplication(app);
    return db;
}

/** username → [autoSync, pollIntervalMinutes, sync_prefs_local] as stored. */
async function stored(db: DatabaseService): Promise<Record<string, [boolean, number, number]>> {
    const marks = new Map((await db.rawQuery("SELECT username, sync_prefs_local FROM applications"))
        .map((r) => [r.username, r.sync_prefs_local]));
    return Object.fromEntries((await db.getAllApplications())
        .map((a) => [a.username, [a.autoSync, Number(a.pollIntervalMinutes), marks.get(a.username)]]));
}

describe("migration 2026122001: automatic sync on by default, a setting off the former defaults is a choice", () => {
    it("comes after every earlier migration, before the server sync columns, and runs enableApplicationAutoSync", () => {
        const versions = APP_MIGRATIONS.map((m) => m.version);
        const at = versions.indexOf(MIGRATION);
        expect(APP_MIGRATIONS[at].run).toBe(enableApplicationAutoSync);
        for (const v of versions.slice(0, at)) expect(v).toBeLessThan(MIGRATION);
        expect(versions.slice(at + 1)).toEqual([2026122002]);
    });

    it("an app still off at 5 min turns on at 5 min; the others keep their settings and are marked local", async () => {
        const db = await databaseBefore([
            row("former-default", false, 5),
            row("on-5", true, 5),
            row("on-30", true, 30),
            row("off-15", false, 15),
        ]);
        await enableApplicationAutoSync(db);
        expect(await stored(db)).toEqual({
            "former-default": [true, 5, 0],
            "on-5": [true, 5, 1],
            "on-30": [true, 30, 1],
            "off-15": [false, 15, 1],
        });
    });

    it("a run stopped after the column, before the rows, applies the rule in full when it runs again", async () => {
        const db = await databaseBefore([row("former-default", false, 5), row("off-15", false, 15)]);
        // The column alone, as a run stopped before its transaction leaves it
        await (db as any).db.execute("ALTER TABLE applications ADD COLUMN sync_prefs_local INTEGER NOT NULL DEFAULT 0");
        await enableApplicationAutoSync(db);
        expect(await stored(db)).toEqual({ "former-default": [true, 5, 0], "off-15": [false, 15, 1] });
    });

    it("a second complete run never turns an app off, nor on an app left off at another interval", async () => {
        const db = await databaseBefore([row("former-default", false, 5), row("off-15", false, 15)]);
        await enableApplicationAutoSync(db);
        await enableApplicationAutoSync(db);
        const after = await stored(db);
        expect(after["former-default"].slice(0, 2)).toEqual([true, 5]);
        expect(after["off-15"]).toEqual([false, 15, 1]);
    });

    it("an empty applications table runs without a write", async () => {
        const db = await databaseBefore([]);
        await expect(enableApplicationAutoSync(db)).resolves.toEqual({ counts: {} });
        const cols = (await db.rawQuery("PRAGMA table_info(applications)")).map((c) => c.name);
        expect(cols.filter((c) => c === "sync_prefs_local")).toHaveLength(1);
    });
});

let host: HTMLElement;
let app: { destroy(): void } | null;
let lang = "fr";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => {
    for (let i = 0; i < 4; i++) await flush();
};

async function mountForm(component: unknown, env: Record<string, unknown>) {
    const c: any = await mount(component as any, host, { env } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
    return c;
}

function editEnv(getMatch: () => Promise<unknown>) {
    window.history.replaceState({}, "", "/applications/edit/x/alice");
    return {
        router: { getRouteParams: () => new Map([["url", encodeURIComponent("https://odoo.example.test")], ["username", "alice"]]) },
        appService: { getMatch: vi.fn(getMatch) },
        syncService: {
            rpc: {}, capabilities: {},
            recheckOptionalModels: vi.fn(async () => ({ reached: true, caps: {}, stopped: null, error: null })),
            chat: { repo: { setSourceState: vi.fn() }, afterModuleChange: vi.fn() },
        },
    };
}

const box = (action: "add" | "edit") => host.querySelector<HTMLInputElement>(`#app-${action}__auto_sync`)!;
const interval = (action: "add" | "edit") => host.querySelector<HTMLSelectElement>(`#app-${action}__poll_interval`);
// The add form's check row carries only its label.
const boxLabel = (action: "add" | "edit") => box(action).closest("label")!.textContent!.trim();

beforeEach(() => {
    lang = "fr";
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? lang : null),
        setItem: () => {},
        removeItem: () => {},
    });
    vi.spyOn(networkService, "isOnline").mockResolvedValue(true);
    host = document.createElement("div");
    document.body.appendChild(host);
    app = null;
});

afterEach(() => {
    app?.destroy();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("Applications › forms: automatic sync on by default, every 5 minutes", () => {
    it("the add form starts ticked, at 5 minutes, and unticking hides the interval", async () => {
        const c = await mountForm(ApplicationsAddComponent, {});
        expect(c.state.app.autoSync).toBe(DEFAULT_AUTO_SYNC);
        expect(Number(c.state.app.pollIntervalMinutes)).toBe(DEFAULT_POLL_MINUTES);
        expect(box("add").checked).toBe(true);
        expect(interval("add")!.value).toBe("5");
        expect(boxLabel("add")).toBe(fr["label.auto_sync"]);
        box("add").click();
        await settle();
        expect(c.state.app.autoSync).toBe(false);
        expect(interval("add")).toBeNull();
    });

    it("the box of the add form reads in English when the app is in English", async () => {
        lang = "en";
        await mountForm(ApplicationsAddComponent, {});
        expect(boxLabel("add")).toBe(en["label.auto_sync"]);
    });

    it("the edit form shows the stored settings, an app left off included", async () => {
        await mountForm(ApplicationsEditComponent, editEnv(async () => row("alice", false, 15)));
        expect(box("edit").checked).toBe(false);

        app!.destroy();
        app = null;
        host.replaceChildren();
        await mountForm(ApplicationsEditComponent, editEnv(async () => row("alice", true, 15)));
        expect(box("edit").checked).toBe(true);
        expect(interval("edit")!.value).toBe("15");
    });

    it("an app the edit form cannot read keeps the defaults, on at 5 minutes", async () => {
        const c = await mountForm(ApplicationsEditComponent, editEnv(async () => {
            throw new Error("not found");
        }));
        expect(c.state.app.autoSync).toBe(true);
        expect(Number(c.state.app.pollIntervalMinutes)).toBe(5);
        expect(box("edit").checked).toBe(true);
    });
});
