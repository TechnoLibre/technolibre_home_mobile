import type { GraphicPrefsStore } from "./graphicPrefs";

/**
 * What the home page shows and how: its shortcuts in their order, each
 * shown or hidden, the sections under them, the number of quick-access
 * notes, the layout of the shortcuts and the size of their icons.
 *
 * The preferences are one JSON value of user_graphic_prefs (HOME_PREFS_KEY).
 * loadHomePrefs reads it at boot, before the first render, into the value
 * homePrefs() returns; the home page reads that value when it mounts, so it
 * is drawn once, already laid out. saveHomePrefs replaces it and stores it.
 */

/** The shortcuts of the home page, in their default order. */
export const HOME_SHORTCUT_IDS = ["notes", "new", "calendar", "map", "servers", "chat", "odoo", "phone"] as const;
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
};

/** The sections of the home page under its shortcuts, in their order on the page. */
export const HOME_SECTION_IDS = ["stats", "quickNotes", "tags", "startup"] as const;
export type HomeSectionId = (typeof HOME_SECTION_IDS)[number];

/** The layouts of the shortcuts: a grid of two, three or four columns, or one compact row each. */
export const HOME_LAYOUTS = ["grid2", "grid3", "grid4", "list"] as const;
export type HomeLayout = (typeof HOME_LAYOUTS)[number];

/** The sizes of a shortcut's icon. */
export const HOME_ICON_SIZES = ["small", "medium", "large"] as const;
export type HomeIconSize = (typeof HOME_ICON_SIZES)[number];

/** The numbers of quick-access notes the home page may show. */
export const QUICK_NOTE_COUNTS = [2, 4, 6, 8] as const;

export interface HomeShortcutPref {
	id: HomeShortcutId;
	visible: boolean;
}

export interface HomePrefs {
	/** Every shortcut of HOME_SHORTCUT_IDS once, in the order the home page shows them. */
	shortcuts: HomeShortcutPref[];
	sections: Record<HomeSectionId, boolean>;
	/** One of QUICK_NOTE_COUNTS. */
	quickNotesCount: number;
	layout: HomeLayout;
	iconSize: HomeIconSize;
}

/** The user_graphic_prefs key holding the preferences, as JSON. */
export const HOME_PREFS_KEY = "home_layout";

/** The preferences of a home page never customised: a new copy at each call. */
export function defaultHomePrefs(): HomePrefs {
	return {
		shortcuts: HOME_SHORTCUT_IDS.map((id) => ({ id, visible: !HIDDEN_BY_DEFAULT.has(id) })),
		sections: { stats: true, quickNotes: true, tags: true, startup: true },
		quickNotesCount: 4,
		layout: "grid2",
		iconSize: "medium",
	};
}

const has = (list: readonly unknown[], value: unknown): boolean => list.includes(value);

/**
 * The preferences a stored value gives. Anything that is not a JSON object
 * gives the defaults; inside it, a field of an unknown value takes its
 * default. The shortcuts keep their stored order, without an unknown id or
 * a second copy of one; a shortcut the value does not list goes last, with
 * its default visibility.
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
		const seen = new Set<HomeShortcutId>();
		const shortcuts: HomeShortcutPref[] = [];
		for (const entry of stored.shortcuts) {
			if (typeof entry !== "object" || entry === null) continue;
			const { id, visible } = entry as Record<string, unknown>;
			if (!has(HOME_SHORTCUT_IDS, id) || seen.has(id as HomeShortcutId)) continue;
			const known = id as HomeShortcutId;
			seen.add(known);
			shortcuts.push({ id: known, visible: typeof visible === "boolean" ? visible : !HIDDEN_BY_DEFAULT.has(known) });
		}
		for (const s of out.shortcuts) if (!seen.has(s.id)) shortcuts.push(s);
		out.shortcuts = shortcuts;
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

/** The preferences with the shortcut `id` shown or hidden. */
export function setShortcutVisible(prefs: HomePrefs, id: HomeShortcutId, visible: boolean): HomePrefs {
	return { ...prefs, shortcuts: prefs.shortcuts.map((s) => (s.id === id ? { ...s, visible } : s)) };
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
