import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mockApp, ntfyHolder, publishPending } = vi.hoisted(() => ({
    mockApp: { addListener: vi.fn(), getState: vi.fn() },
    ntfyHolder: { last: undefined as any },
    publishPending: vi.fn(async () => {}),
}));

vi.mock("@capacitor/app", () => ({ App: mockApp }));
// notificationService ne s'abonne au cycle de vie que sur une plateforme
// native (garde ajoute cote main). Sans ce mock, addListener n'est jamais
// appele et le test attend une fonction qui n'a pas ete enregistree.
// registerPlugin sert aux plugins que charge syncService (credentialsFrom).
vi.mock("@capacitor/core", () => ({
    Capacitor: { isNativePlatform: () => true },
    registerPlugin: () => ({}),
}));
vi.mock("../plugins/chatSocketPlugin", () => ({ nativeTransport: vi.fn() }));
vi.mock("../services/pendingSyncNotice", () => ({ publishPending }));
vi.mock("../services/ntfyService", () => {
    class FakeNtfyService {
        setSubscriptions = vi.fn();
        resetBackoff = vi.fn();
        disconnect = vi.fn();
        _onMessage?: (configId: string) => void;
        constructor() {
            this.setSubscriptions.mockImplementation((_subs: any[], cb: any) => { this._onMessage = cb; });
            ntfyHolder.last = this;
        }
    }
    return { NtfyService: FakeNtfyService };
});

import { NotificationService } from "../services/notificationService";
import { ChatLifecycle } from "../services/chat/chatLifecycle";
import { nativeTransport } from "../plugins/chatSocketPlugin";
import { Events } from "../constants/events";
import { EventBus } from "@odoo/owl";
import { setHttpAllowed } from "../services/odoo/httpPolicy";

function fakeApp(over: Partial<any> = {}) {
    return {
        url: "https://odoo",
        username: "u", password: "p", database: "db",
        autoSync: true, pollIntervalMinutes: 5,
        ntfyUrl: "", ntfyTopic: "", ntfyToken: "",
        ...over,
    };
}

/**
 * The syncAll calls of flushes, reconnects and taps: those of the launch
 * and of a return to the foreground carry skipIfPulledWithinMs or
 * skipIfPulledSince.
 */
function flushSyncs(syncService: any): any[][] {
    return syncService.syncAll.mock.calls.filter((c: any[]) =>
        c[2]?.skipIfPulledWithinMs === undefined && c[2]?.skipIfPulledSince === undefined);
}

let appStateCb: ((s: { isActive: boolean }) => void) | undefined;
let onlineCb: (() => void) | undefined;
let wifiCb: (() => void) | undefined;
/** Fake NetworkService: online, captures the reconnect callback in onlineCb. */
let network: any;

function makeServices(apps: any[]) {
    appStateCb = undefined;
    onlineCb = undefined;
    wifiCb = undefined;
    network = {
        isOnline: vi.fn().mockResolvedValue(true),
        onReconnect: vi.fn(async (cb: () => void) => { onlineCb = cb; return () => {}; }),
        onWifi: vi.fn(async (cb: () => void) => { wifiCb = cb; return () => {}; }),
    };
    mockApp.addListener.mockImplementation((evt: string, cb: any) => {
        if (evt === "appStateChange") appStateCb = cb;
        return { remove: vi.fn() };
    });

    const appService = { getApps: vi.fn().mockResolvedValue(apps) } as any;
    const syncService = {
        pullDue: vi.fn().mockResolvedValue({ pushed: 0, pulled: 0, errors: [], pulledNoteIds: [], conflictNoteIds: [] }),
        lastPullAt: vi.fn().mockReturnValue(null),
        syncAll: vi.fn().mockResolvedValue(undefined),
        pendingNoteIds: vi.fn().mockResolvedValue([]),
        hasDueWork: vi.fn().mockResolvedValue(false),
        planTrackUploads: vi.fn().mockResolvedValue(0),
        planSyncAll: vi.fn().mockResolvedValue(0),
        nextRetryAt: vi.fn().mockResolvedValue(null),
        chat: { flushAll: vi.fn().mockResolvedValue(undefined), reconnectNow: vi.fn() },
    } as any;
    const bus = new EventBus();
    return { appService, syncService, bus };
}

