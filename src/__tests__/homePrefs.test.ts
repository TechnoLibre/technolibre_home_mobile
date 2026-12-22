import { describe, expect, it, vi } from "vitest";
import {
	addOwnShortcut,
	defaultHomePrefs,
	joinTarget,
	MAX_OWN_SHORTCUTS,
	ownShortcutId,
	removeOwnShortcut,
	splitTarget,
	HOME_PREFS_KEY,
	HOME_SHORTCUT_IDS,
	HOME_WIDGET_IDS,
	homePrefs,
	START_PAGES,
	loadHomePrefs,
	moveShortcut,
	parseHomePrefs,
	saveHomePrefs,
	setShortcutVisible,
} from "../models/homePrefs";

const ids = (p: { shortcuts: { id: string }[] }) => p.shortcuts.map((s) => s.id);
const shown = (p: { shortcuts: { id: string; visible: boolean }[] }) => p.shortcuts.filter((s) => s.visible).map((s) => s.id);

describe("home preferences", () => {
	it("show every shortcut but « Nouvelle » by default, in the home page's order", () => {
		const p = defaultHomePrefs();
		expect(ids(p)).toEqual([...HOME_SHORTCUT_IDS]);
		expect(ids(p)).toEqual(["notes", "new", "calendar", "map", "servers", "chat", "odoo", "phone", "media"]);
		expect(p.shortcuts.find((s) => s.id === "new")!.visible).toBe(false);
		expect(shown(p)).toEqual(["notes", "calendar", "map", "servers", "chat", "odoo", "phone", "media"]);
		expect(p.sections).toEqual({ stats: true, quickNotes: true, tags: true, startup: true });
		expect(p).toMatchObject({ quickNotesCount: 4, layout: "grid2", iconSize: "medium" });
	});

	it("show the next event and the sync cards by default, not the unread chats nor the device", () => {
		expect(Object.keys(defaultHomePrefs().widgets)).toEqual([...HOME_WIDGET_IDS]);
		expect(defaultHomePrefs().widgets).toEqual({ event: true, sync: true, unread: false, device: false });
	});

	it("read the cards switched, a card of an unknown value or name keeping its default", () => {
		const raw = JSON.stringify({ widgets: { event: false, unread: true, device: "yes", weather: true } });
		expect(parseHomePrefs(raw).widgets).toEqual({ event: false, sync: true, unread: true, device: false });
		expect(parseHomePrefs(JSON.stringify({ widgets: [true] })).widgets).toEqual(defaultHomePrefs().widgets);
	});

	it("open the app on the home page by default, and read a known start page only", () => {
		expect(START_PAGES).toEqual(["home", "notes", "chat", "calendar", "map", "services"]);
		expect(defaultHomePrefs().startPage).toBe("home");
		for (const page of START_PAGES) expect(parseHomePrefs(JSON.stringify({ startPage: page })).startPage).toBe(page);
		for (const bad of ["inbox", "/notes", "", 3, null, ["notes"]]) {
			expect(parseHomePrefs(JSON.stringify({ startPage: bad, layout: "list" }))).toMatchObject({ startPage: "home", layout: "list" });
		}
	});

	it("give a new copy at each call", () => {
		const a = defaultHomePrefs();
		a.shortcuts[0].visible = false;
		a.sections.stats = false;
		expect(defaultHomePrefs().shortcuts[0].visible).toBe(true);
		expect(defaultHomePrefs().sections.stats).toBe(true);
	});

	it.each([null, undefined, "", "not json", "[]", "42", "null", "\"grid3\""])("give the defaults for %j", (raw) => {
		expect(parseHomePrefs(raw as any)).toEqual(defaultHomePrefs());
	});

	it("read back what was stored", () => {
		let p = moveShortcut(defaultHomePrefs(), 5, 0);
		p = setShortcutVisible(p, "new", true);
		p = setShortcutVisible(p, "map", false);
		p = { ...p, sections: { ...p.sections, tags: false }, quickNotesCount: 8, layout: "list", iconSize: "large" };
		p = { ...p, widgets: { event: false, sync: true, unread: true, device: true } };
		expect(parseHomePrefs(JSON.stringify(p))).toEqual(p);
	});

	it("drop unknown and repeated shortcuts, and add the missing ones last with their default visibility", () => {
		const raw = JSON.stringify({
			shortcuts: [
				{ id: "chat", visible: false },
				{ id: "gone", visible: true },
				"notes",
				{ id: "chat", visible: true },
				{ id: "map" },
				{ id: "notes", visible: "yes" },
			],
		});
		const p = parseHomePrefs(raw);
		expect(ids(p)).toEqual(["chat", "map", "notes", "new", "calendar", "servers", "odoo", "phone", "media"]);
		expect(p.shortcuts.map((s) => s.visible)).toEqual([false, true, true, false, true, true, true, true, true]);
	});

	it("a layout stored before the media shortcut gets it last, shown", () => {
		const p = parseHomePrefs(JSON.stringify({
			shortcuts: [{ id: "phone", visible: true }, { id: "notes", visible: true }],
		}));
		expect(ids(p).at(-1)).toBe("media");
		expect(p.shortcuts.find((s) => s.id === "media")!.visible).toBe(true);
	});

	it("give each field of an unknown value its default", () => {
		const p = parseHomePrefs(JSON.stringify({
			shortcuts: "all",
			sections: { stats: false, tags: "no", other: false },
			quickNotesCount: 5,
			layout: "grid9",
			iconSize: "huge",
		}));
		const d = defaultHomePrefs();
		expect(p.shortcuts).toEqual(d.shortcuts);
		expect(p.sections).toEqual({ ...d.sections, stats: false });
		expect(p).toMatchObject({ quickNotesCount: 4, layout: "grid2", iconSize: "medium" });
	});

	it("move a shortcut, clamped to the list; an index out of it changes nothing", () => {
		const d = defaultHomePrefs();
		expect(ids(moveShortcut(d, 0, 2))).toEqual(["new", "calendar", "notes", "map", "servers", "chat", "odoo", "phone", "media"]);
		expect(ids(moveShortcut(d, 7, 0)).slice(0, 2)).toEqual(["phone", "notes"]);
		expect(ids(moveShortcut(d, 0, 99)).at(-1)).toBe("notes");
		expect(ids(moveShortcut(d, 3, -5))[0]).toBe("map");
		expect(moveShortcut(d, 9, 0)).toBe(d);
		expect(moveShortcut(d, -1, 0)).toBe(d);
		expect(ids(d)).toEqual([...HOME_SHORTCUT_IDS]);
	});

	it("load into homePrefs() at boot, the defaults when the read fails", async () => {
		const p = setShortcutVisible(defaultHomePrefs(), "new", true);
		await loadHomePrefs({ getUserGraphicPref: async (k) => (k === HOME_PREFS_KEY ? JSON.stringify(p) : null) });
		expect(homePrefs()).toEqual(p);
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		await loadHomePrefs({ getUserGraphicPref: async () => { throw new Error("closed"); } });
		expect(homePrefs()).toEqual(defaultHomePrefs());
		warn.mockRestore();
	});

	it("save: in force at once, then stored as JSON; a failed write keeps them in force", async () => {
		const written: [string, string][] = [];
		const p = { ...defaultHomePrefs(), layout: "grid3" as const };
		await saveHomePrefs({ setUserGraphicPref: async (k, v) => { written.push([k, v]); } }, p);
		expect(homePrefs()).toBe(p);
		expect(written).toEqual([[HOME_PREFS_KEY, JSON.stringify(p)]]);
		const q = { ...p, layout: "list" as const };
		await expect(saveHomePrefs({ setUserGraphicPref: async () => { throw new Error("full"); } }, q)).rejects.toThrow("full");
		expect(homePrefs()).toBe(q);
	});
});

