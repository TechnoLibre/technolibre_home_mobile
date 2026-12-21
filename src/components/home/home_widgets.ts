import type { ApplicationID } from "../../models/application";
import type { ChatChannel } from "../../models/chat";
import type { Note } from "../../models/note";
import { loadSyncConfigs } from "../../models/syncConfig";
import type { CalendarActivity, NoteLink, PerServerSyncStatus } from "../../services/databaseService";
import { datedNotes, todayDay } from "../../services/calendarView";
import { readLastSyncRuns } from "../../services/lastSyncRun";
import { isMuted, unreadOf } from "../../services/chat/chatUnread";
import type { CheckCounts } from "../options/security/findings";
import { conversationKey, conversationNames, conversationUrl, hostOf, type ChatTargetSource } from "./home_targets";

/**
 * What the information cards of the home page show, read from the phone
 * only: the calendar's cache and the dated notes, the sync states of the
 * notes and the times of the last syncs, the cached chat conversations,
 * and the system's battery, storage and device check. No reader calls a
 * server; each one rejects as a whole when its tables cannot be read, and
 * the card then says so.
 */

/** The next thing on the calendar: an open activity of the user's, or a dated note not done. */
export interface NextEvent {
	/** "YYYY-MM-DD", the device's day. */
	day: string;
	title: string;
	/** The activity's record and server, or « Note »; "" for none. */
	detail: string;
	/** The page it opens: the note, or the calendar for an activity. */
	url: string;
}

export interface EventCard {
	next: NextEvent | null;
	/** The user's open activities past their deadline. */
	overdue: number;
}

/** The calendar reads the event card needs: the cached activities and the user's id per server. */
export interface CalendarCache {
	cached(configId: string): Promise<CalendarActivity[]>;
	knownUid(configId: string): Promise<number | null>;
}

/**
 * The next event from today on, and the overdue activities. An activity
 * counts when it is open and the user's own on its server; while the
 * user's id on a server was never read, every activity of that server
 * counts, as the calendar shows them. A dated note counts when it is
 * neither done nor archived. The earliest day wins; on one day, an
 * activity before a note, then by title.
 */
export async function readEventCard(
	src: { appService: { getApps(): Promise<any[]> }; calendar: CalendarCache; notes: () => Promise<Note[]> },
	noteLabel: string,
	now: Date = new Date(),
): Promise<EventCard> {
	const today = todayDay(now);
	const configs = await loadSyncConfigs(src.appService as any);
	const candidates: Array<NextEvent & { rank: number }> = [];
	let overdue = 0;
	for (const cfg of configs) {
		const [activities, uid] = await Promise.all([src.calendar.cached(cfg.id), src.calendar.knownUid(cfg.id)]);
		for (const a of activities) {
			if (a.done || (uid !== null && a.userId !== uid)) continue;
			if (a.deadline < today) {
				overdue++;
				continue;
			}
			const title = a.summary || a.typeName || a.recordName;
			candidates.push({
				day: a.deadline,
				title,
				detail: [title === a.recordName ? "" : a.recordName, hostOf(cfg.appUrl)].filter(Boolean).join(" · "),
				url: "/activities",
				rank: 0,
			});
		}
	}
	for (const n of datedNotes(await src.notes())) {
		if (n.done || n.day < today) continue;
		candidates.push({ day: n.day, title: n.title, detail: noteLabel, url: `/note/${n.noteId}`, rank: 1 });
	}
	candidates.sort((a, b) => a.day.localeCompare(b.day) || a.rank - b.rank || a.title.localeCompare(b.title));
	const first = candidates[0];
	return { next: first ? { day: first.day, title: first.title, detail: first.detail, url: first.url } : null, overdue };
}

/** One server on the sync card. */
export interface SyncRow {
	configId: string;
	/** Its host, with the account when two servers share a host. */
	name: string;
	/** The end of its last sync without error (ISO 8601), else its newest record synced; null when neither is known. */
	lastRun: string | null;
	conflicts: number;
	errors: number;
	pending: number;
}

/** The tables the sync card reads. */
export interface SyncTables {
	getAllNotePerServerStatuses(): Promise<Array<{ id: string; perServer: Record<string, PerServerSyncStatus> }>>;
	getAllNoteLinks(): Promise<NoteLink[]>;
}

/**
 * Each server with a database, in the order of the applications: the time
 * of its last sync (readLastSyncRuns, else the newest `last_synced_at` of
 * its links, a sync of the time before the per-server record), and its
 * notes in conflict, in error and waiting to be sent.
 */
