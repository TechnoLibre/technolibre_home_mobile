import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PermissionState } from "@capacitor/core";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { SecurityLogService } from "../services/security/securityLogService";
import { alertNotice, alertTexts, deviceChangeEntry, syncDeviceChanges } from "../services/security/deviceWatch";
import { RISKY_CHANGE_KINDS } from "../plugins/securityPlugin";
import type { DeviceChange, DeviceChanges } from "../plugins/securityPlugin";
import { groupByDay } from "../components/options/security/log_view";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 2, 10, 17, 0, 0);

const change = (over: Partial<DeviceChange> = {}): DeviceChange => {
    const c = { at: NOW - 60_000, kind: "usb_debugging_on" as const, packageName: null, label: null, risky: true, ...over };
    return { id: `${c.at}:${c.kind}:${c.packageName ?? ""}`, ...c };
};

function plugin(answer: DeviceChanges) {
    return {
        checkDeviceChanges: vi.fn(async () => answer),
        ackDeviceChanges: vi.fn(async (_o: { ids: string[]; dropped: number }) => undefined),
    };
}

let db: DatabaseService;
let log: SecurityLogService;

beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await db.createSecurityLogTable();
    log = new SecurityLogService(db, () => new Date(NOW));
});

describe("syncDeviceChanges", () => {
    it("writes each change once and acks it", async () => {
        const usb = change();
        const a11y = change({
            at: NOW - 3 * DAY, kind: "accessibility_added", packageName: "com.example.reader", label: "Lecteur",
        });
        const p = plugin({ baseline: false, pending: [a11y, usb], dropped: 0 });
        expect(await syncDeviceChanges(p, log)).toBe(2);
        const entries = await log.list();
        expect(entries.map((e) => e.dedupeKey)).toEqual([`device:${usb.id}`, `device:${a11y.id}`]);
        expect(entries.every((e) => e.kind === "device")).toBe(true);
        expect(entries[1]).toMatchObject({
            type: "accessibility_added", at: new Date(a11y.at).toISOString(),
            detail: { packageName: "com.example.reader", label: "Lecteur" },
        });
        expect(groupByDay(entries, "fr").map((g) => g.entries.length)).toEqual([1, 1]);
        expect(p.ackDeviceChanges).toHaveBeenCalledWith({ ids: [a11y.id, usb.id], dropped: 0 });

        expect(await syncDeviceChanges(p, log)).toBe(0);
        expect(await log.list()).toHaveLength(2);
        expect(p.ackDeviceChanges).toHaveBeenLastCalledWith({ ids: [a11y.id, usb.id], dropped: 0 });
    });

    it("a write that fails leaves its change for next time", async () => {
        const first = change();
        const second = change({ kind: "screen_lock_removed", at: NOW - 30_000 });
        const p = plugin({ baseline: false, pending: [first, second], dropped: 0 });
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const real = log.add.bind(log);
        vi.spyOn(log, "add")
            .mockImplementationOnce(async () => { throw new Error("disk full"); })
            .mockImplementation(real);
        await expect(syncDeviceChanges(p, log)).resolves.toBe(1);
        expect(p.ackDeviceChanges).toHaveBeenCalledWith({ ids: [second.id], dropped: 0 });
        expect(warn).toHaveBeenCalled();
        expect(JSON.stringify(warn.mock.calls)).not.toContain("disk full");
        warn.mockRestore();
    });

    it("a check that fails writes nothing and does not throw", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const p = {
            checkDeviceChanges: vi.fn(async (): Promise<DeviceChanges> => { throw new Error("read_failed"); }),
            ackDeviceChanges: vi.fn(async () => undefined),
        };
        await expect(syncDeviceChanges(p, log)).resolves.toBe(0);
        expect(p.ackDeviceChanges).not.toHaveBeenCalled();
        warn.mockRestore();
    });

    it("a risky change is risk, its counterpart info", () => {
        expect(deviceChangeEntry(change()).severity).toBe("risk");
        expect(deviceChangeEntry(change({ kind: "usb_debugging_off", risky: false })).severity).toBe("info");
        expect(deviceChangeEntry(change({ kind: "screen_lock_set", risky: false }))).toMatchObject({
            kind: "device", type: "screen_lock_set", severity: "info",
        });
    });

    it("says how many changes were dropped", async () => {
        const p = plugin({ baseline: false, pending: [], dropped: 3 });
        expect(await syncDeviceChanges(p, log)).toBe(1);
        const entries = await log.list();
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({ kind: "device", type: "changes_dropped", severity: "review" });
        expect(entries[0].detail.count).toBe(3);
        expect(p.ackDeviceChanges).toHaveBeenCalledWith({ ids: [], dropped: 3 });
    });

    it("the baseline writes nothing", async () => {
        const p = plugin({ baseline: true, pending: [], dropped: 0 });
        expect(await syncDeviceChanges(p, log)).toBe(0);
        expect(await log.list()).toEqual([]);
        expect(p.ackDeviceChanges).not.toHaveBeenCalled();
    });

    it("a change older than 90 days is acked, not written", async () => {
        const old = change({ at: NOW - 91 * DAY });
        const p = plugin({ baseline: false, pending: [old], dropped: 0 });
        expect(await syncDeviceChanges(p, log)).toBe(0);
        expect(await log.list()).toEqual([]);
        expect(p.ackDeviceChanges).toHaveBeenCalledWith({ ids: [old.id], dropped: 0 });
    });
});

