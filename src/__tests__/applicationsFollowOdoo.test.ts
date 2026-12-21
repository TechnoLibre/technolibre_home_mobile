// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: the form tests mount on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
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
vi.mock("../utils/biometryUtils", () => ({ BiometryUtils: { authenticateIfAvailable: vi.fn(async () => true) } }));

import { mount } from "@odoo/owl";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { ApplicationsAddComponent } from "../components/applications/add/applications_add_component";
import { ApplicationsEditComponent } from "../components/applications/edit/applications_edit_component";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import {
    followedSync,
    PASSWORD_MODE,
    serverSyncDefaultsFrom,
    type Application,
} from "../models/application";
import { AppService } from "../services/appService";
import { DatabaseService } from "../services/databaseService";
import { APP_MIGRATIONS } from "../services/migrations";
import { addApplicationServerSync } from "../services/migrations/addApplicationServerSync";
import { networkService } from "../services/networkService";
import { KeyRenewalService } from "../services/pairing/keyRenewalService";
import type { PairingClient } from "../services/pairing/pairingClient";
import type { SyncCredentials } from "../services/syncService";

const MIGRATION = 2026122002;
const URL = "https://odoo.example.test";

/** The migrations a test kit database runs (syncTestKit skips the same two, which need a device). */
const SKIPPED = new Set([2026031801, 2026032401]);

const row = (username: string, over: Partial<Application> = {}): Application => ({
    url: URL, username, password: "pw", database: "db1", odooVersion: "18.0",
    autoSync: true, pollIntervalMinutes: 5, ntfyUrl: "", ntfyTopic: "", ntfyToken: "", ...PASSWORD_MODE,
    ...over,
});

/** A database with every migration below `below` run. */
async function databaseAt(below: number): Promise<DatabaseService> {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    for (const m of APP_MIGRATIONS) {
        if (m.version < below && !SKIPPED.has(m.version)) await m.run(db);
    }
    return db;
}

describe("sync settings of Odoo: decoding and the values applied", () => {
    it("takes a boolean auto_sync and an interval of POLL_INTERVALS, nothing else", () => {
        expect(serverSyncDefaultsFrom({ auto_sync: false, poll_interval_minutes: 15 }))
            .toEqual({ autoSync: false, pollIntervalMinutes: 15 });
        expect(serverSyncDefaultsFrom({ auto_sync: "False", poll_interval_minutes: 7 }))
            .toEqual({ autoSync: null, pollIntervalMinutes: null });
        expect(serverSyncDefaultsFrom(undefined)).toEqual({ autoSync: null, pollIntervalMinutes: null });
    });

    it("applies each value Odoo sent, the app's default for the others", () => {
        expect(followedSync({ autoSync: false, pollIntervalMinutes: null })).toEqual({ autoSync: false, pollIntervalMinutes: 5 });
        expect(followedSync({ autoSync: null, pollIntervalMinutes: 30 })).toEqual({ autoSync: true, pollIntervalMinutes: 30 });
    });
});

describe("migration 2026122002: the sync settings received from Odoo", () => {
    it("adds two nullable columns: an existing app reads none from Odoo", async () => {
        const db = await databaseAt(MIGRATION);
        await db.addApplication(row("alice"));
        await expect(addApplicationServerSync(db)).resolves.toEqual({ counts: {} });
        await addApplicationServerSync(db);
        const cols = (await db.rawQuery("PRAGMA table_info(applications)")).map((c) => c.name);
        expect(cols.filter((c) => c.startsWith("server_"))).toEqual(["server_auto_sync", "server_poll_interval_minutes"]);
        const [app] = await db.getAllApplications();
        expect([app.serverAutoSync, app.serverPollIntervalMinutes, app.syncPrefsLocal]).toEqual([null, null, false]);
    });

    it("a new app stores what Odoo sent; a whole-record update writes sync_prefs_local and keeps them", async () => {
        const db = await databaseAt(Infinity);
        await db.addApplication(row("alice", { serverAutoSync: false, serverPollIntervalMinutes: 15 }));
        await db.updateApplication(URL, "alice", row("alice", {
            pollIntervalMinutes: 30, syncPrefsLocal: true, serverAutoSync: null, serverPollIntervalMinutes: null,
        }));
        const [app] = await db.getAllApplications();
        expect([app.serverAutoSync, app.serverPollIntervalMinutes]).toEqual([false, 15]);
        expect([app.syncPrefsLocal, Number(app.pollIntervalMinutes)]).toEqual([true, 30]);
    });
});