export async function readSyncCard(src: { appService: { getApps(): Promise<ApplicationID[]> }; db: SyncTables }): Promise<SyncRow[]> {
	const configs = await loadSyncConfigs(src.appService as any);
	if (configs.length === 0) return [];
	const [statuses, links] = await Promise.all([src.db.getAllNotePerServerStatuses(), src.db.getAllNoteLinks()]);
	const runs = readLastSyncRuns();
	const hosts = configs.map((c) => hostOf(c.appUrl));
	return configs.map((cfg, i) => {
		const row: SyncRow = {
			configId: cfg.id,
			name: hosts.filter((h) => h === hosts[i]).length > 1 ? `${hosts[i]} (${cfg.appUsername})` : hosts[i],
			lastRun: runs[cfg.id] ?? null,
			conflicts: 0,
			errors: 0,
			pending: 0,
		};
		for (const note of statuses) {
			const status = note.perServer[cfg.id];
			if (status === "conflict") row.conflicts++;
			else if (status === "error") row.errors++;
			else if (status === "pending") row.pending++;
		}
		if (!row.lastRun) {
			for (const link of links) {
				if (link.configId === cfg.id && link.lastSyncedAt && (!row.lastRun || link.lastSyncedAt > row.lastRun)) row.lastRun = link.lastSyncedAt;
			}
		}
		return row;
	});
}

/** One conversation on the unread card. */
export interface UnreadRow {
	key: string;
	name: string;
	count: number;
	url: string;
}

export interface UnreadCard {
	/** The unread total, as the chat shortcut's badge counts it. */
	total: number;
	/** The conversations with unread messages, not muted, the most recent first. */
	rows: UnreadRow[];
}

/** The chat reads the unread card needs. */
export interface UnreadSource extends ChatTargetSource {
	unreadTotal(): Promise<number>;
	// Omit drops the narrower sourceState: an intersection keeps both
	// signatures as overloads, and the first one has no globalMuteUntil.
	repo: Omit<ChatTargetSource["repo"], "sourceState"> & {
		sourceState(configId: string): Promise<{ selfPartnerId: number | null; globalMuteUntil?: string | null }>;
	};
}

/** The most conversations the unread card lists; the chat's list holds the rest. */
export const UNREAD_ROWS = 3;

/**
 * The unread total, and the conversations whose unread messages count
 * (unreadOf: a channel's mentions, a chat's messages), muted ones left
 * out, the most recently active first, UNREAD_ROWS at most.
 */
export async function readUnreadCard(chat: UnreadSource, now: Date = new Date()): Promise<UnreadCard> {
	const [total, channels] = await Promise.all([chat.unreadTotal(), chat.conversations()]);
	const mutes = new Map<string, string | null>();
	for (const configId of new Set(channels.map((c) => c.configId))) {
		mutes.set(configId, (await chat.repo.sourceState(configId)).globalMuteUntil ?? null);
	}
	const unread = channels
		.filter((c: ChatChannel) => !c.leftUnsent && unreadOf(c) > 0 && !isMuted(c, now, mutes.get(c.configId)))
		.sort((a, b) => (b.lastInterestDt ?? "").localeCompare(a.lastInterestDt ?? ""))
		.slice(0, UNREAD_ROWS);
	const names = await conversationNames(chat, unread);
	return {
		total,
		rows: unread.map((c) => ({
			key: conversationKey(c),
			name: names.get(conversationKey(c)) ?? "",
			count: unreadOf(c),
			url: conversationUrl(c.configId, c.channelId),
		})),
	};
}

export interface DeviceCard {
	/** False off a phone: the system cannot be read there. */
	native: boolean;
	/** Null when the system did not say. */
	battery: { levelPct: number | null; charging: boolean } | null;
	storage: { freeBytes: number; totalBytes: number } | null;
	/** The counts of the device check; null when it could not run. */
	security: CheckCounts | null;
}

/** The system reads of the device card. */
export interface DeviceSources {
	battery(): Promise<{ levelPct: number | null; charging: boolean }>;
	storage(): Promise<{ freeBytes: number; totalBytes: number }>;
	/** The device check's counts, cached (cachedDeviceCounts). */
	security(): Promise<CheckCounts | null>;
}

/** The three reads at once; each that fails leaves its line unknown, never the card. */
export async function readDeviceCard(native: boolean, src: DeviceSources): Promise<DeviceCard> {
	if (!native) return { native, battery: null, storage: null, security: null };
	const [battery, storage, security] = await Promise.all([
		src.battery().then((b) => ({ levelPct: b.levelPct, charging: b.charging }), () => null),
		src.storage().then((s) => ({ freeBytes: s.freeBytes, totalBytes: s.totalBytes }), () => null),
		src.security().catch(() => null),
	]);
	return { native, battery, storage, security };
}

/** The battery level at or under which the card marks it low, when not charging. */
export const LOW_BATTERY_PCT = 15;
