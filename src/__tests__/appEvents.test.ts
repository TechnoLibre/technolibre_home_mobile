import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { SecurityLogService } from "../services/security/securityLogService";
import {
    AppEventLog,
    BIOMETRY_PENDING_KEY,
    BIOMETRY_PENDING_MAX,
    biometrySeverity,
    noteBiometryFailure,
    setBiometryFlusher,
} from "../services/security/appEvents";
import { PairingService } from "../services/pairing/pairingService";
import { KeyRenewalService } from "../services/pairing/keyRenewalService";
import type { Application, ApplicationID, ApplicationPairing } from "../models/application";
import type { AppService } from "../services/appService";
import type { SyncService } from "../services/syncService";
import type { PairingClient } from "../services/pairing/pairingClient";
import type { PromptService } from "../services/pairing/promptService";
import { PairingError } from "../services/pairing/pairingTypes";
import type { PairCredentials, PairingResponse } from "../services/pairing/pairingTypes";
import type { WebPasswordCheck } from "../services/pairing/webPasswordCheck";

/** days after 2026-12-01 UTC. */
const at = (days: number) => new Date(Date.UTC(2026, 11, 1) + days * 86_400_000);

const URL = "https://erp.example.com";
const ACCOUNT = `${URL}|alice`;
const FACTS = { phoneModel: "Example Phone", appVersion: "1.2.3", hardwareId: "hw-example" };
const CREDS: PairCredentials = {
    uid: 7, key: "new-key-4567", keyExpiry: "2027-01-31T12:00:00Z", reconfirmDeadline: "2027-04-01T12:00:00Z",
};

function response(): PairingResponse {
    return {
        application: {
            url: URL, database: "demo_db", username: "alice", odooVersion: "18.0",
            deviceUuid: "00000000-0000-4000-8000-000000000001", deviceName: "Test phone",
            autoSync: false, pollIntervalMinutes: 5, serverSync: { autoSync: false, pollIntervalMinutes: 5 },
            ntfyUrl: "", ntfyTopic: "", ntfyToken: "",
        },
        credentials: CREDS,
    };
}

function keyApp(over: Partial<Application> = {}): Application {
    return {
        url: URL, username: "alice", password: "pw-example", database: "demo_db", odooVersion: "18.0",
        autoSync: false, pollIntervalMinutes: 5, ntfyUrl: "", ntfyTopic: "", ntfyToken: "",
        authMode: "apikey", uid: 7, apiKey: "old-key-0123",
        keyExpiry: "2027-01-10T12:00:00Z", reconfirmDeadline: "2027-03-04T12:00:00Z",
        deviceUuid: "00000000-0000-4000-8000-000000000001", deviceName: "Test phone", keyState: "",
        ...over,
    };
}

/** In-memory stand-in for AppService: the methods the pairing and the renewal call. */
class MemoryApps {
    constructor(public apps: Application[] = []) {}
    async getApps(): Promise<Application[]> {
        return this.apps.map((a) => ({ ...a }));
    }
    async getMatch(id: ApplicationID): Promise<Application> {
        const found = this.apps.find((a) => a.url === id.url && a.username === id.username);
        if (!found) throw new Error("no such application");
        return { ...found };
    }
    async findByUrlAndUser(url: string, username: string): Promise<Application | null> {
        const found = this.apps.find((a) => a.url === url && a.username === username);
        return found ? { ...found } : null;
    }
    async add(app: Application): Promise<void> {
        this.apps.push({ ...app });
    }
    async edit(id: ApplicationID, app: Application): Promise<void> {
        const i = this.apps.findIndex((a) => a.url === id.url && a.username === id.username);
        this.apps[i] = { ...app };
    }
    async setServerSyncDefaults(): Promise<boolean> {
        return false;
    }
    async setPairing(id: ApplicationID, p: ApplicationPairing): Promise<void> {
        const found = this.apps.find((a) => a.url === id.url && a.username === id.username);
        if (found) Object.assign(found, p);
    }
}