describe("AppService.setServerSyncDefaults", () => {
    let db: DatabaseService;
    let apps: AppService;

    beforeEach(async () => {
        db = await databaseAt(Infinity);
        apps = new AppService(db);
    });

    const read = async (username: string) => (await apps.findByUrlAndUser(URL, username))!;

    it("an app that follows Odoo applies what it sent, and says so once", async () => {
        await apps.add(row("alice"));
        expect(await apps.setServerSyncDefaults({ url: URL, username: "alice" }, { autoSync: false, pollIntervalMinutes: 15 }))
            .toBe(true);
        const app = await read("alice");
        expect([app.autoSync, Number(app.pollIntervalMinutes)]).toEqual([false, 15]);
        expect([app.serverAutoSync, app.serverPollIntervalMinutes]).toEqual([false, 15]);
        expect(await apps.setServerSyncDefaults({ url: URL, username: "alice" }, { autoSync: false, pollIntervalMinutes: 15 }))
            .toBe(false);
    });

    it("a value Odoo did not send applies the app's default", async () => {
        await apps.add(row("alice", { autoSync: false, pollIntervalMinutes: 30 }));
        expect(await apps.setServerSyncDefaults({ url: URL, username: "alice" }, { autoSync: null, pollIntervalMinutes: null }))
            .toBe(true);
        const app = await read("alice");
        expect([app.autoSync, Number(app.pollIntervalMinutes)]).toEqual([true, 5]);
    });

    it("an app whose settings are a choice of the phone keeps them, Odoo's stored beside", async () => {
        await apps.add(row("alice", { autoSync: false, pollIntervalMinutes: 5, syncPrefsLocal: true }));
        expect(await apps.setServerSyncDefaults({ url: URL, username: "alice" }, { autoSync: true, pollIntervalMinutes: 1 }))
            .toBe(false);
        const app = await read("alice");
        expect([app.autoSync, Number(app.pollIntervalMinutes), app.syncPrefsLocal]).toEqual([false, 5, true]);
        expect([app.serverAutoSync, app.serverPollIntervalMinutes]).toEqual([true, 1]);
    });

    it("an app not found changes nothing", async () => {
        expect(await apps.setServerSyncDefaults({ url: URL, username: "nobody" }, { autoSync: false, pollIntervalMinutes: 5 }))
            .toBe(false);
    });
});

describe("KeyRenewalService.noteServerState: the sync settings of the ping", () => {
    const keyApp = (over: Partial<Application> = {}) => row("alice", {
        authMode: "apikey", uid: 7, apiKey: "k-0123", keyExpiry: "2099-01-01T00:00:00Z",
        reconfirmDeadline: "2099-03-01T00:00:00Z", deviceUuid: "00000000-0000-4000-8000-000000000001", ...over,
    });
    const creds: SyncCredentials = { odooUrl: URL, username: "alice", password: "pw", database: "db1" };

    async function setup(app: Application) {
        const db = await databaseAt(Infinity);
        const apps = new AppService(db);
        await apps.add(app);
        const svc = new KeyRenewalService({} as unknown as PairingClient, apps, null, async () => ({} as any));
        const changed = vi.fn();
        svc.onSyncDefaultsChanged = changed;
        return { apps, svc, changed };
    }

    it("a changed setting is applied and restarts what reads it; the same again does not", async () => {
        const { apps, svc, changed } = await setup(keyApp());
        await svc.noteServerState(creds, { state: "active", sync: { autoSync: true, pollIntervalMinutes: 15 } });
        expect(changed).toHaveBeenCalledTimes(1);
        expect(Number((await apps.findByUrlAndUser(URL, "alice"))!.pollIntervalMinutes)).toBe(15);
        await svc.noteServerState(creds, { state: "active", sync: { autoSync: true, pollIntervalMinutes: 15 } });
        expect(changed).toHaveBeenCalledTimes(1);
    });

    it("a ping without sync settings, or for a record kept local, restarts nothing", async () => {
        const plain = await setup(keyApp());
        await plain.svc.noteServerState(creds, { state: "active" });
        expect(plain.changed).not.toHaveBeenCalled();
        expect((await plain.apps.findByUrlAndUser(URL, "alice"))!.serverAutoSync).toBeNull();

        const local = await setup(keyApp({ syncPrefsLocal: true }));
        await local.svc.noteServerState(creds, { state: "active", sync: { autoSync: false, pollIntervalMinutes: 30 } });
        expect(local.changed).not.toHaveBeenCalled();
        const app = (await local.apps.findByUrlAndUser(URL, "alice"))!;
        expect([app.autoSync, app.serverAutoSync]).toEqual([true, false]);
    });
});

let host: HTMLElement;
let mounted: { destroy(): void } | null;
let lang = "fr";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => {
    for (let i = 0; i < 4; i++) await flush();
};

async function mountForm(component: unknown, env: Record<string, unknown>) {
    const c: any = await mount(component as any, host, { env } as any);
    mounted = { destroy: () => c.__owl__.app.destroy() };
    await settle();
    return c;
}

function formEnv(stored: Application | null) {
    window.history.replaceState({}, "", "/applications/edit/x/alice");
    return {
        router: { getRouteParams: () => new Map([["url", encodeURIComponent(URL)], ["username", "alice"]]) },
        appService: {
            getMatch: vi.fn(async () => stored),
            edit: vi.fn<AppService["edit"]>(async () => true),
            add: vi.fn<AppService["add"]>(async () => true),
        },
        notificationService: { reload: vi.fn() },
        syncService: {
            rpc: {}, capabilities: {},
            recheckOptionalModels: vi.fn(async () => ({ reached: true, caps: {}, stopped: null, error: null })),
            chat: { repo: { setSourceState: vi.fn() }, afterModuleChange: vi.fn() },
        },
    };
}

