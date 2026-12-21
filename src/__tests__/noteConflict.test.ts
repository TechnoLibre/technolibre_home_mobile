import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    allChosen, carryChoices, changedLines, choicesOf, chooseAll, conflictItems, conflictValueText, shownTheirs,
} from "../services/note/noteConflict";
import type { NoteConflict } from "../services/syncService";

let lang = "fr";
beforeEach(() => {
    lang = "fr";
    vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "app_lang" ? lang : null), setItem: () => {}, removeItem: () => {} });
});
afterEach(() => vi.unstubAllGlobals());

const conflict = (fields: NoteConflict["fields"], base: NoteConflict["base"] = {}): NoteConflict => ({
    linkId: "l1", configId: "cfg", model: "project.task", resId: 7, fields, base,
});

describe("conflict values as shown", () => {
    it("shows yes and no in the app's language, never a hard-coded word", () => {
        expect(conflictValueText("done", true)).toBe("Oui");
        expect(conflictValueText("pinned", false)).toBe("Non");
        lang = "en";
        expect(conflictValueText("archived", true)).toBe("Yes");
        expect(conflictValueText("archived", false)).toBe("No");
    });

    it("shows a date in the app's language, and none as a dash", () => {
        expect(conflictValueText("date", "2026-11-05")).toBe(new Date(Date.UTC(2026, 10, 5))
            .toLocaleDateString("fr", { dateStyle: "long", timeZone: "UTC" }));
        lang = "en";
        expect(conflictValueText("date", "2026-11-05")).toContain("2026");
        expect(conflictValueText("date", "2026-11-05")).toContain("November");
        expect(conflictValueText("date", null)).toBe("—");
    });

    it("joins tags and shows an order as numbered lines", () => {
        expect(conflictValueText("tags", ["a", "b"])).toBe("a, b");
        expect(conflictValueText("tags", [])).toBe("—");
        expect(conflictValueText("order", "TA")).toBe("1. Paragraphe\n2. Élément de l'app (trace, photo, date…)");
        expect(conflictValueText("title", "")).toBe("—");
    });
});

describe("changedLines", () => {
    it("marks the lines not kept from the base, in the value's order", () => {
        expect(changedLines("one\ntwo\nthree", "one\n2\nthree\nfour")).toEqual([
            { text: "one", changed: false },
            { text: "2", changed: true },
            { text: "three", changed: false },
            { text: "four", changed: true },
        ]);
    });

    it("marks every line when there is no base, and none for an unchanged value", () => {
        expect(changedLines(null, "a\nb").every((l) => l.changed)).toBe(true);
        expect(changedLines("a\nb", "a\nb").some((l) => l.changed)).toBe(false);
        expect(changedLines("a", "")).toEqual([]);
    });

    it("keeps a repeated line once per place it holds in the base", () => {
        expect(changedLines("x", "x\nx")).toEqual([{ text: "x", changed: false }, { text: "x", changed: true }]);
    });
});

describe("conflictItems", () => {
    it("starts with no choice made: nothing is preselected", () => {
        const [item] = conflictItems([conflict({ title: { mine: "Mine", theirs: "Theirs" }, done: { mine: true, theirs: false } })], () => "head");
        expect(item.label).toBe("head");
        expect(item.rows.map((r) => [r.field, r.mine, r.theirs, r.choice])).toEqual([
            ["title", "Mine", "Theirs", null],
            ["done", "Oui", "Non", null],
        ]);
        expect(allChosen([item])).toBe(false);
    });

    it("splits a text into lines, those changed since each side's base marked", () => {
        const [item] = conflictItems([conflict(
            { text: { mine: "a\nmine", theirs: "a\ntheirs\nb" } },
            { text: { mine: "a\nb", theirs: "a\nb" } },
        )], () => "");
        const [row] = item.rows;
        expect(row.mineLines).toEqual([{ text: "a", changed: false }, { text: "mine", changed: true }]);
        expect(row.theirsLines).toEqual([{ text: "a", changed: false }, { text: "theirs", changed: true }, { text: "b", changed: false }]);
    });

    it("gives the server's values shown and the choices made, per link", () => {
        const items = conflictItems([conflict({ title: { mine: "Mine", theirs: "Theirs" }, tags: { mine: ["a"], theirs: ["b"] } })], () => "");
        chooseAll(items, "theirs");
        expect(allChosen(items)).toBe(true);
        expect(choicesOf(items[0])).toEqual({ title: "theirs", tags: "theirs" });
        expect(shownTheirs(items[0])).toEqual({ title: "Theirs", tags: ["b"] });
        chooseAll(items, "mine");
        expect(choicesOf(items[0])).toEqual({ title: "mine", tags: "mine" });
    });
});

describe("carryChoices", () => {
    it("keeps a choice whose two values did not change, drops the others", () => {
        const before = conflictItems([conflict({ title: { mine: "Mine", theirs: "Theirs" }, done: { mine: true, theirs: false } })], () => "");
        chooseAll(before, "theirs");
        const after = conflictItems([conflict({ title: { mine: "Mine", theirs: "Theirs again" }, done: { mine: true, theirs: false } })], () => "");
        const carried = carryChoices(before, after);
        expect(carried[0].rows.map((r) => [r.field, r.choice])).toEqual([["title", null], ["done", "theirs"]]);
    });
});
