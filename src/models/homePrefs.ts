import type { GraphicPrefsStore } from "./graphicPrefs";

/**
 * What the home page shows and how: its shortcuts in their order, each
 * shown or hidden, the user's own shortcuts among them, the information
 * cards (widgets) and the sections under them, the number of quick-access
 * notes, the layout of the shortcuts and the size of their icons, and
 * the page the app opens on (startPage.ts).
 *
 * The preferences are one JSON value of user_graphic_prefs (HOME_PREFS_KEY).
 * loadHomePrefs reads it at boot, before the first render, into the value
 * homePrefs() returns; the home page reads that value when it mounts, so it
 * is drawn once, already laid out. saveHomePrefs replaces it and stores it.
 */

/** The shortcuts of the home page, in their default order. */
export const HOME_SHORTCUT_IDS = ["notes", "new", "calendar", "map", "servers", "chat", "odoo", "phone", "media"] as const;
export type HomeShortcutId = (typeof HOME_SHORTCUT_IDS)[number];

/** The shortcuts hidden until the user shows them; every other one shows by default. */
const HIDDEN_BY_DEFAULT: ReadonlySet<HomeShortcutId> = new Set(["new"]);

/** The icon of each shortcut, shown on the home page and on the page that arranges them. */
export const HOME_SHORTCUT_ICONS: Readonly<Record<HomeShortcutId, string>> = {
	notes: "📝",
	new: "✏️",
	calendar: "📅",
	map: "🗺️",
	servers: "🖥️",
	chat: "💬",
	odoo: "🔗",
	phone: "📞",
	media: "🎵",
};

/** The sections of the home page under its shortcuts, in their order on the page. */
export const HOME_SECTION_IDS = ["stats", "quickNotes", "tags", "startup"] as const;
export type HomeSectionId = (typeof HOME_SECTION_IDS)[number];

/**
 * The information cards of the home page, in their order on the page: the
 * next calendar event, the state of the sync, the unread chats, the device
 * and its security check.
 */
export const HOME_WIDGET_IDS = ["event", "sync", "unread", "device"] as const;
export type HomeWidgetId = (typeof HOME_WIDGET_IDS)[number];

/**
 * The cards shown until the user chooses: the next event and the sync,
 * which read the phone's tables only; the unread chats repeat the chat
 * shortcut's badge, and the device card asks the system for its battery,
 * storage and security settings at each display.
 */
const WIDGETS_ON_BY_DEFAULT: ReadonlySet<HomeWidgetId> = new Set(["event", "sync"]);

/** The icon of each card, on the home page and on the page that switches them. */
export const HOME_WIDGET_ICONS: Readonly<Record<HomeWidgetId, string>> = {
	event: "📅",
	sync: "🔄",
	unread: "💬",
	device: "🛡️",
};

/** The layouts of the shortcuts: a grid of two, three or four columns, or one compact row each. */
export const HOME_LAYOUTS = ["grid2", "grid3", "grid4", "list"] as const;
export type HomeLayout = (typeof HOME_LAYOUTS)[number];

/** The sizes of a shortcut's icon. */
export const HOME_ICON_SIZES = ["small", "medium", "large"] as const;
export type HomeIconSize = (typeof HOME_ICON_SIZES)[number];

/**
 * The pages the app may open on: the home page, the notes, the chat, the
 * calendar, the map or the Services tab.
 */
export const START_PAGES = ["home", "notes", "chat", "calendar", "map", "services"] as const;
export type StartPage = (typeof START_PAGES)[number];

/** The icon of each start page, beside its name on the page that chooses it. */
export const START_PAGE_ICONS: Readonly<Record<StartPage, string>> = {
	home: "🏠",
	notes: HOME_SHORTCUT_ICONS.notes,
	chat: HOME_SHORTCUT_ICONS.chat,
	calendar: HOME_SHORTCUT_ICONS.calendar,
	map: HOME_SHORTCUT_ICONS.map,
	services: "🧩",
};

/** The numbers of quick-access notes the home page may show. */
export const QUICK_NOTE_COUNTS = [2, 4, 6, 8] as const;

/**
 * What a shortcut of the user's own leads to: a note, a tag's notes, an
 * Odoo application, a row of Options or a chat conversation.
 */
export const OWN_SHORTCUT_KINDS = ["note", "tag", "odoo", "options", "chat"] as const;
export type OwnShortcutKind = (typeof OWN_SHORTCUT_KINDS)[number];

/** The icon of an own shortcut, by what it leads to. */
export const OWN_SHORTCUT_ICONS: Readonly<Record<OwnShortcutKind, string>> = {
	note: "📄",
	tag: "🏷️",
	odoo: "🌐",
	options: "⚙️",
	chat: "🗨️",
};

/** The number of parts of a target, by kind: an Odoo application is its url and user, a conversation its account and channel. */
const TARGET_PARTS: Readonly<Record<OwnShortcutKind, number>> = { note: 1, tag: 1, odoo: 2, options: 1, chat: 2 };

/** The most own shortcuts the home page holds; the preferences stay a small value. */
export const MAX_OWN_SHORTCUTS = 24;