const line = () => host.querySelector(".app-edit__sync-source-line")?.textContent?.trim();
const resetButton = () => host.querySelector<HTMLButtonElement>(".app-edit__sync-reset");
const select = () => host.querySelector<HTMLSelectElement>("#app-edit__poll_interval")!;
const toggleText = () => host.querySelector("#app-edit__auto_sync")!.closest("label")!.querySelector("span")!.textContent;

beforeEach(() => {
    lang = "fr";
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? lang : null),
        setItem: () => {},
        removeItem: () => {},
    });
    vi.spyOn(networkService, "isOnline").mockResolvedValue(true);
    vi.spyOn(window.history, "back").mockImplementation(() => {});
    host = document.createElement("div");
    document.body.appendChild(host);
    mounted = null;
});

afterEach(() => {
    mounted?.destroy();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("Applications › edit form: where the sync settings come from", () => {
    it("names Odoo for a record that follows it, the app's default when Odoo sent nothing", async () => {
        await mountForm(ApplicationsEditComponent, formEnv(row("alice", { serverAutoSync: true, serverPollIntervalMinutes: 5 })));
        expect(line()).toBe(fr["applications.sync_follows_odoo"]);
        expect(resetButton()).toBeNull();

        mounted!.destroy();
        host.replaceChildren();
        lang = "en";
        await mountForm(ApplicationsEditComponent, formEnv(row("alice")));
        expect(line()).toBe(en["applications.sync_app_default"]);
        expect(toggleText()).toBe(en["label.enabled"]);
    });

    it("saved unchanged, a record that follows Odoo keeps following", async () => {
        const env = formEnv(row("alice", { serverAutoSync: true, serverPollIntervalMinutes: 5 }));
        const c = await mountForm(ApplicationsEditComponent, env);
        await c.onAppEditFormSubmit();
        expect(env.appService.edit.mock.calls[0][1]).toMatchObject({ syncPrefsLocal: false });
    });

    it("a changed interval, a string from the <select>, saves as a choice of the phone", async () => {
        const env = formEnv(row("alice", { serverAutoSync: true, serverPollIntervalMinutes: 5 }));
        const c = await mountForm(ApplicationsEditComponent, env);
        select().value = "15";
        select().dispatchEvent(new Event("change"));
        await settle();
        expect(line()).toBe(fr["applications.sync_local"]);
        expect(resetButton()!.textContent!.trim()).toBe(fr["applications.sync_reset_to_odoo"]);
        await c.onAppEditFormSubmit();
        expect(env.appService.edit.mock.calls[0][1]).toMatchObject({ pollIntervalMinutes: "15", syncPrefsLocal: true });
    });

    it("« Back to Odoo's setting » puts Odoo's values back, and the save follows Odoo again", async () => {
        const env = formEnv(row("alice", {
            autoSync: false, pollIntervalMinutes: 30, syncPrefsLocal: true, serverAutoSync: true, serverPollIntervalMinutes: 15,
        }));
        const c = await mountForm(ApplicationsEditComponent, env);
        expect(line()).toBe(fr["applications.sync_local"]);
        expect(toggleText()).toBe(fr["label.disabled"]);
        resetButton()!.click();
        await settle();
        expect(line()).toBe(fr["applications.sync_follows_odoo"]);
        expect(select().value).toBe("15");
        await c.onAppEditFormSubmit();
        expect(env.appService.edit.mock.calls[0][1]).toMatchObject({ autoSync: true, pollIntervalMinutes: 15, syncPrefsLocal: false });
    });

    it("with nothing from Odoo, the button goes back to the app's default", async () => {
        await mountForm(ApplicationsEditComponent, formEnv(row("alice", { autoSync: false, syncPrefsLocal: true })));
        expect(resetButton()!.textContent!.trim()).toBe(fr["applications.sync_reset_to_default"]);
        resetButton()!.click();
        await settle();
        expect(line()).toBe(fr["applications.sync_app_default"]);
    });
});

describe("Applications › add form: settings away from the defaults are a choice", () => {
    it("saves syncPrefsLocal only when the box or the interval moved from the defaults", async () => {
        const env = formEnv(null);
        const c = await mountForm(ApplicationsAddComponent, env);
        const fill = () => Object.assign(c.state.app, { url: URL, username: "alice", password: "pw" });
        const submit = () => c.onAppAddFormSubmit({ preventDefault: () => {} });

        fill();
        await submit();
        expect(env.appService.add.mock.calls[0][0]).toMatchObject({ autoSync: true, syncPrefsLocal: false });

        fill();
        c.state.app.autoSync = false;
        await submit();
        expect(env.appService.add.mock.calls[1][0]).toMatchObject({ autoSync: false, syncPrefsLocal: true });
    });
});