function pairing(apps: MemoryApps, login: ReturnType<typeof vi.fn> = vi.fn()): PairingService {
    return new PairingService(
        { claim: vi.fn(), login, info: vi.fn(), mailCode: vi.fn() } as unknown as PairingClient,
        apps as unknown as AppService,
        { ask: vi.fn() } as unknown as PromptService,
        {} as unknown as SyncService,
        async () => FACTS,
        {} as unknown as WebPasswordCheck,
    );
}

function renewal(apps: MemoryApps, client: { renew: ReturnType<typeof vi.fn> }, now = new Date("2027-01-01T12:00:00Z")) {
    return new KeyRenewalService(
        { ...client, info: vi.fn(), mailCode: vi.fn() } as unknown as PairingClient,
        apps as unknown as AppService,
        null,
        async () => FACTS,
        () => now,
    );
}

let db: DatabaseService;
let log: SecurityLogService;
let events: AppEventLog;
let store: Map<string, string>;

beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await db.createSecurityLogTable();
    await db.createSecurityTlsSeenTable();
    log = new SecurityLogService(db, () => at(0));
    events = new AppEventLog(log, db);
    store = new Map();
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
    });
});

afterEach(() => {
    setBiometryFlusher(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const queued = (): unknown[] => JSON.parse(store.get(BIOMETRY_PENDING_KEY) ?? "[]") as unknown[];

describe("app events in the security log", () => {
    it("pairing writes paired, then repaired", async () => {
        const svc = pairing(new MemoryApps());
        svc.events = events;
        await svc.storePairing(response(), { reachedUrl: URL, password: null });
        await svc.storePairing(response(), { reachedUrl: URL, password: null });
        const all = await log.list();
        expect(all.map((e) => e.type)).toEqual(["repaired", "paired"]);
        for (const e of all) expect(e).toMatchObject({ kind: "app", severity: "info", account: ACCOUNT });
    });

    it("the first pairing of a password-mode record is a pairing, not a re-pairing", async () => {
        const apps = new MemoryApps([keyApp({ authMode: "password", uid: 0, apiKey: "", keyExpiry: "", reconfirmDeadline: "", deviceUuid: "", deviceName: "" })]);
        const svc = pairing(apps, vi.fn().mockResolvedValue(response()));
        svc.events = events;
        await svc.switchToKey(apps.apps[0]);
        // Back to the password, then to a key again: the record holds the earlier pairing
        await svc.usePassword(apps.apps[0]);
        await svc.switchToKey(apps.apps[0]);
        const all = await log.list();
        expect(all.map((e) => [e.type, e.account])).toEqual([["repaired", ACCOUNT], ["paired", ACCOUNT]]);
    });

    it("a revocation is logged once", async () => {
        const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-05T12:00:00Z" })]);
        const client = { renew: vi.fn().mockRejectedValue(new PairingError("device_revoked", 403)) };
        const svc = renewal(apps, client);
        svc.events = events;
        expect(await svc.renew(apps.apps[0], { interactive: false })).toBe("revoked");
        expect(await svc.renew(apps.apps[0], { interactive: true, force: true })).toBe("revoked");
        const all = await log.list();
        expect(all).toHaveLength(1);
        expect(all[0]).toMatchObject({ kind: "app", type: "revoked", severity: "risk", account: ACCOUNT });
    });

    it("a renewal says how", async () => {
        const due = new MemoryApps([keyApp({ keyExpiry: "2027-01-05T12:00:00Z" })]);
        const byKey = renewal(due, { renew: vi.fn().mockResolvedValue(CREDS) });
        byKey.events = events;
        expect(await byKey.renew(due.apps[0], { interactive: false })).toBe("renewed");
        const expired = new MemoryApps([keyApp({ username: "bob", keyExpiry: "2026-12-01T00:00:00Z" })]);
        const byPassword = renewal(expired, { renew: vi.fn().mockResolvedValue(CREDS) });
        byPassword.events = events;
        expect(await byPassword.renew(expired.apps[0], { interactive: false })).toBe("renewed");
        const all = await log.list();
        expect(all.map((e) => [e.type, e.severity, e.account, e.detail.via])).toEqual([
            ["key_renewed", "info", `${URL}|bob`, "password"],
            ["key_renewed", "info", ACCOUNT, "key"],
        ]);
    });

    it("a failed log write never breaks pairing nor renewal", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        vi.spyOn(log, "add").mockRejectedValue(new Error("disk full"));
        const svc = pairing(new MemoryApps());
        svc.events = events;
        await expect(svc.storePairing(response(), { reachedUrl: URL, password: null })).resolves.toMatchObject({ username: "alice" });
        const apps = new MemoryApps([keyApp({ keyExpiry: "2027-01-05T12:00:00Z" })]);
        const renew = renewal(apps, { renew: vi.fn().mockResolvedValue(CREDS) });
        renew.events = events;
        await expect(renew.renew(apps.apps[0], { interactive: false })).resolves.toBe("renewed");
        await new Promise((r) => setTimeout(r, 0));
        expect(warn).toHaveBeenCalled();
        for (const call of warn.mock.calls) expect(call.join(" ")).not.toContain("disk full");
    });

    it("a failed unlock at startup is kept until the database opens", async () => {
        noteBiometryFailure("biometryLockout", "startup", at(0));
        expect(queued()).toHaveLength(1);
        expect(await events.flushBiometry()).toBe(1);
        const all = await log.list();
        expect(all).toHaveLength(1);
        expect(all[0]).toMatchObject({
            kind: "app", type: "biometry_failed", severity: "risk", account: null,
            detail: { code: "biometryLockout", where: "startup" },
        });
        expect(queued()).toEqual([]);
        expect(await events.flushBiometry()).toBe(0);
        expect(await log.list()).toHaveLength(1);
    });

    it("a failed unlock is dated when it happened", async () => {
        noteBiometryFailure("authenticationFailed", "action", at(-2));
        await events.flushBiometry();
        const [entry] = await log.list();
        expect(entry.at).toBe(at(-2).toISOString());
        expect(entry.dedupeKey).toBe(`bio:${at(-2).toISOString()}:authenticationFailed`);
    });

    it("a registered flusher writes the failure at once", async () => {
        setBiometryFlusher(() => void events.flushBiometry());
        noteBiometryFailure("userCancel", "reveal", at(0));
        await new Promise((r) => setTimeout(r, 0));
        const all = await log.list();
        expect(all.map((e) => [e.type, e.severity, e.detail.where])).toEqual([["biometry_failed", "info", "reveal"]]);
        expect(queued()).toEqual([]);
    });

    it("the queue keeps the newest 50", () => {
        expect(BIOMETRY_PENDING_MAX).toBe(50);
        for (let i = 0; i < 53; i++) noteBiometryFailure("userCancel", "action", new Date(at(0).getTime() + i * 1000));
        const q = queued() as Array<{ at: string }>;
        expect(q).toHaveLength(50);
        expect(q[0].at).toBe(new Date(at(0).getTime() + 3000).toISOString());
        expect(q[49].at).toBe(new Date(at(0).getTime() + 52_000).toISOString());
    });

    it("a queue that does not parse is started again", async () => {
        store.set(BIOMETRY_PENDING_KEY, "{");
        noteBiometryFailure("userCancel", "action", at(0));
        expect(queued()).toHaveLength(1);
        expect(await events.flushBiometry()).toBe(1);
    });

    it("severity by code", () => {
        expect(biometrySeverity("biometryLockout")).toBe("risk");
        expect(biometrySeverity("authenticationFailed")).toBe("review");
        expect(biometrySeverity("userCancel")).toBe("info");
        expect(biometrySeverity("unknown")).toBe("info");
    });
});