/** The longest target kept, in characters: an id or an address, never a text. */
const MAX_TARGET_LENGTH = 1024;

/**
 * The target of an own shortcut: the ids of what it leads to, never its
 * name, which is read when the shortcut is drawn. Each part is
 * URI-encoded, the parts joined by « / » (joinTarget).
 */
export interface OwnShortcut {
	kind: OwnShortcutKind;
	target: string;
}

/** A target of the given parts, each URI-encoded so that none holds the « / » joining them. */
export function joinTarget(parts: readonly string[]): string {
	return parts.map((p) => encodeURIComponent(p)).join("/");
}

/** The parts of a target; null when it is not one of joinTarget. */
export function splitTarget(target: string): string[] | null {
	try {
		return target.split("/").map((p) => decodeURIComponent(p));
	} catch {
		return null;
	}
}

/** The id of an own shortcut in the list: its kind and target, which no built-in id (a bare word) can equal. */
export function ownShortcutId(own: OwnShortcut): string {
	return `${own.kind}:${own.target}`;
}

/** A built-in shortcut: shown or hidden by its switch. */
export interface BuiltInShortcutPref {
	id: HomeShortcutId;
	visible: boolean;
	own?: undefined;
}

/** A shortcut of the user's own: always shown, taken off the list to hide it. */
export interface OwnShortcutPref {
	/** ownShortcutId(own) */
	id: string;
	visible: true;
	own: OwnShortcut;
}

export type HomeShortcutPref = BuiltInShortcutPref | OwnShortcutPref;

const has = (list: readonly unknown[], value: unknown): boolean => list.includes(value);

/** The own shortcut a stored value gives; null for anything else (an unknown kind, a target of the wrong shape). */
function parseOwn(value: unknown): OwnShortcut | null {
	if (typeof value !== "object" || value === null) return null;
	const { kind, target } = value as Record<string, unknown>;
	if (!has(OWN_SHORTCUT_KINDS, kind) || typeof target !== "string") return null;
	if (target === "" || target.length > MAX_TARGET_LENGTH) return null;
	const parts = splitTarget(target);
	const k = kind as OwnShortcutKind;
	if (!parts || parts.length !== TARGET_PARTS[k] || parts.some((p) => p === "")) return null;
	if (k === "chat" && !/^\d+$/.test(parts[1])) return null;
	return { kind: k, target };
}

export interface HomePrefs {
	/**
	 * Every shortcut of HOME_SHORTCUT_IDS once, and the own shortcuts (at
	 * most MAX_OWN_SHORTCUTS), in the order the home page shows them.
	 */
	shortcuts: HomeShortcutPref[];
	/** The information cards switched on, shown between the shortcuts and the sections. */
	widgets: Record<HomeWidgetId, boolean>;
	sections: Record<HomeSectionId, boolean>;
	/** One of QUICK_NOTE_COUNTS. */
	quickNotesCount: number;
	layout: HomeLayout;
	iconSize: HomeIconSize;
	/** The page the app opens on when nothing else asks for one. */
	startPage: StartPage;
}

/** The user_graphic_prefs key holding the preferences, as JSON. */
export const HOME_PREFS_KEY = "home_layout";

/** The preferences of a home page never customised: a new copy at each call. */
export function defaultHomePrefs(): HomePrefs {
	return {
		shortcuts: HOME_SHORTCUT_IDS.map((id) => ({ id, visible: !HIDDEN_BY_DEFAULT.has(id) })),
		widgets: Object.fromEntries(HOME_WIDGET_IDS.map((id) => [id, WIDGETS_ON_BY_DEFAULT.has(id)])) as Record<HomeWidgetId, boolean>,
		sections: { stats: true, quickNotes: true, tags: true, startup: true },
		quickNotesCount: 4,
		layout: "grid2",
		iconSize: "medium",
		startPage: "home",
	};
}

/**
 * The preferences a stored value gives. Anything that is not a JSON object
 * gives the defaults; inside it, a field of an unknown value takes its
 * default. The shortcuts keep their stored order, without an unknown id or
 * a second copy of one; a shortcut the value does not list goes last, with
 * its default visibility. An own shortcut is kept when its kind is known
 * and its target has that kind's shape, once, up to MAX_OWN_SHORTCUTS;
 * its id is made again from them.
 */
