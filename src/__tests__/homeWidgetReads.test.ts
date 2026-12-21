// What the information cards of the home page read from the phone
// (components/home/home_widgets.ts), the time of the last sync of each
// server (services/lastSyncRun.ts) and the cached counts of the device
// check (device_check_cache.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readDeviceCard, readEventCard, readSyncCard, readUnreadCard, UNREAD_ROWS } from "../components/home/home_widgets";
import {
	cachedDeviceCounts,
	DEVICE_COUNTS_TTL_MS,
	forgetDeviceCounts,
	rememberDeviceCounts,
} from "../components/options/security/device_check_cache";
import { syncConfigIdFor } from "../models/syncConfig";
import { LAST_SYNC_RUN_KEY, LAST_SYNC_RUNS_KEY, readLastSyncRuns, recordSyncRun } from "../services/lastSyncRun";

const APP_A = { url: "https://a.example.org", username: "ana", database: "base_a", autoSync: true };
const APP_B = { url: "https://b.example.org", username: "bob", database: "base_b", autoSync: false };
const A = syncConfigIdFor(APP_A.url, APP_A.username, APP_A.database);
const B = syncConfigIdFor(APP_B.url, APP_B.username, APP_B.database);
// Thursday 2026-06-11, noon, the device's time
const NOW = new Date(2026, 5, 11, 12, 0, 0);

let stored: Map<string, string>;

