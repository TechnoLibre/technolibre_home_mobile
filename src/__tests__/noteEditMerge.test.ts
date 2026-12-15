import { describe, it, expect } from "vitest";
import { mergeLocalEdit } from "../services/note/noteEditMerge";
import type { Note, NoteEntry } from "../models/note";

const text = (id: string, value: string): NoteEntry => ({ id, type: "text", params: { text: value, readonly: false } } as any);

const note = (over: Partial<Note> = {}): Note => ({
	id: "n", title: "Plan", done: false, archived: false, pinned: false, tags: ["a"],
	entries: [text("e1", "First"), text("e2", "Second")], ...over,
});

describe("mergeLocalEdit", () => {
	it("takes a field the stored note changed and the editor did not", () => {
		const since = note();
		const mine = note({ entries: [text("e1", "First typed"), text("e2", "Second")] });
		const stored = note({ title: "Server title", tags: ["a", "b"] });
		const merged = mergeLocalEdit(since, mine, stored);
		expect(merged.title).toBe("Server title");
		expect(merged.tags).toEqual(["a", "b"]);
		expect(merged.entries.map((e) => (e.params as any).text)).toEqual(["First typed", "Second"]);
	});

	it("keeps a field the editor changed, even when the stored note changed it too", () => {
		const merged = mergeLocalEdit(note(), note({ title: "Mine" }), note({ title: "Theirs" }));
		expect(merged.title).toBe("Mine");
	});

	it("takes the stored version of an entry the editor left as it was, and keeps the editor's own object", () => {
		const mine = note({ entries: [text("e1", "First typed"), text("e2", "Second")] });
		const stored = note({ entries: [text("e1", "First"), text("e2", "Second from server")] });
		const merged = mergeLocalEdit(note(), mine, stored);
		expect(merged.entries.map((e) => (e.params as any).text)).toEqual(["First typed", "Second from server"]);
		expect(merged.entries[0]).toBe(mine.entries[0]);
	});

	it("drops an entry the stored note dropped unless the editor changed it, and adds the stored note's new ones in place", () => {
		const since = note({ entries: [text("e1", "First"), text("e2", "Second"), text("e3", "Third")] });
		const mine = note({ entries: [text("e1", "First"), text("e2", "Second typed"), text("e3", "Third")] });
		// The server dropped e2 and e3 and added n1; the editor typed in e2
		const stored = note({ entries: [text("e1", "First"), text("n1", "New from server")] });
		const merged = mergeLocalEdit(since, mine, stored);
		expect(merged.entries.map((e) => e.id)).toEqual(["e1", "n1", "e2"]);
		expect((merged.entries[2].params as any).text).toBe("Second typed");
	});

	it("keeps an entry the editor added", () => {
		const mine = note({ entries: [text("e1", "First"), text("e2", "Second"), text("x", "Mine new")] });
		const merged = mergeLocalEdit(note(), mine, note({ title: "Server" }));
		expect(merged.entries.map((e) => e.id)).toEqual(["e1", "e2", "x"]);
		expect(merged.title).toBe("Server");
	});

	describe("order of the entries", () => {
		const four = () => [text("e1", "One"), text("e2", "Two"), text("e3", "Three"), text("e4", "Maman")];
		const ids = (n: Note) => n.entries.map((e) => e.id);

		it("takes the stored order when the stored note moved entries the editor did not touch", () => {
			const since = note({ entries: four() });
			const mine = note({ entries: four() });
			const stored = note({ entries: [text("e4", "Maman"), text("e1", "One"), text("e2", "Two"), text("e3", "Three")] });
			const merged = mergeLocalEdit(since, mine, stored);
			expect(ids(merged)).toEqual(["e4", "e1", "e2", "e3"]);
			// The editor's objects, only placed in the stored order
			expect(merged.entries[0]).toBe(mine.entries[3]);
		});

		it("keeps an entry the editor typed in, at its place in the stored order", () => {
			const since = note({ entries: four() });
			const mine = note({ entries: [text("e1", "One"), text("e2", "Two typed"), text("e3", "Three"), text("e4", "Maman")] });
			const stored = note({ entries: [text("e4", "Maman"), text("e1", "One"), text("e2", "Two"), text("e3", "Three")] });
			const merged = mergeLocalEdit(since, mine, stored);
			expect(ids(merged)).toEqual(["e4", "e1", "e2", "e3"]);
			expect(merged.entries[2]).toBe(mine.entries[1]);
			expect((merged.entries[2].params as any).text).toBe("Two typed");
		});

		it("places an entry the editor added after the entry it follows on the editor", () => {
			const since = note({ entries: four() });
			const mine = note({ entries: [text("e1", "One"), text("x", "Mine new"), text("e2", "Two"), text("e3", "Three"), text("e4", "Maman")] });
			const stored = note({ entries: [text("e4", "Maman"), text("e1", "One"), text("e2", "Two"), text("e3", "Three")] });
			const merged = mergeLocalEdit(since, mine, stored);
			expect(ids(merged)).toEqual(["e4", "e1", "x", "e2", "e3"]);
		});

		it("places an entry the editor added first on the editor first", () => {
			const since = note({ entries: four() });
			const mine = note({ entries: [text("x", "Mine new"), ...four()] });
			const stored = note({ entries: [text("e4", "Maman"), text("e1", "One"), text("e2", "Two"), text("e3", "Three")] });
			expect(ids(mergeLocalEdit(since, mine, stored))).toEqual(["x", "e4", "e1", "e2", "e3"]);
		});

		it("leaves out an entry the editor deleted while the stored note moved the others", () => {
			const since = note({ entries: four() });
			const mine = note({ entries: [text("e1", "One"), text("e3", "Three"), text("e4", "Maman")] });
			const stored = note({ entries: [text("e4", "Maman"), text("e1", "One"), text("e2", "Two"), text("e3", "Three")] });
			expect(ids(mergeLocalEdit(since, mine, stored))).toEqual(["e4", "e1", "e3"]);
		});

		it("keeps the editor's order when the editor moved entries and the stored note did not", () => {
			const since = note({ entries: four() });
			const mine = note({ entries: [text("e2", "Two"), text("e1", "One"), text("e3", "Three"), text("e4", "Maman")] });
			const stored = note({ entries: four(), title: "Server" });
			const merged = mergeLocalEdit(since, mine, stored);
			expect(ids(merged)).toEqual(["e2", "e1", "e3", "e4"]);
			expect(merged.title).toBe("Server");
		});

		it("keeps the editor's order when both moved entries, the stored note's new ones still placed", () => {
			const since = note({ entries: four() });
			const mine = note({ entries: [text("e2", "Two"), text("e1", "One"), text("e3", "Three"), text("e4", "Maman")] });
			const stored = note({ entries: [text("e4", "Maman"), text("n1", "New from server"), text("e1", "One"), text("e2", "Two"), text("e3", "Three")] });
			expect(ids(mergeLocalEdit(since, mine, stored))).toEqual(["e2", "e1", "e3", "e4", "n1"]);
		});
	});
});