export function parseHomePrefs(raw: string | null | undefined): HomePrefs {
	const out = defaultHomePrefs();
	let value: unknown;
	try {
		value = typeof raw === "string" && raw !== "" ? JSON.parse(raw) : null;
	} catch {
		return out;
	}
	if (typeof value !== "object" || value === null || Array.isArray(value)) return out;
	const stored = value as Record<string, unknown>;

	if (Array.isArray(stored.shortcuts)) {
		// Built-in ids only; typed string so an own shortcut's id can be looked up too.
		const seen = new Set<string>();
		const ownSeen = new Set<string>();
		let ownCount = 0;
		const shortcuts: HomeShortcutPref[] = [];
		for (const entry of stored.shortcuts) {
			if (typeof entry !== "object" || entry === null) continue;
			const { id, visible, own } = entry as Record<string, unknown>;
			if (own !== undefined) {
				const parsed = parseOwn(own);
				if (!parsed || ownCount >= MAX_OWN_SHORTCUTS || ownSeen.has(ownShortcutId(parsed))) continue;
				ownSeen.add(ownShortcutId(parsed));
				ownCount++;
				shortcuts.push({ id: ownShortcutId(parsed), visible: true, own: parsed });
				continue;
			}
			if (!has(HOME_SHORTCUT_IDS, id) || seen.has(id as HomeShortcutId)) continue;
			const known = id as HomeShortcutId;
			seen.add(known);
			shortcuts.push({ id: known, visible: typeof visible === "boolean" ? visible : !HIDDEN_BY_DEFAULT.has(known) });
		}
		for (const s of out.shortcuts) if (!seen.has(s.id)) shortcuts.push(s);
		out.shortcuts = shortcuts;
	}
	if (typeof stored.widgets === "object" && stored.widgets !== null) {
		const widgets = stored.widgets as Record<string, unknown>;
		for (const id of HOME_WIDGET_IDS) {
			if (typeof widgets[id] === "boolean") out.widgets[id] = widgets[id] as boolean;
		}
	}
	if (typeof stored.sections === "object" && stored.sections !== null) {
		const sections = stored.sections as Record<string, unknown>;
		for (const id of HOME_SECTION_IDS) {
			if (typeof sections[id] === "boolean") out.sections[id] = sections[id] as boolean;
		}
	}
	if (has(QUICK_NOTE_COUNTS, stored.quickNotesCount)) out.quickNotesCount = stored.quickNotesCount as number;
	if (has(HOME_LAYOUTS, stored.layout)) out.layout = stored.layout as HomeLayout;
	if (has(HOME_ICON_SIZES, stored.iconSize)) out.iconSize = stored.iconSize as HomeIconSize;
	if (has(START_PAGES, stored.startPage)) out.startPage = stored.startPage as StartPage;
	return out;
}

/** The shortcuts after the one at `from` moved to `to`, clamped to the list; an index out of it changes nothing. */
export function moveShortcut(prefs: HomePrefs, from: number, to: number): HomePrefs {
	const shortcuts = [...prefs.shortcuts];
	if (from < 0 || from >= shortcuts.length) return prefs;
	const [moved] = shortcuts.splice(from, 1);
	shortcuts.splice(Math.max(0, Math.min(shortcuts.length, to)), 0, moved);
	return { ...prefs, shortcuts };
}

/** The preferences with the built-in shortcut `id` shown or hidden. */
export function setShortcutVisible(prefs: HomePrefs, id: HomeShortcutId, visible: boolean): HomePrefs {
	return {
		...prefs,
		shortcuts: prefs.shortcuts.map((s) => (!s.own && s.id === id ? { ...s, visible } : s)),
	};
}

/** The number of own shortcuts of the preferences. */
export function ownShortcutCount(prefs: HomePrefs): number {
	return prefs.shortcuts.filter((s) => s.own).length;
}

/**
 * The preferences with `own` added last; the same object when it is
 * already there or when the list holds MAX_OWN_SHORTCUTS of them.
 */
export function addOwnShortcut(prefs: HomePrefs, own: OwnShortcut): HomePrefs {
	const id = ownShortcutId(own);
	if (prefs.shortcuts.some((s) => s.id === id) || ownShortcutCount(prefs) >= MAX_OWN_SHORTCUTS) return prefs;
	return { ...prefs, shortcuts: [...prefs.shortcuts, { id, visible: true, own: { ...own } }] };
}

/** The preferences without the own shortcut `id`; a built-in one stays, hidden only by its switch. */
export function removeOwnShortcut(prefs: HomePrefs, id: string): HomePrefs {
	if (!prefs.shortcuts.some((s) => s.own && s.id === id)) return prefs;
	return { ...prefs, shortcuts: prefs.shortcuts.filter((s) => !(s.own && s.id === id)) };
}

let current: HomePrefs = defaultHomePrefs();

/** The preferences in force: the defaults until loadHomePrefs or saveHomePrefs sets them. */
export function homePrefs(): HomePrefs {
	return current;
}

/** Reads the stored preferences into homePrefs(); a failed read leaves the defaults. */
export async function loadHomePrefs(store: Pick<GraphicPrefsStore, "getUserGraphicPref">): Promise<HomePrefs> {
	try {
		current = parseHomePrefs(await store.getUserGraphicPref(HOME_PREFS_KEY));
	} catch (e) {
		console.warn("[home] preferences not read:", e instanceof Error ? e.message : typeof e);
		current = defaultHomePrefs();
	}
	return current;
}

/** Makes `prefs` the preferences in force, then stores them; a failed write rejects, the preferences stay in force. */
export async function saveHomePrefs(store: Pick<GraphicPrefsStore, "setUserGraphicPref">, prefs: HomePrefs): Promise<void> {
	current = prefs;
	await store.setUserGraphicPref(HOME_PREFS_KEY, JSON.stringify(prefs));
}
