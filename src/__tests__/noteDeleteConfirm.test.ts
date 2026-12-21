import { afterEach, describe, expect, it, vi } from "vitest";

import { getCurrentLocale, t } from "../i18n";
import { deleteConfirmText, noteCopiesLine } from "../services/note/noteFileCleanup";
import { formatBytes } from "../utils/formatBytes";

afterEach(() => {
    vi.restoreAllMocks();
});

describe("note deletion: app copies freed", () => {
    it("names the copies a note's deletion frees, with their size", async () => {
        const freedBy = vi.fn(async () => ({ count: 2, bytes: 4096 }));
        expect(await noteCopiesLine(freedBy)).toBe(
            t("note_file.delete_note_copies", { count: 2, size: formatBytes(4096, getCurrentLocale()) }),
        );
        expect(freedBy).toHaveBeenCalledTimes(1);
    });

    it("says nothing without copies, or when the count fails", async () => {
        expect(await noteCopiesLine(async () => ({ count: 0, bytes: 0 }))).toBe("");
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        expect(await noteCopiesLine(async () => { throw new Error("db"); })).toBe("");
        expect(warn).toHaveBeenCalledTimes(1);
    });

    it("an entry's question gains the copy line only when a copy is freed", () => {
        const lang = getCurrentLocale();
        expect(deleteConfirmText("entry", "Delete?", { count: 0, bytes: 0 }, lang)).toBe("Delete?");
        expect(deleteConfirmText("entry", "Delete?", { count: 1, bytes: 2048 }, lang)).toBe(
            `Delete?\n${t("note_file.delete_copy_confirm", { size: formatBytes(2048, lang) })}`,
        );
    });
});