beforeEach(() => {
	stored = new Map();
	vi.stubGlobal("localStorage", {
		getItem: (k: string) => stored.get(k) ?? null,
		setItem: (k: string, v: string) => { stored.set(k, v); },
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
	forgetDeviceCounts();
});

function activity(over: object) {
	return {
		configId: A, resId: 1, resModel: "mail.activity", recordId: 9, recordName: "Devis 12", typeId: 1, typeName: "Appel",
		summary: "", deadline: "2026-06-12", userId: 7, userName: "Ana", done: false, dateDone: null, pending: false, fetchedAt: "",
		...over,
	};
}

function dated(id: string, title: string, iso: string, over: object = {}) {
	return { id, title, done: false, archived: false, entries: [{ type: "date", params: { date: iso } }], ...over };
}

describe("next event card", () => {
	const calendar = (byConfig: Record<string, object[]>, uids: Record<string, number | null>) => ({
		cached: async (id: string) => (byConfig[id] ?? []) as any,
		knownUid: async (id: string) => uids[id] ?? null,
	});

	it("gives the earliest open activity of the user's or dated note from today on, and counts the overdue", async () => {
		const card = await readEventCard({
			appService: { getApps: async () => [APP_A] },
			calendar: calendar({
				[A]: [
					activity({ resId: 1, deadline: "2026-06-15", summary: "Rappeler" }),
					activity({ resId: 2, deadline: "2026-06-12", userId: 8 }),
					activity({ resId: 3, deadline: "2026-06-13", done: true }),
					activity({ resId: 4, deadline: "2026-06-09" }),
					activity({ resId: 5, deadline: "2026-06-10" }),
				],
			}, { [A]: 7 }),
			notes: async () => [
				dated("n1", "Dentiste", new Date(2026, 5, 14, 9).toISOString()),
				dated("n2", "Passé", new Date(2026, 5, 10, 9).toISOString()),
				dated("n3", "Fait", new Date(2026, 5, 12, 9).toISOString(), { done: true }),
			] as any,
		}, "Note", NOW);
		expect(card.overdue).toBe(2);
		expect(card.next).toEqual({ day: "2026-06-14", title: "Dentiste", detail: "Note", url: "/note/n1" });
	});

	it("names an activity by its summary, else its type, with its record and server, and opens the calendar", async () => {
		const read = (a: object) => readEventCard({
			appService: { getApps: async () => [APP_A] },
			calendar: calendar({ [A]: [activity(a)] }, { [A]: 7 }),
			notes: async () => [],
		}, "Note", NOW);
		expect((await read({ summary: "Rappeler" })).next).toEqual(
			{ day: "2026-06-12", title: "Rappeler", detail: "Devis 12 · a.example.org", url: "/activities" });
		expect((await read({})).next!.title).toBe("Appel");
	});

	it("counts every activity of a server whose user was never read, and puts an activity before a note of the same day", async () => {
		const card = await readEventCard({
			appService: { getApps: async () => [APP_A] },
			calendar: calendar({ [A]: [activity({ userId: 99, summary: "Zèbre", deadline: "2026-06-11" })] }, {}),
			notes: async () => [dated("n1", "Abeille", new Date(2026, 5, 11, 15).toISOString())] as any,
		}, "Note", NOW);
		expect(card.next!.title).toBe("Zèbre");
	});

	it("gives nothing when nothing is planned", async () => {
		const card = await readEventCard({
			appService: { getApps: async () => [] },
			calendar: calendar({}, {}),
			notes: async () => [{ id: "n", title: "Sans date", done: false, archived: false, entries: [] }] as any,
		}, "Note", NOW);
		expect(card).toEqual({ next: null, overdue: 0 });
	});
});

describe("sync card", () => {
	it("gives each server its last sync, conflicts, errors and waiting notes", async () => {
		recordSyncRun("2026-06-11T10:00:00.000Z", A);
		const rows = await readSyncCard({
			appService: { getApps: async () => [APP_A, APP_B, { url: "https://c.example.org", username: "x", database: "" }] as any },
			db: {
				getAllNotePerServerStatuses: async () => [
					{ id: "1", perServer: { [A]: "conflict", [B]: "error" } },
					{ id: "2", perServer: { [A]: "conflict", [B]: "pending" } },
					{ id: "3", perServer: { [A]: "synced", [B]: "pending" } },
				],
				getAllNoteLinks: async () => [
					{ configId: B, lastSyncedAt: "2026-06-01T08:00:00.000Z" },
					{ configId: B, lastSyncedAt: "2026-06-02T08:00:00.000Z" },
					{ configId: B, lastSyncedAt: null },
				] as any,
			},
		});
		expect(rows).toEqual([
			{ configId: A, name: "a.example.org", lastRun: "2026-06-11T10:00:00.000Z", conflicts: 2, errors: 0, pending: 0 },
			{ configId: B, name: "b.example.org", lastRun: "2026-06-02T08:00:00.000Z", conflicts: 0, errors: 1, pending: 2 },
		]);
	});

	it("tells two servers of one host apart by their account, and gives none without a database", async () => {
		const apps = [APP_A, { ...APP_A, username: "zoe" }];
		const db = { getAllNotePerServerStatuses: async () => [], getAllNoteLinks: async () => [] };
		const rows = await readSyncCard({ appService: { getApps: async () => apps as any }, db });
		expect(rows.map((r) => r.name)).toEqual(["a.example.org (ana)", "a.example.org (zoe)"]);
		expect(rows[0].lastRun).toBeNull();
		expect(await readSyncCard({ appService: { getApps: async () => [] }, db })).toEqual([]);
	});
});

describe("last sync of each server", () => {
	it("is kept beside the time of any server", () => {
		recordSyncRun("2026-06-11T10:00:00.000Z", A);
		recordSyncRun("2026-06-11T11:00:00.000Z", B);
		recordSyncRun("2026-06-11T12:00:00.000Z");
		expect(stored.get(LAST_SYNC_RUN_KEY)).toBe("2026-06-11T12:00:00.000Z");
		expect(readLastSyncRuns()).toEqual({ [A]: "2026-06-11T10:00:00.000Z", [B]: "2026-06-11T11:00:00.000Z" });
	});

	it.each(["not json", "[]", "42", JSON.stringify({ x: 3, y: "2026-06-11" })])("reads %s as what it can", (raw) => {
		stored.set(LAST_SYNC_RUNS_KEY, raw);
		const runs = readLastSyncRuns();
		expect(runs).toEqual(raw.startsWith("{") ? { y: "2026-06-11" } : {});
	});
});

describe("unread card", () => {
	const channel = (id: number, over: object = {}) => ({
		configId: A, channelId: id, channelType: "chat", name: `Fil ${id}`, unreadCounter: 0, needactionCounter: 0,
		lastInterestDt: `2026-06-1${id % 10} 08:00:00`, muteUntilDt: null, leftUnsent: false, isMember: true, isPinned: true,
		...over,
	});
	const chat = (channels: object[], total: number, globalMuteUntil: string | null = null) => ({
		unreadTotal: async () => total,
		conversations: async () => channels as any,
		repo: {
			partners: async () => [],
			membersBySource: async () => new Map(),
			sourceState: async () => ({ selfPartnerId: null, globalMuteUntil }),
		},
	});

	it("lists the conversations with unread messages that count, the most recent first, a few at most", async () => {
		const card = await readUnreadCard(chat([
			channel(1, { unreadCounter: 2 }),
			channel(2),
			channel(3, { unreadCounter: 1, muteUntilDt: "2999-01-01 00:00:00" }),
			channel(4, { channelType: "channel", unreadCounter: 5, needactionCounter: 1 }),
			channel(5, { unreadCounter: 4, leftUnsent: true }),
			channel(6, { unreadCounter: 1 }),
			channel(7, { unreadCounter: 3 }),
		], 7), NOW);
		expect(card.total).toBe(7);
		expect(card.rows.map((r) => [r.name, r.count])).toEqual([["Fil 7", 3], ["Fil 6", 1], ["Fil 4", 1]]);
		expect(card.rows).toHaveLength(UNREAD_ROWS);
		expect(card.rows[0].url).toBe(`/chat/${encodeURIComponent(A)}/7`);
	});

	it("leaves out every conversation while the account is muted", async () => {
		const card = await readUnreadCard(chat([channel(1, { unreadCounter: 2 })], 0, "2999-01-01 00:00:00"), NOW);
		expect(card).toEqual({ total: 0, rows: [] });
	});
});

describe("device card", () => {
	const ok = {
		battery: async () => ({ levelPct: 64, charging: true, plugged: "usb" }),
		storage: async () => ({ freeBytes: 5, totalBytes: 10 }),
		security: async () => ({ ok: 7, fix: 2, unknown: 1 }),
	};

	it("reads nothing off a phone", async () => {
		const battery = vi.fn();
		expect(await readDeviceCard(false, { ...ok, battery })).toEqual({ native: false, battery: null, storage: null, security: null });
		expect(battery).not.toHaveBeenCalled();
	});

	it("gives the battery, the storage and the security counts, each failing alone", async () => {
		expect(await readDeviceCard(true, ok)).toEqual({
			native: true,
			battery: { levelPct: 64, charging: true },
			storage: { freeBytes: 5, totalBytes: 10 },
			security: { ok: 7, fix: 2, unknown: 1 },
		});
		const fail = async () => { throw new Error("no"); };
		expect(await readDeviceCard(true, { ...ok, battery: fail, security: fail }))
			.toEqual({ native: true, battery: null, storage: { freeBytes: 5, totalBytes: 10 }, security: null });
	});
});

describe("cached device check", () => {
	const counts = { ok: 8, fix: 1, unknown: 1 };

	it("reads once for calls sharing a read, then keeps the counts until the TTL", async () => {
		const read = vi.fn(async () => counts);
		const [a, b] = await Promise.all([cachedDeviceCounts(1000, read), cachedDeviceCounts(1000, read)]);
		expect(a).toEqual(counts);
		expect(b).toEqual(counts);
		expect(await cachedDeviceCounts(1000 + DEVICE_COUNTS_TTL_MS - 1, read)).toEqual(counts);
		expect(read).toHaveBeenCalledTimes(1);
		await cachedDeviceCounts(1000 + DEVICE_COUNTS_TTL_MS, read);
		expect(read).toHaveBeenCalledTimes(2);
	});

	it("keeps a failed check as null, and what the security page read", async () => {
		expect(await cachedDeviceCounts(0, async () => { throw new Error("no plugin"); })).toBeNull();
		rememberDeviceCounts(counts, 10);
		const read = vi.fn(async () => null);
		expect(await cachedDeviceCounts(20, read)).toEqual(counts);
		expect(read).not.toHaveBeenCalled();
	});
});
