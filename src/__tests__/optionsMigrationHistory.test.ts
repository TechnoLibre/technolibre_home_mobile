import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Dialog } from "@capacitor/dialog";

import {
    OptionsMigrationHistoryComponent,
    formatMigrationHistory,
} from "../components/options/migration_history/options_migration_history_component";
import { DatabaseService } from "../services/databaseService";
import type { MigrationHistoryEntry } from "../services/migrationService";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";

const ENTRY: MigrationHistoryEntry = {
    version: 2026031801,
    description: "Ajout colonne",
    executedAt: "2026-03-18T10:00:00.000Z",
    durationMs: 12,
    fromVersion: 0,
    counts: { notes: { migrated: 3, skipped: 1 }, tags: { migrated: 0, skipped: 0 } },
};

/** A localStorage holding the app language `lang`. */
function stubLanguage(lang: "fr" | "en") {
    vi.stubGlobal("localStorage", { getItem: () => lang, setItem: () => {}, removeItem: () => {} });
}

const click = (databaseService: DatabaseService) =>
    OptionsMigrationHistoryComponent.prototype.onShowHistoryClick.call(
        { databaseService } as unknown as OptionsMigrationHistoryComponent);

describe("Options › Migration history", () => {
    beforeEach(() => {
        SecureStoragePlugin._store.clear();
        vi.mocked(Dialog.alert).mockClear();
    });
    afterEach(() => vi.unstubAllGlobals());

    it("shows the rows of the database's migration_history table", async () => {
        stubLanguage("fr");
        const db = new DatabaseService();
        await db.initialize();
        await db.createMigrationHistoryTable();
        await db.addMigrationHistory([ENTRY]);
        await click(db);
        const { title, message } = vi.mocked(Dialog.alert).mock.calls[0][0];
        expect(title).toBe("Historique des migrations");
        expect(message).toContain("1. v0 → v2026031801");
        expect(message).toContain("Ajout colonne");
        expect(message).toContain("Durée : 12 ms");
        expect(message).toContain("notes : 3/4 migrée(s)");
        // A kind with nothing to migrate is left out
        expect(message).not.toContain("tags");
    });

    it("reads nothing from the secure store", async () => {
        stubLanguage("fr");
        const db = new DatabaseService();
        await db.initialize();
        await db.createMigrationHistoryTable();
        const get = vi.spyOn(SecureStoragePlugin, "get");
        await click(db);
        get.mockRestore();
        expect(get).not.toHaveBeenCalled();
        expect(vi.mocked(Dialog.alert).mock.calls[0][0].message).toBe("Aucune migration enregistrée.");
    });

    it("writes the history in English when the app is in English", () => {
        stubLanguage("en");
        const text = formatMigrationHistory([ENTRY]);
        expect(text).toContain("Duration: 12 ms");
        expect(text).toContain("notes: 3/4 migrated");
        expect(formatMigrationHistory([])).toBe("No migration recorded.");
    });

    it("tells a history that cannot be read", async () => {
        stubLanguage("en");
        const db = { getMigrationHistory: vi.fn().mockRejectedValue(new Error("locked")) } as unknown as DatabaseService;
        await click(db);
        expect(vi.mocked(Dialog.alert).mock.calls[0][0].message).toContain("locked");
        expect(vi.mocked(Dialog.alert).mock.calls[0][0].title).toBe("Migration history");
    });
});