describe("NotificationService", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.stubGlobal("window", {
            addEventListener: vi.fn((evt: string, cb: any) => {
                if (evt === "online") onlineCb = cb;
            }),
        });
        mockApp.addListener.mockReset();
        mockApp.getState.mockReset();
        mockApp.getState.mockResolvedValue({ isActive: true });
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        ntfyHolder.last = undefined;
    });

    describe("start", () => {
        it("starts a poll timer per autoSync app and registers lifecycle hooks", async () => {
            const { appService, syncService, bus } = makeServices([
                fakeApp({ database: "a", pollIntervalMinutes: 1 }),
                fakeApp({ database: "b", pollIntervalMinutes: 2 }),
                fakeApp({ database: "skipped", autoSync: false }),
                fakeApp({ database: "", autoSync: true }),
                fakeApp({ database: "zero", pollIntervalMinutes: 0 }),
            ]);
            const svc = new NotificationService(syncService, appService, bus, network);
            svc.start();
            await Promise.resolve(); await Promise.resolve();
            expect(mockApp.addListener).toHaveBeenCalledWith(
                "appStateChange", expect.any(Function),
            );
            expect(network.onReconnect).toHaveBeenCalledWith(expect.any(Function));

            await vi.advanceTimersByTimeAsync(60_001);
            const usedDbs = syncService.pullDue.mock.calls
                .map((c: any) => c[0].database);
            expect(usedDbs).toEqual(["a"]);
            // The tick is skipped, when its turn comes, by a pull of the server within half the interval
            expect(syncService.pullDue.mock.calls[0][1]).toEqual({ skipIfPulledWithinMs: 30_000 });
        });

        it("a tick pulls only, then reloads the notes and announces what it brought", async () => {
            const { appService, syncService, bus } = makeServices([
                fakeApp({ database: "a", pollIntervalMinutes: 1 }),
            ]);
            // A pending note does not make a tick push it
            syncService.pendingNoteIds.mockResolvedValue(["typed"]);
            syncService.pullDue.mockResolvedValueOnce({
                pushed: 0, pulled: 2, errors: [], pulledNoteIds: ["n1", "n2"], conflictNoteIds: ["n2"],
            });
            const order: string[] = [];
            const handler = vi.fn(() => order.push("run"));
            bus.addEventListener(Events.RELOAD_NOTES, () => order.push("reload"));
            bus.addEventListener(Events.NOTES_PULLED_RUN, handler);

            const svc = new NotificationService(syncService, appService, bus, network);
            svc.start();
            for (let i = 0; i < 60; i++) await Promise.resolve();
            // The launch's own sync of every server is not the tick's
            syncService.syncAll.mockClear();
            await vi.advanceTimersByTimeAsync(60_001);

            expect(syncService.pullDue).toHaveBeenCalledTimes(1);
            expect(syncService.syncAll).not.toHaveBeenCalled();
            expect(order).toEqual(["reload", "run"]);
            expect((handler.mock.calls[0] as any)[0].detail).toEqual({ noteIds: ["n1", "n2"], conflictNoteIds: ["n2"] });
        });

        it("a tick that brought nothing reloads nothing and says nothing", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a", pollIntervalMinutes: 1 })]);
            const reload = vi.fn();
            const run = vi.fn();
            bus.addEventListener(Events.RELOAD_NOTES, reload);
            bus.addEventListener(Events.NOTES_PULLED_RUN, run);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            await vi.advanceTimersByTimeAsync(60_001);
            expect(syncService.pullDue).toHaveBeenCalledTimes(1);
            expect(reload).not.toHaveBeenCalled();
            expect(run).not.toHaveBeenCalled();
        });

        it("a tick reads the app again: one switched to manual sync since is not pulled", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a", pollIntervalMinutes: 1 })]);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            appService.getApps.mockResolvedValue([fakeApp({ database: "a", autoSync: false, pollIntervalMinutes: 1 })]);
            await vi.advanceTimersByTimeAsync(60_001);
            expect(syncService.pullDue).not.toHaveBeenCalled();
        });

        it("two reloads that overlap arm one timer per app, not two", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a", pollIntervalMinutes: 1 })]);
            const svc = new NotificationService(syncService, appService, bus, network);
            svc.start();
            await Promise.all([svc.reload(), svc.reload()]);
            for (let i = 0; i < 20; i++) await Promise.resolve();
            await vi.advanceTimersByTimeAsync(60_001);
            expect(syncService.pullDue).toHaveBeenCalledTimes(1);
        });

        it("opens a ntfy stream for every app with url, topic, automatic sync and a database", async () => {
            const { appService, syncService, bus } = makeServices([
                fakeApp({ database: "noNtfy" }),
                fakeApp({ database: "a", ntfyUrl: "https://ntfy.x", ntfyTopic: "T", ntfyToken: "tok" }),
                fakeApp({ database: "b", ntfyUrl: "https://ntfy.y", ntfyTopic: "U" }),
                // Automatic sync off is fully manual: no stream wakes it
                fakeApp({ database: "manual", autoSync: false, ntfyUrl: "https://ntfy.x", ntfyTopic: "M" }),
                fakeApp({ database: "", ntfyUrl: "https://ntfy.x", ntfyTopic: "N" }),
            ]);
            const svc = new NotificationService(syncService, appService, bus, network);
            svc.start();
            for (let i = 0; i < 5; i++) await Promise.resolve();
            expect(ntfyHolder.last.setSubscriptions).toHaveBeenCalledTimes(1);
            expect(ntfyHolder.last.setSubscriptions.mock.calls[0][0]).toEqual([
                { configId: "https://odoo|u|a", url: "https://ntfy.x", topic: "T", token: "tok" },
                { configId: "https://odoo|u|b", url: "https://ntfy.y", topic: "U", token: undefined },
            ]);
        });

        it("reopens the streams under the new http option when it changes", async () => {
            const { appService, syncService, bus } = makeServices([
                fakeApp({ database: "a", ntfyUrl: "http://ntfy.lan", ntfyTopic: "t" }),
            ]);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 5; i++) await Promise.resolve();
            const opened = ntfyHolder.last.setSubscriptions.mock.calls.length;
            setHttpAllowed(true);
            for (let i = 0; i < 5; i++) await Promise.resolve();
            expect(ntfyHolder.last.disconnect).toHaveBeenCalled();
            expect(ntfyHolder.last.setSubscriptions.mock.calls.length).toBe(opened + 1);
        });

        it("closes every stream when no app has ntfy configured", async () => {
            const { appService, syncService, bus } = makeServices([
                fakeApp({ database: "x" }),
            ]);
            const svc = new NotificationService(syncService, appService, bus, network);
            svc.start();
            for (let i = 0; i < 5; i++) await Promise.resolve();
            expect(ntfyHolder.last.setSubscriptions).toHaveBeenCalledWith([], expect.any(Function));
        });
    });

    describe("appStateChange", () => {
        it("stops polling and disconnects NTFY when app goes inactive", async () => {
            const { appService, syncService, bus } = makeServices([
                fakeApp({ database: "a", pollIntervalMinutes: 1 }),
            ]);
            const svc = new NotificationService(syncService, appService, bus, network);
            svc.start();
            await Promise.resolve(); await Promise.resolve();

            publishPending.mockClear();
            appStateCb!({ isActive: false });
            await Promise.resolve();
            expect(ntfyHolder.last.disconnect).toHaveBeenCalled();
            // Going to the background tells the native job what still waits
            expect(publishPending).toHaveBeenCalledWith(syncService.db, false);

            await vi.advanceTimersByTimeAsync(120_000);
            expect(syncService.pullDue).not.toHaveBeenCalled();
        });

        it("restarts polling and NTFY when app becomes active again", async () => {
            const { appService, syncService, bus } = makeServices([
                fakeApp({
                    database: "a", pollIntervalMinutes: 1,
                    ntfyUrl: "u", ntfyTopic: "t",
                }),
            ]);
            const svc = new NotificationService(syncService, appService, bus, network);
            svc.start();
            await Promise.resolve(); await Promise.resolve();
            const initial = ntfyHolder.last.setSubscriptions.mock.calls.length;

            appStateCb!({ isActive: false });
            await Promise.resolve();
            appStateCb!({ isActive: true });
            await Promise.resolve(); await Promise.resolve();

            expect(ntfyHolder.last.setSubscriptions.mock.calls.length).toBeGreaterThan(initial);
            expect(publishPending).toHaveBeenLastCalledWith(syncService.db, true);
        });

        it("opens no stream when the app went to the background while the apps were read", async () => {
            const { appService, syncService, bus } = makeServices([
                fakeApp({ database: "a", ntfyUrl: "u", ntfyTopic: "t" }),
            ]);
            let release!: (apps: any[]) => void;
            appService.getApps.mockReturnValueOnce(new Promise((r) => { release = r; }));
            const svc = new NotificationService(syncService, appService, bus, network);
            svc.start();
            appStateCb!({ isActive: false });
            release([fakeApp({ database: "a", ntfyUrl: "u", ntfyTopic: "t" })]);
            for (let i = 0; i < 10; i++) await Promise.resolve();
            expect(ntfyHolder.last.setSubscriptions).not.toHaveBeenCalled();
        });
    });

    describe("network restore", () => {
        it("syncs all apps with a database and reloads notes", async () => {
            const { appService, syncService, bus } = makeServices([
                fakeApp({ database: "a" }),
                fakeApp({ database: "" }),
                fakeApp({ database: "c" }),
            ]);
            const handler = vi.fn();
            bus.addEventListener(Events.RELOAD_NOTES, handler);

            const svc = new NotificationService(syncService, appService, bus, network);
            svc.start();
            await Promise.resolve(); await Promise.resolve();

            onlineCb!();
            for (let i = 0; i < 20; i++) await Promise.resolve();

            expect(flushSyncs(syncService)).toHaveLength(2);
            expect(flushSyncs(syncService).every((c: any[]) => c[2]?.force === true)).toBe(true);
            expect(handler).toHaveBeenCalledTimes(1);
        });

        it("restarts the ntfy waits instead of reopening every stream", async () => {
            const { appService, syncService, bus } = makeServices([
                fakeApp({ database: "a", ntfyUrl: "u", ntfyTopic: "t" }),
            ]);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            const opened = ntfyHolder.last.setSubscriptions.mock.calls.length;
            onlineCb!();
            for (let i = 0; i < 40; i++) await Promise.resolve();
            expect(ntfyHolder.last.resetBackoff).toHaveBeenCalledTimes(1);
            expect(ntfyHolder.last.setSubscriptions.mock.calls.length).toBe(opened);
        });

        it("syncs again an app a later pull queued notes for", async () => {
            const { appService, syncService, bus } = makeServices([
                fakeApp({ database: "a" }),
                fakeApp({ database: "c" }),
            ]);
            const svc = new NotificationService(syncService, appService, bus, network);
            svc.start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            syncService.pendingNoteIds.mockResolvedValueOnce(["n1"]).mockResolvedValueOnce([]);

            onlineCb!();
            for (let i = 0; i < 20; i++) await Promise.resolve();

            expect(flushSyncs(syncService)).toHaveLength(3);
            // The second pass waits out retry delays
            expect(flushSyncs(syncService)[2][2]).toEqual({ force: false });
        });
    });

    describe("due work", () => {
        it("plans track uploads before looking for due work", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(syncService.planTrackUploads).toHaveBeenCalledTimes(1);
            expect(syncService.planTrackUploads.mock.invocationCallOrder[0])
                .toBeLessThan(syncService.hasDueWork.mock.invocationCallOrder[0]);
        });

        it("queues the notes « Synchroniser toutes les notes » sends before looking for due work", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(syncService.planSyncAll).toHaveBeenCalledTimes(1);
            expect(syncService.planSyncAll.mock.invocationCallOrder[0])
                .toBeLessThan(syncService.hasDueWork.mock.invocationCallOrder[0]);
        });

        it("a finished track starts a flush", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            syncService.planTrackUploads.mockClear();
            bus.trigger(Events.TRACK_FINISHED, { entryId: "e1" });
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(syncService.planTrackUploads).toHaveBeenCalledTimes(1);
        });

        it("queued outbox rows start a flush", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            syncService.planTrackUploads.mockClear();
            bus.trigger(Events.OUTBOX_QUEUED, {});
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(syncService.planTrackUploads).toHaveBeenCalledTimes(1);
        });

        it("plans nothing offline", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            network.isOnline.mockResolvedValue(false);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            bus.trigger(Events.TRACK_FINISHED, { entryId: "e1" });
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(syncService.planTrackUploads).not.toHaveBeenCalled();
        });

        it("syncs at startup only the apps with due work, retry delays respected", async () => {
            const { appService, syncService, bus } = makeServices([
                fakeApp({ database: "a" }),
                fakeApp({ database: "b" }),
            ]);
            syncService.hasDueWork.mockImplementation(async (id: string) => id.endsWith("|b"));
            const handler = vi.fn();
            bus.addEventListener(Events.RELOAD_NOTES, handler);

            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();

            expect(flushSyncs(syncService)).toHaveLength(1);
            expect(flushSyncs(syncService)[0][0].database).toBe("b");
            expect(flushSyncs(syncService)[0][2]).toEqual({ force: false });
            expect(handler).toHaveBeenCalledTimes(1);
        });

        it("syncs again a server a later server's pull queued notes for, not one pending for its own reason", async () => {
            const { appService, syncService, bus } = makeServices([
                fakeApp({ database: "a" }),
                fakeApp({ database: "b" }),
            ]);
            syncService.hasDueWork.mockResolvedValue(true);
            // a keeps a held note (h); b's sync pulls a change that queues n1 on a
            const pending: Record<string, string[]> = { a: ["h"], b: [] };
            syncService.pendingNoteIds.mockImplementation(async (id: string) => pending[id.split("|").pop()!]);
            syncService.syncAll.mockImplementation(async (creds: any) => {
                if (creds.database === "b") pending.a = ["h", "n1"];
                if (creds.database === "a" && pending.a.includes("n1")) pending.a = ["h"];
            });

            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 40; i++) await Promise.resolve();

            expect(flushSyncs(syncService).map((c: any[]) => c[0].database)).toEqual(["a", "b", "a"]);
        });

        it("syncs the servers with due work, retry delays respected, when the device moves onto Wi-Fi", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" }), fakeApp({ database: "b" })]);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(flushSyncs(syncService)).toEqual([]);

            syncService.hasDueWork.mockImplementation(async (id: string) => id.endsWith("|a"));
            wifiCb!();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(flushSyncs(syncService).map((c: any[]) => [c[0].database, c[2]])).toEqual([["a", { force: false }]]);
        });

        it("does not sync a server that was not due for notes it already waited for", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" }), fakeApp({ database: "b" })]);
            syncService.hasDueWork.mockImplementation(async (id: string) => id.endsWith("|a"));
            syncService.pendingNoteIds.mockImplementation(async (id: string) => (id.endsWith("|b") ? ["waiting"] : []));
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 40; i++) await Promise.resolve();
            expect(flushSyncs(syncService).map((c: any[]) => c[0].database)).toEqual(["a"]);
        });

        it("runs a flush asked during another once after it, not beside it", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            syncService.hasDueWork.mockResolvedValue(true);
            let release!: () => void;
            syncService.syncAll.mockImplementationOnce(() => new Promise<void>((r) => { release = r; }));
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(flushSyncs(syncService)).toHaveLength(1);

            wifiCb!();
            wifiCb!();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(flushSyncs(syncService)).toHaveLength(1);
            release();
            for (let i = 0; i < 40; i++) await Promise.resolve();
            expect(flushSyncs(syncService)).toHaveLength(2);
        });

        it("syncs due work again when the app returns to the foreground", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(flushSyncs(syncService)).toEqual([]);

            syncService.hasDueWork.mockResolvedValue(true);
            appStateCb!({ isActive: true });
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(flushSyncs(syncService)).toHaveLength(1);
        });

        it("retries a failed creation at its retry time while the app stays open", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            syncService.nextRetryAt.mockResolvedValue(new Date(Date.now() + 30_000).toISOString());
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(flushSyncs(syncService)).toEqual([]);

            syncService.hasDueWork.mockResolvedValue(true);
            syncService.nextRetryAt.mockResolvedValue(null);
            await vi.advanceTimersByTimeAsync(29_000);
            expect(flushSyncs(syncService)).toEqual([]);
            await vi.advanceTimersByTimeAsync(2_500);
            expect(flushSyncs(syncService)).toHaveLength(1);
            expect(flushSyncs(syncService)[0][2]).toEqual({ force: false });
        });

        it("network restore reconnects the chat buses and flushes chat, forced, before the notes sync", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            syncService.chat.flushAll.mockClear();
            const order: string[] = [];
            syncService.chat.reconnectNow.mockImplementation(() => order.push("reconnect"));
            syncService.chat.flushAll.mockImplementation(async () => { order.push("chat"); });
            syncService.syncAll.mockImplementation(async () => { order.push("notes"); });
            onlineCb!();
            for (let i = 0; i < 40; i++) await Promise.resolve();
            expect(syncService.chat.flushAll).toHaveBeenCalledTimes(1);
            expect(syncService.chat.flushAll).toHaveBeenCalledWith({ force: true });
            expect(order.slice(0, 3)).toEqual(["reconnect", "chat", "notes"]);
        });

        it("a chat flush that throws still arms the retry timer", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            syncService.chat.flushAll.mockRejectedValue(new Error("chat down"));
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 40; i++) await Promise.resolve();
            expect(syncService.nextRetryAt).toHaveBeenCalled();
        });

        it("retry timer counts chat rows: a due chat row is flushed once, the timer is not re-armed", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            // nextRetryAt reads the whole outbox, chat rows included; hasDueWork skips them
            const dueAt = Date.now() + 30_000;
            let failedChatRowAt: string | null = new Date(dueAt).toISOString();
            syncService.nextRetryAt.mockImplementation(async () => failedChatRowAt);
            // The flush drains the row only once it is due (as ChatOutbox.flush does)
            syncService.chat.flushAll.mockImplementation(async () => {
                if (Date.now() >= dueAt) failedChatRowAt = null;
            });
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            syncService.chat.flushAll.mockClear();

            await vi.advanceTimersByTimeAsync(29_000);
            expect(syncService.chat.flushAll).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(2_500);
            expect(syncService.chat.flushAll).toHaveBeenCalledTimes(1);
            await vi.advanceTimersByTimeAsync(10_000);
            expect(syncService.chat.flushAll).toHaveBeenCalledTimes(1);
        });
    });

    describe("chat outbox at open", () => {
        it("the launch flushes the chat outbox once, its retry delays skipped", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(syncService.chat.flushAll).toHaveBeenCalledTimes(1);
            expect(syncService.chat.flushAll).toHaveBeenCalledWith({ force: true });
        });

        it("coming back to the foreground flushes the chat outbox, its retry delays skipped", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            appStateCb!({ isActive: false });
            syncService.chat.flushAll.mockClear();
            appStateCb!({ isActive: true });
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(syncService.chat.flushAll).toHaveBeenCalledTimes(1);
            expect(syncService.chat.flushAll).toHaveBeenCalledWith({ force: true });
        });

        it("a resume during the launch's flush runs one forced flush after it, not a third", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            let release!: () => void;
            syncService.chat.flushAll.mockImplementationOnce(() => new Promise<void>((r) => { release = r; }));
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            appStateCb!({ isActive: true });
            appStateCb!({ isActive: true });
            release();
            for (let i = 0; i < 40; i++) await Promise.resolve();
            expect(syncService.chat.flushAll.mock.calls).toEqual([[{ force: true }], [{ force: true }]]);
        });

        it("the retry timer and Wi-Fi keep the retry delays", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            syncService.chat.flushAll.mockClear();
            wifiCb!();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(syncService.chat.flushAll.mock.calls).toEqual([[{ force: false }]]);
        });
    });

    describe("ChatLifecycle", () => {
        const fakeChat = () => ({
            startRealtime: vi.fn().mockResolvedValue(undefined),
            stopRealtime: vi.fn(),
            startSourceRealtime: vi.fn().mockResolvedValue(undefined),
            stopSourceRealtime: vi.fn(),
            forgetSource: vi.fn().mockResolvedValue(undefined),
            needsPassword: vi.fn().mockResolvedValue(false),
            push: { start: vi.fn().mockResolvedValue(undefined), newSession: vi.fn() },
            pushActions: { start: vi.fn(), drain: vi.fn().mockResolvedValue({ applied: [], kept: [] }) },
        }) as any;

        it("going inactive stops realtime, active starts it", async () => {
            makeServices([]);
            const chat = fakeChat();
            await new ChatLifecycle(chat).start();
            expect(chat.push.start).toHaveBeenCalledTimes(1);
            expect(chat.push.newSession).toHaveBeenCalledTimes(1);
            expect(chat.startRealtime).toHaveBeenCalledTimes(1);
            expect(chat.startRealtime).toHaveBeenCalledWith(nativeTransport);
            expect(chat.pushActions.start).toHaveBeenCalledTimes(1);
            await vi.waitFor(() => expect(chat.pushActions.drain).toHaveBeenCalledTimes(1));

            appStateCb!({ isActive: false });
            expect(chat.stopRealtime).toHaveBeenCalledTimes(1);
            appStateCb!({ isActive: true });
            expect(chat.startRealtime).toHaveBeenCalledTimes(2);
            await vi.waitFor(() => expect(chat.pushActions.drain).toHaveBeenCalledTimes(2));
            expect(chat.pushActions.start).toHaveBeenCalledTimes(1);
        });

        it("a cold start in the background opens no socket until the app comes forward", async () => {
            makeServices([]);
            mockApp.getState.mockResolvedValue({ isActive: false });
            const chat = fakeChat();
            await new ChatLifecycle(chat).start();
            expect(chat.startRealtime).not.toHaveBeenCalled();
            appStateCb!({ isActive: true });
            expect(chat.startRealtime).toHaveBeenCalledTimes(1);
        });

        it("a state change reported before the state is read wins over the read", async () => {
            makeServices([]);
            let answer!: (s: { isActive: boolean }) => void;
            mockApp.getState.mockReturnValue(new Promise((r) => { answer = r; }));
            const chat = fakeChat();
            const starting = new ChatLifecycle(chat).start();
            appStateCb!({ isActive: false });
            answer({ isActive: true });
            await starting;
            expect(chat.startRealtime).not.toHaveBeenCalled();
            expect(chat.stopRealtime).toHaveBeenCalledTimes(1);
        });

        it("an application change restarts only its own bus while active, a deletion erases its chat", async () => {
            makeServices([]);
            const chat = fakeChat();
            const order: string[] = [];
            chat.stopSourceRealtime.mockImplementation((id: string) => order.push("stop " + id));
            chat.forgetSource.mockImplementation(async (id: string) => { order.push("forget " + id); });
            chat.startSourceRealtime.mockImplementation(async (id: string) => { order.push("start " + id); });
            const life = new ChatLifecycle(chat);
            await life.start();
            chat.startRealtime.mockClear();
            order.length = 0;
            const id = "https://a|u|db";
            await life.applicationsChanged({ kind: "add", configId: id, realtimeRelevant: true });
            expect(order).toEqual(["start " + id]);
            order.length = 0;
            await life.applicationsChanged({ kind: "edit", configId: id, realtimeRelevant: true });
            expect(order).toEqual(["stop " + id, "start " + id]);
            order.length = 0;
            await life.applicationsChanged({ kind: "edit", configId: "https://a|u|new", previousConfigId: id, realtimeRelevant: true });
            expect(order).toEqual(["stop " + id, "start https://a|u|new"]);
            // autoSync, poll interval and ntfy edits restart no bus
            order.length = 0;
            await life.applicationsChanged({ kind: "edit", configId: id, realtimeRelevant: false });
            expect(order).toEqual([]);
            await life.applicationsChanged({ kind: "delete", configId: id, realtimeRelevant: true });
            expect(order).toEqual(["forget " + id]);
            expect(chat.startRealtime).not.toHaveBeenCalled();
            expect(chat.stopRealtime).not.toHaveBeenCalled();
            // In the background a change starts nothing
            appStateCb!({ isActive: false });
            order.length = 0;
            await life.applicationsChanged({ kind: "edit", configId: id, realtimeRelevant: true });
            expect(order).toEqual(["stop " + id]);
        });

        it("re-arms the retry timer when a row fails elsewhere (a tap on sync)", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();

            syncService.nextRetryAt.mockResolvedValue(new Date(Date.now() + 30_000).toISOString());
            syncService.onRetryScheduled(new Date(Date.now() + 30_000).toISOString());
            for (let i = 0; i < 20; i++) await Promise.resolve();
            syncService.hasDueWork.mockResolvedValue(true);
            syncService.nextRetryAt.mockResolvedValue(null);
            await vi.advanceTimersByTimeAsync(31_500);
            expect(flushSyncs(syncService)).toHaveLength(1);
        });

        it("a retry time already past arms the timer no sooner than 5 s: no flush every second", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            // A row the flush cannot start stays failed with a time already past
            syncService.nextRetryAt.mockImplementation(async () => new Date(Date.now() - 1_000).toISOString());
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            syncService.chat.flushAll.mockClear();
            await vi.advanceTimersByTimeAsync(4_900);
            expect(syncService.chat.flushAll).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(5_100);
            expect(syncService.chat.flushAll).toHaveBeenCalledTimes(2);
            await vi.advanceTimersByTimeAsync(20_000);
            expect(syncService.chat.flushAll).toHaveBeenCalledTimes(6);
        });

        it("arms no timer when the app went to the background while it was computed", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            let release!: (v: string) => void;
            syncService.nextRetryAt.mockReturnValueOnce(new Promise<string>((r) => { release = r; }));
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            appStateCb!({ isActive: false });
            release(new Date(Date.now() + 30_000).toISOString());
            for (let i = 0; i < 20; i++) await Promise.resolve();
            syncService.hasDueWork.mockResolvedValue(true);
            await vi.advanceTimersByTimeAsync(60_000);
            expect(flushSyncs(syncService)).toEqual([]);
        });

        it("drops the retry timer when the app goes to the background", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            syncService.nextRetryAt.mockResolvedValue(new Date(Date.now() + 30_000).toISOString());
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            syncService.hasDueWork.mockResolvedValue(true);
            appStateCb!({ isActive: false });
            await vi.advanceTimersByTimeAsync(60_000);
            expect(flushSyncs(syncService)).toEqual([]);
        });

        it("does nothing while offline", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            network.isOnline.mockResolvedValue(false);
            syncService.hasDueWork.mockResolvedValue(true);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(syncService.hasDueWork).not.toHaveBeenCalled();
            expect(flushSyncs(syncService)).toEqual([]);
        });
    });

    describe("NTFY-triggered pull", () => {
        it("pulls, 1.5 s after the message, the app it is for, and pushes nothing", async () => {
            const { appService, syncService, bus } = makeServices([
                fakeApp({ database: "a", ntfyUrl: "u", ntfyTopic: "t", pollIntervalMinutes: 99 }),
                fakeApp({ database: "b", ntfyUrl: "u", ntfyTopic: "t2", pollIntervalMinutes: 99 }),
            ]);
            syncService.pendingNoteIds.mockResolvedValue(["typed"]);
            syncService.pullDue.mockResolvedValueOnce({
                pushed: 0, pulled: 1, errors: [], pulledNoteIds: ["n7"], conflictNoteIds: [],
            });
            const handler = vi.fn();
            bus.addEventListener(Events.NOTES_PULLED_RUN, handler);

            const svc = new NotificationService(syncService, appService, bus, network);
            svc.start();
            for (let i = 0; i < 60; i++) await Promise.resolve();
            // The launch's own sync of every server is not the message's
            syncService.syncAll.mockClear();

            const receivedAt = Date.now();
            ntfyHolder.last._onMessage!("https://odoo|u|b");
            await vi.advanceTimersByTimeAsync(1_499);
            expect(syncService.pullDue).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(1);

            expect(syncService.pullDue).toHaveBeenCalledTimes(1);
            expect(syncService.pullDue.mock.calls[0][0].database).toBe("b");
            // Skipped when its turn comes if a pull began since the message
            expect(syncService.pullDue.mock.calls[0][1]).toEqual({ skipIfPulledSince: receivedAt });
            expect(syncService.syncAll).not.toHaveBeenCalled();
            expect(handler).toHaveBeenCalledTimes(1);
            expect((handler.mock.calls[0][0] as CustomEvent).detail).toEqual({ noteIds: ["n7"], conflictNoteIds: [] });
        });

        it("ignores a message for an app gone or switched to manual sync since", async () => {
            const { appService, syncService, bus } = makeServices([
                fakeApp({ database: "a", ntfyUrl: "u", ntfyTopic: "t", pollIntervalMinutes: 99 }),
            ]);
            const svc = new NotificationService(syncService, appService, bus, network);
            svc.start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            appService.getApps.mockResolvedValue([
                fakeApp({ database: "a", autoSync: false, ntfyUrl: "u", ntfyTopic: "t" }),
            ]);
            ntfyHolder.last._onMessage!("https://odoo|u|a");
            ntfyHolder.last._onMessage!("https://odoo|u|gone");
            await vi.advanceTimersByTimeAsync(20_000);
            expect(syncService.pullDue).not.toHaveBeenCalled();
        });
    });

    describe("wake", () => {
        const A = "https://odoo|u|a";

        async function started(apps = [fakeApp({ database: "a", pollIntervalMinutes: 99 })]) {
            const services = makeServices(apps);
            const svc = new NotificationService(services.syncService, services.appService, services.bus, network);
            svc.start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            return { svc, ...services };
        }

        it("coalesces a ntfy and a bus notice of one write within 1.5 s", async () => {
            const { svc, syncService } = await started();
            svc.wake(A, "ntfy");
            await vi.advanceTimersByTimeAsync(500);
            svc.wake(A, "bus");
            await vi.advanceTimersByTimeAsync(1_000);
            expect(syncService.pullDue).toHaveBeenCalledTimes(1);
            await vi.advanceTimersByTimeAsync(30_000);
            expect(syncService.pullDue).toHaveBeenCalledTimes(1);
        });

        it("notices during a pull give one pull more after it, not one each", async () => {
            const { svc, syncService } = await started();
            let release!: () => void;
            syncService.pullDue.mockImplementationOnce(() => new Promise((r) => {
                release = () => r({ pushed: 0, pulled: 0, errors: [], pulledNoteIds: [], conflictNoteIds: [] });
            }));
            svc.wake(A, "ntfy");
            await vi.advanceTimersByTimeAsync(1_500);
            expect(syncService.pullDue).toHaveBeenCalledTimes(1);
            svc.wake(A, "ntfy");
            svc.wake(A, "bus");
            svc.wake(A, "ntfy");
            await vi.advanceTimersByTimeAsync(5_000);
            expect(syncService.pullDue).toHaveBeenCalledTimes(1);
            release();
            await vi.advanceTimersByTimeAsync(30_000);
            expect(syncService.pullDue).toHaveBeenCalledTimes(2);
        });

        it("a notice within 10 s of the last pull goes at the end of the 10 s, not lost", async () => {
            const { svc, syncService } = await started();
            syncService.lastPullAt.mockReturnValue(Date.now() - 2_000);
            const noticeAt = Date.now();
            svc.wake(A, "ntfy");
            await vi.advanceTimersByTimeAsync(7_999);
            expect(syncService.pullDue).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(1);
            expect(syncService.pullDue).toHaveBeenCalledTimes(1);
            // Skipped when its turn comes only if a pull began since the notice
            expect(syncService.pullDue.mock.calls[0][1]).toEqual({ skipIfPulledSince: noticeAt });
        });

        it("a notice absorbed by a waiting one moves the guard to its own time", async () => {
            const { svc, syncService } = await started();
            // 6 s left of the 10 s since the last pull
            syncService.lastPullAt.mockReturnValue(Date.now() - 4_000);
            svc.wake(A, "ntfy");
            await vi.advanceTimersByTimeAsync(2_000);
            // A pull begun between the two notices may have missed the second write
            const second = Date.now();
            svc.wake(A, "bus");
            await vi.advanceTimersByTimeAsync(4_000);
            expect(syncService.pullDue).toHaveBeenCalledTimes(1);
            expect(syncService.pullDue.mock.calls[0][1]).toEqual({ skipIfPulledSince: second });
        });

        it("the run after notices during a run is guarded by the latest of them", async () => {
            const { svc, syncService } = await started();
            let release!: () => void;
            syncService.pullDue.mockImplementationOnce(() => new Promise((r) => {
                release = () => r({ pushed: 0, pulled: 0, errors: [], pulledNoteIds: [], conflictNoteIds: [] });
            }));
            svc.wake(A, "ntfy");
            await vi.advanceTimersByTimeAsync(1_500);
            svc.wake(A, "ntfy");
            await vi.advanceTimersByTimeAsync(1_000);
            const latest = Date.now();
            svc.wake(A, "bus");
            release();
            await vi.advanceTimersByTimeAsync(30_000);
            expect(syncService.pullDue).toHaveBeenCalledTimes(2);
            expect(syncService.pullDue.mock.calls[1][1]).toEqual({ skipIfPulledSince: latest });
        });

        it("the pull after notices during a pull waits for the 10 s since that pull", async () => {
            const { svc, syncService } = await started();
            let release!: () => void;
            syncService.pullDue.mockImplementationOnce(() => new Promise((r) => {
                release = () => r({ pushed: 0, pulled: 0, errors: [], pulledNoteIds: [], conflictNoteIds: [] });
            }));
            svc.wake(A, "ntfy");
            await vi.advanceTimersByTimeAsync(1_500);
            const began = Date.now();
            syncService.lastPullAt.mockReturnValue(began);
            svc.wake(A, "ntfy");
            await vi.advanceTimersByTimeAsync(1_000);
            release();
            // 10 s after the pull began: 1 s gone already
            await vi.advanceTimersByTimeAsync(8_999);
            expect(syncService.pullDue).toHaveBeenCalledTimes(1);
            await vi.advanceTimersByTimeAsync(1);
            expect(syncService.pullDue).toHaveBeenCalledTimes(2);
        });

        it("a poll tick while a notice waits is absorbed by it", async () => {
            const { svc, syncService } = await started();
            svc.wake(A, "ntfy");
            svc.wake(A, "poll");
            await vi.advanceTimersByTimeAsync(1_500);
            expect(syncService.pullDue).toHaveBeenCalledTimes(1);
        });

        it("does nothing offline, in the background or without automatic sync", async () => {
            const { svc, syncService, appService } = await started();
            network.isOnline.mockResolvedValue(false);
            svc.wake(A, "ntfy");
            await vi.advanceTimersByTimeAsync(2_000);
            expect(syncService.pullDue).not.toHaveBeenCalled();

            network.isOnline.mockResolvedValue(true);
            appStateCb!({ isActive: false });
            svc.wake(A, "ntfy");
            await vi.advanceTimersByTimeAsync(2_000);
            expect(syncService.pullDue).not.toHaveBeenCalled();

            appStateCb!({ isActive: true });
            for (let i = 0; i < 20; i++) await Promise.resolve();
            appService.getApps.mockResolvedValue([fakeApp({ database: "a", autoSync: false })]);
            svc.wake(A, "ntfy");
            svc.wake("https://odoo|u|gone", "ntfy");
            await vi.advanceTimersByTimeAsync(2_000);
            expect(syncService.pullDue).not.toHaveBeenCalled();
        });

        it("going to the background drops a notice waiting for its window", async () => {
            const { svc, syncService } = await started();
            svc.wake(A, "ntfy");
            appStateCb!({ isActive: false });
            await vi.advanceTimersByTimeAsync(5_000);
            expect(syncService.pullDue).not.toHaveBeenCalled();
        });

        it("a failed pull only warns, and the next notice pulls again", async () => {
            const { svc, syncService } = await started();
            const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
            syncService.pullDue.mockRejectedValueOnce(new Error("unreachable"));
            svc.wake(A, "ntfy");
            await vi.advanceTimersByTimeAsync(1_500);
            expect(warn).toHaveBeenCalled();
            svc.wake(A, "ntfy");
            await vi.advanceTimersByTimeAsync(1_500);
            expect(syncService.pullDue).toHaveBeenCalledTimes(2);
        });
    });

    describe("return to the foreground", () => {
        /** The syncAll calls a return to the foreground makes: the only ones with a freshness guard. */
        const resumeSyncs = (syncService: any) => syncService.syncAll.mock.calls.filter((c: any[]) =>
            c[2]?.skipIfPulledWithinMs !== undefined || c[2]?.skipIfPulledSince !== undefined);

        it("the launch flushes the due work, then syncs every server with automatic sync, 60 s gap", async () => {
            const { appService, syncService, bus } = makeServices([
                fakeApp({ database: "a" }),
                fakeApp({ database: "b" }),
                fakeApp({ database: "manual", autoSync: false }),
                fakeApp({ database: "" }),
            ]);
            syncService.hasDueWork.mockImplementation(async (id: string) => id.endsWith("|b"));
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 60; i++) await Promise.resolve();
            expect(syncService.syncAll.mock.calls.map((c: any[]) => [c[0].database, c[2]])).toEqual([
                ["b", { force: false }],
                ["a", { force: false, skipIfPulledWithinMs: 60_000 }],
                ["b", { force: false, skipIfPulledWithinMs: 60_000 }],
            ]);
        });

        it("coming back syncs every server after the flush has ended, one after the other", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" }), fakeApp({ database: "b" })]);
            const svc = new NotificationService(syncService, appService, bus, network);
            svc.start();
            for (let i = 0; i < 60; i++) await Promise.resolve();
            appStateCb!({ isActive: false });
            syncService.syncAll.mockClear();
            syncService.hasDueWork.mockResolvedValue(true);
            let releaseFlush!: () => void;
            syncService.syncAll.mockImplementationOnce(() => new Promise<void>((r) => { releaseFlush = r; }));
            let releaseResume!: () => void;
            syncService.syncAll.mockImplementationOnce(async () => {})
                .mockImplementationOnce(() => new Promise<void>((r) => { releaseResume = r; }));
            appStateCb!({ isActive: true });
            for (let i = 0; i < 60; i++) await Promise.resolve();
            expect(resumeSyncs(syncService)).toEqual([]);
            releaseFlush();
            for (let i = 0; i < 60; i++) await Promise.resolve();
            expect(resumeSyncs(syncService).map((c: any[]) => c[0].database)).toEqual(["a"]);
            releaseResume();
            for (let i = 0; i < 60; i++) await Promise.resolve();
            expect(resumeSyncs(syncService).map((c: any[]) => c[0].database)).toEqual(["a", "b"]);
        });

        it("a sync that brought notes reloads them and announces them; one that brought nothing is quiet", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" }), fakeApp({ database: "b" })]);
            syncService.syncAll
                .mockResolvedValueOnce({ pushed: 0, pulled: 1, errors: [], pulledNoteIds: ["n1"], conflictNoteIds: ["n2"] })
                .mockResolvedValueOnce({ pushed: 0, pulled: 0, errors: [], pulledNoteIds: [], conflictNoteIds: [] });
            const reload = vi.fn();
            const run = vi.fn();
            bus.addEventListener(Events.RELOAD_NOTES, reload);
            bus.addEventListener(Events.NOTES_PULLED_RUN, run);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 60; i++) await Promise.resolve();
            expect(reload).toHaveBeenCalledTimes(1);
            expect(run).toHaveBeenCalledTimes(1);
            expect((run.mock.calls[0] as any)[0].detail).toEqual({ noteIds: ["n1"], conflictNoteIds: ["n2"] });
        });

        it("syncs nothing offline, nor once the app went back to the background", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            network.isOnline.mockResolvedValue(false);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 60; i++) await Promise.resolve();
            expect(syncService.syncAll).not.toHaveBeenCalled();

            network.isOnline.mockResolvedValue(true);
            appStateCb!({ isActive: true });
            appStateCb!({ isActive: false });
            for (let i = 0; i < 60; i++) await Promise.resolve();
            expect(resumeSyncs(syncService)).toEqual([]);
        });

        it("wake resume syncs that server alone, its app read again", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            const svc = new NotificationService(syncService, appService, bus, network);
            svc.start();
            for (let i = 0; i < 60; i++) await Promise.resolve();
            syncService.syncAll.mockClear();
            svc.wake("https://odoo|u|a", "resume");
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(syncService.syncAll.mock.calls.map((c: any[]) => [c[0].database, c[2]]))
                .toEqual([["a", { force: false, skipIfPulledWithinMs: 60_000 }]]);
            appService.getApps.mockResolvedValue([fakeApp({ database: "a", autoSync: false })]);
            svc.wake("https://odoo|u|a", "resume");
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(syncService.syncAll).toHaveBeenCalledTimes(1);
        });

        it("a notice dropped going to the background is pulled on the return, whatever the gap", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a", pollIntervalMinutes: 99 })]);
            const svc = new NotificationService(syncService, appService, bus, network);
            svc.start();
            for (let i = 0; i < 60; i++) await Promise.resolve();
            const noticeAt = Date.now();
            svc.wake("https://odoo|u|a", "ntfy");
            await vi.advanceTimersByTimeAsync(500);
            appStateCb!({ isActive: false });
            await vi.advanceTimersByTimeAsync(5_000);
            expect(syncService.pullDue).not.toHaveBeenCalled();
            syncService.syncAll.mockClear();
            // Back: ntfy's since is past that message, the return's sync pulls for it
            appStateCb!({ isActive: true });
            for (let i = 0; i < 60; i++) await Promise.resolve();
            expect(resumeSyncs(syncService).map((c: any[]) => c[2]))
                .toEqual([{ force: false, skipIfPulledSince: noticeAt }]);
            // Served: the next return keeps the 60 s gap
            appStateCb!({ isActive: false });
            syncService.syncAll.mockClear();
            appStateCb!({ isActive: true });
            for (let i = 0; i < 60; i++) await Promise.resolve();
            expect(resumeSyncs(syncService).map((c: any[]) => c[2]))
                .toEqual([{ force: false, skipIfPulledWithinMs: 60_000 }]);
        });

        it("a notice whose pull failed is pulled for on the next return", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a", pollIntervalMinutes: 99 })]);
            vi.spyOn(console, "warn").mockImplementation(() => {});
            const svc = new NotificationService(syncService, appService, bus, network);
            svc.start();
            for (let i = 0; i < 60; i++) await Promise.resolve();
            syncService.pullDue.mockRejectedValueOnce(new Error("unreachable"));
            const noticeAt = Date.now();
            svc.wake("https://odoo|u|a", "ntfy");
            await vi.advanceTimersByTimeAsync(1_500);
            expect(syncService.pullDue).toHaveBeenCalledTimes(1);
            appStateCb!({ isActive: false });
            syncService.syncAll.mockClear();
            appStateCb!({ isActive: true });
            for (let i = 0; i < 60; i++) await Promise.resolve();
            expect(resumeSyncs(syncService).map((c: any[]) => c[2]))
                .toEqual([{ force: false, skipIfPulledSince: noticeAt }]);
        });

        it("a failed sync only warns, and the next server is still synced", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" }), fakeApp({ database: "b" })]);
            const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
            syncService.syncAll.mockRejectedValueOnce(new Error("unreachable"));
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 60; i++) await Promise.resolve();
            expect(warn).toHaveBeenCalled();
            expect(resumeSyncs(syncService).map((c: any[]) => c[0].database)).toEqual(["a", "b"]);
        });
    });

    describe("automatic sync off: manual only", () => {
        const manual = () => [fakeApp({ database: "a" }), fakeApp({ database: "m", autoSync: false })];
        const synced = (syncService: any) => syncService.syncAll.mock.calls.map((c: any[]) => c[0].database);

        it("the launch and a return to the foreground leave its due work for the button", async () => {
            const { appService, syncService, bus } = makeServices(manual());
            syncService.hasDueWork.mockResolvedValue(true);
            syncService.pendingNoteIds.mockImplementation(async (id: string) => (id.endsWith("|m") ? ["waiting"] : []));
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 60; i++) await Promise.resolve();
            appStateCb!({ isActive: true });
            for (let i = 0; i < 60; i++) await Promise.resolve();
            expect(syncService.hasDueWork.mock.calls.map((c: any[]) => c[0])).not.toContain("https://odoo|u|m");
            expect(synced(syncService)).not.toContain("m");
            expect(synced(syncService)).toContain("a");
        });

        it("a network restore does not sync it", async () => {
            const { appService, syncService, bus } = makeServices(manual());
            syncService.pendingNoteIds.mockResolvedValue(["waiting"]);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 60; i++) await Promise.resolve();
            syncService.syncAll.mockClear();
            onlineCb!();
            for (let i = 0; i < 60; i++) await Promise.resolve();
            expect(synced(syncService)).toEqual(["a", "a"]);
        });

        it("syncNow syncs it on the user's tap, retry delays ignored, and announces what came", async () => {
            const { appService, syncService, bus } = makeServices(manual());
            const svc = new NotificationService(syncService, appService, bus, network);
            svc.start();
            for (let i = 0; i < 60; i++) await Promise.resolve();
            syncService.syncAll.mockClear();
            syncService.syncAll.mockResolvedValueOnce({ pushed: 1, pulled: 1, errors: [], pulledNoteIds: ["n1"], conflictNoteIds: [] });
            const run = vi.fn();
            const reload = vi.fn();
            bus.addEventListener(Events.NOTES_PULLED_RUN, run);
            bus.addEventListener(Events.RELOAD_NOTES, reload);
            const result = await svc.syncNow("https://odoo|u|m");
            expect(syncService.syncAll.mock.calls.map((c: any[]) => [c[0].database, c[2]])).toEqual([["m", { force: true }]]);
            expect(result.pulledNoteIds).toEqual(["n1"]);
            expect(reload).toHaveBeenCalledTimes(1);
            expect((run.mock.calls[0] as any)[0].detail).toEqual({ noteIds: ["n1"], conflictNoteIds: [] });
            await expect(svc.syncNow("https://odoo|u|gone")).rejects.toThrow();
        });

        it("Wi-Fi, a finished track or queued rows do not sync it", async () => {
            const { appService, syncService, bus } = makeServices(manual());
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 60; i++) await Promise.resolve();
            syncService.syncAll.mockClear();
            syncService.hasDueWork.mockResolvedValue(true);
            wifiCb!();
            bus.trigger(Events.TRACK_FINISHED, { entryId: "e1" });
            bus.trigger(Events.OUTBOX_QUEUED, {});
            for (let i = 0; i < 60; i++) await Promise.resolve();
            expect(synced(syncService).length).toBeGreaterThan(0);
            expect(synced(syncService)).not.toContain("m");
        });

        it("its failed rows arm no retry timer", async () => {
            const { appService, syncService, bus } = makeServices(manual());
            syncService.nextRetryAt.mockImplementation(async (id: string) =>
                (id.endsWith("|m") ? new Date(Date.now() + 30_000).toISOString() : null));
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 60; i++) await Promise.resolve();
            expect(syncService.nextRetryAt.mock.calls.map((c: any[]) => c[0])).not.toContain("https://odoo|u|m");
            syncService.hasDueWork.mockResolvedValue(true);
            syncService.planSyncAll.mockClear();
            await vi.advanceTimersByTimeAsync(60_000);
            expect(syncService.planSyncAll).not.toHaveBeenCalled();
        });
    });

    describe("pulled notes", () => {
        it("counts once the notes a flush pulled on every server", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" }), fakeApp({ database: "b" })]);
            syncService.hasDueWork.mockResolvedValue(true);
            syncService.syncAll
                .mockResolvedValueOnce({ pulledNoteIds: ["n1", "n2"] })
                .mockResolvedValueOnce({ pulledNoteIds: ["n2", "n3"] });
            const order: string[] = [];
            const handler = vi.fn(() => order.push("run"));
            bus.addEventListener(Events.RELOAD_NOTES, () => order.push("reload"));
            bus.addEventListener(Events.NOTES_PULLED_RUN, handler);

            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 40; i++) await Promise.resolve();

            expect(flushSyncs(syncService)).toHaveLength(2);
            expect(handler).toHaveBeenCalledTimes(1);
            expect((handler.mock.calls[0] as any)[0].detail).toEqual({ noteIds: ["n1", "n2", "n3"], conflictNoteIds: [] });
            expect(order).toEqual(["reload", "run"]);
        });

        it("says nothing after a run that pulled nothing, or whose syncAll gives no result", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" }), fakeApp({ database: "b" })]);
            syncService.hasDueWork.mockResolvedValue(true);
            syncService.syncAll.mockResolvedValueOnce({ pulledNoteIds: [] });
            const handler = vi.fn();
            bus.addEventListener(Events.NOTES_PULLED_RUN, handler);

            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 40; i++) await Promise.resolve();

            // The second server's syncAll resolves undefined (the default mock)
            expect(flushSyncs(syncService)).toHaveLength(2);
            expect(handler).not.toHaveBeenCalled();
        });

        it("a network restore counts its pulled notes too", async () => {
            const { appService, syncService, bus } = makeServices([fakeApp({ database: "a" })]);
            const handler = vi.fn();
            bus.addEventListener(Events.NOTES_PULLED_RUN, handler);
            new NotificationService(syncService, appService, bus, network).start();
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(handler).not.toHaveBeenCalled();

            syncService.syncAll.mockResolvedValueOnce({ pulledNoteIds: ["n1"], conflictNoteIds: ["n9"] });
            onlineCb!();
            for (let i = 0; i < 40; i++) await Promise.resolve();

            expect(handler).toHaveBeenCalledTimes(1);
            expect((handler.mock.calls[0] as any)[0].detail).toEqual({ noteIds: ["n1"], conflictNoteIds: ["n9"] });
        });
    });

    describe("reload", () => {
        it("re-reads apps and restarts NTFY with new config", async () => {
            const { appService, syncService, bus } = makeServices([
                fakeApp({ database: "a", ntfyUrl: "", ntfyTopic: "" }),
            ]);
            const svc = new NotificationService(syncService, appService, bus, network);
            svc.start();
            await Promise.resolve(); await Promise.resolve();
            expect(ntfyHolder.last.setSubscriptions).toHaveBeenLastCalledWith([], expect.any(Function));

            appService.getApps.mockResolvedValue([
                fakeApp({ database: "a", ntfyUrl: "u2", ntfyTopic: "t2" }),
            ]);
            await svc.reload();
            await Promise.resolve();
            expect(ntfyHolder.last.setSubscriptions).toHaveBeenLastCalledWith(
                [{ configId: "https://odoo|u|a", url: "u2", topic: "t2", token: undefined }],
                expect.any(Function),
            );
        });
    });
});