describe("alert texts", () => {
    it("alert texts exist for every risky kind in fr and en", () => {
        expect(RISKY_CHANGE_KINDS).toHaveLength(10);
        for (const dict of [fr, en]) {
            for (const kind of RISKY_CHANGE_KINDS) expect(dict[`security.log.type.${kind}`], kind).toBeTruthy();
            for (const k of ["security.alerts.channel_name", "security.alerts.channel_description", "security.alerts.summary"]) {
                expect(dict[k], k).toBeTruthy();
            }
        }
        const texts = alertTexts((key) => fr[key] ?? key);
        expect(texts.channelName).toBe(fr["security.alerts.channel_name"]);
        expect(Object.keys(texts.titles).sort()).toEqual([...RISKY_CHANGE_KINDS].sort());
        expect(texts.titles.accessibility_added).toContain("{app}");
    });
});

describe("alertNotice", () => {
    const notes = (display: PermissionState) => ({ checkPermissions: vi.fn(async () => ({ display })) });
    const state = (notificationsEnabled: boolean, channelBlocked: boolean) =>
        ({ getAlertState: vi.fn(async () => ({ notificationsEnabled, channelBlocked })) });

    it("the notice follows permission and channel", async () => {
        expect(await alertNotice(state(false, false), notes("prompt"))).toBe("ask");
        expect(await alertNotice(state(false, false), notes("prompt-with-rationale"))).toBe("ask");
        expect(await alertNotice(state(false, false), notes("denied"))).toBe("settings");
        expect(await alertNotice(state(true, true), notes("granted"))).toBe("settings");
        expect(await alertNotice(state(false, false), notes("granted"))).toBe("settings");
        expect(await alertNotice(state(true, false), notes("granted"))).toBe("ok");
    });

    it("a read that fails reads ok", async () => {
        const failing = { checkPermissions: vi.fn(async (): Promise<{ display: PermissionState }> => { throw new Error("x"); }) };
        expect(await alertNotice(state(true, true), failing)).toBe("ok");
        const noState = {
            getAlertState: vi.fn(async (): Promise<{ notificationsEnabled: boolean; channelBlocked: boolean }> => {
                throw new Error("x");
            }),
        };
        expect(await alertNotice(noState, notes("granted"))).toBe("ok");
    });
});