describe("own shortcuts in the home preferences", () => {
	const note = { kind: "note" as const, target: joinTarget(["n-1"]) };
	const app = { kind: "odoo" as const, target: joinTarget(["https://erp.example.org/a/b", "demo user"]) };
	const chat = { kind: "chat" as const, target: joinTarget(["cfg/1", "42"]) };

	it("join a target's parts so that none holds the separator, and split them back", () => {
		expect(app.target).toBe("https%3A%2F%2Ferp.example.org%2Fa%2Fb/demo%20user");
		expect(splitTarget(app.target)).toEqual(["https://erp.example.org/a/b", "demo user"]);
		expect(splitTarget(chat.target)).toEqual(["cfg/1", "42"]);
		expect(splitTarget("%E0%A4%A")).toBeNull();
		expect(ownShortcutId(note)).toBe("note:n-1");
	});

	it("add an own shortcut last, shown, once; remove it; a built-in one is never removed", () => {
		const d = defaultHomePrefs();
		const p = addOwnShortcut(d, note);
		expect(ids(p)).toEqual([...HOME_SHORTCUT_IDS, "note:n-1"]);
		expect(p.shortcuts.at(-1)).toEqual({ id: "note:n-1", visible: true, own: note });
		expect(addOwnShortcut(p, { ...note })).toBe(p);
		expect(ids(d)).toEqual([...HOME_SHORTCUT_IDS]);
		expect(ids(removeOwnShortcut(p, "note:n-1"))).toEqual([...HOME_SHORTCUT_IDS]);
		expect(removeOwnShortcut(p, "notes")).toBe(p);
		expect(setShortcutVisible(p, "notes", false).shortcuts.at(-1)).toEqual(p.shortcuts.at(-1));
	});

	it("hold at most MAX_OWN_SHORTCUTS of them", () => {
		let p = defaultHomePrefs();
		for (let i = 0; i < MAX_OWN_SHORTCUTS + 3; i++) p = addOwnShortcut(p, { kind: "tag", target: `t${i}` });
		expect(p.shortcuts.filter((s) => s.own)).toHaveLength(MAX_OWN_SHORTCUTS);
	});

	it("read back own shortcuts in their place among the others", () => {
		let p = addOwnShortcut(addOwnShortcut(addOwnShortcut(defaultHomePrefs(), note), app), chat);
		p = moveShortcut(p, 9, 0);
		const back = parseHomePrefs(JSON.stringify(p));
		expect(back).toEqual(p);
		expect(ids(back).slice(0, 2)).toEqual(["note:n-1", "notes"]);
	});

	it("drop an own shortcut of an unknown kind, of a target of the wrong shape, or a second copy, and remake its id", () => {
		const raw = JSON.stringify({
			shortcuts: [
				{ id: "forged", visible: false, own: note },
				{ id: "x", own: { kind: "file", target: "a" } },
				{ id: "x", own: { kind: "note", target: "" } },
				{ id: "x", own: { kind: "note", target: 42 } },
				{ id: "x", own: { kind: "note", target: "a/b" } },
				{ id: "x", own: { kind: "odoo", target: "only-one-part" } },
				{ id: "x", own: { kind: "chat", target: joinTarget(["cfg", "not-a-number"]) } },
				{ id: "x", own: { kind: "tag", target: "%E0%A4%A" } },
				{ id: "x", own: { kind: "tag", target: "t".repeat(2000) } },
				{ id: "x", own: note },
				{ id: "x", own: "note:n-1" },
			],
		});
		const p = parseHomePrefs(raw);
		expect(p.shortcuts.filter((s) => s.own)).toEqual([{ id: "note:n-1", visible: true, own: note }]);
		expect(ids(p).slice(1)).toEqual([...HOME_SHORTCUT_IDS]);
	});

	it("keep MAX_OWN_SHORTCUTS of them from a longer stored list", () => {
		const shortcuts = Array.from({ length: MAX_OWN_SHORTCUTS + 5 }, (_, i) => ({ own: { kind: "tag", target: `t${i}` } }));
		expect(parseHomePrefs(JSON.stringify({ shortcuts })).shortcuts.filter((s) => s.own)).toHaveLength(MAX_OWN_SHORTCUTS);
	});
});
