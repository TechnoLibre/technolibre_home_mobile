import { describe, expect, it, vi } from "vitest";

// Neither plugin has a vitest alias; the note screen imports both.
vi.mock("@capacitor/camera", () => ({
    Camera: { getPhoto: vi.fn(), requestPermissions: vi.fn() },
    CameraResultType: { Uri: "uri" },
    CameraSource: { Camera: "CAMERA", Photos: "PHOTOS" },
}));
vi.mock("@capacitor/geolocation", () => ({
    Geolocation: {
        requestPermissions: vi.fn(),
        watchPosition: vi.fn(),
        clearWatch: vi.fn(async () => undefined),
    },
}));
vi.mock("../services/networkService", () => ({
    networkService: {
        isOnline: vi.fn(async () => true),
        status: vi.fn(async () => ({ connected: true, connectionType: "wifi" })),
    },
}));

import { NoteComponent } from "../components/note/note_component";
import { OdooRpcError, ServerUnreachableError } from "../services/odoo/odooRpcClient";
import { t } from "../i18n";

const cfgA = { id: "a", name: "Serveur A", appUrl: "https://a.example.com" };
const cfgB = { id: "b", name: "Serveur B", appUrl: "https://b.example.com" };

/** A note screen without Owl: its state, its services and its push stubbed. */
function screen() {
    const databaseService = {
        markNotePendingForConfigs: vi.fn(async () => undefined),
        setNotePerServerStatus: vi.fn(async () => undefined),
        refreshNoteSyncStatus: vi.fn(async () => undefined),
        getNoteSyncInfo: vi.fn(async () => ({ syncStatus: "pending" })),
        getNoteLinks: vi.fn(async () => []),
        setNoteSyncInfo: vi.fn(async () => undefined),
    };
    const syncService = {
        pushEach: (_noteId: string, ids: string[], fn: (id: string) => Promise<unknown>) => Promise.all(ids.map(fn)),
        skippedFiles: vi.fn(async () => []),
        dateProposals: vi.fn(async () => []),
        unsentFiles: vi.fn(async () => []),
    };
    const c = new (NoteComponent as any)();
    c.state = {
        noteId: "n1",
        isSyncing: false,
        syncStatus: "local",
        syncConfigId: null,
        syncConfigs: [cfgA, cfgB],
        selectedConfigIds: [],
        syncAnnouncement: "",
    };
    c.env = { databaseService, syncService };
    c.showErrorDialog = vi.fn();
    c.doPushCore = vi.fn();
    return { c, databaseService };
}

describe("note screen push to a server that does not answer", () => {
    it("an unreachable server marks the note pending, without a dialog", async () => {
        const { c, databaseService } = screen();
        c.doPushCore.mockRejectedValue(new ServerUnreachableError("timeout"));
        await c.doPush(cfgA);
        expect(databaseService.markNotePendingForConfigs).toHaveBeenCalledWith("n1", ["a"]);
        expect(databaseService.setNotePerServerStatus).not.toHaveBeenCalledWith("n1", "a", "error");
        expect(c.showErrorDialog).not.toHaveBeenCalled();
        expect(c.state.syncStatus).toBe("pending");
        expect(c.state.syncAnnouncement).toBe(t("label.sync_announce_pending_unreachable"));
    });

    it("a refused push still shows the error dialog", async () => {
        const { c, databaseService } = screen();
        c.doPushCore.mockRejectedValue(new OdooRpcError("denied", null));
        await c.doPush(cfgA);
        expect(databaseService.setNotePerServerStatus).toHaveBeenCalledWith("n1", "a", "error");
        expect(c.showErrorDialog).toHaveBeenCalledTimes(1);
        expect(c.showErrorDialog.mock.calls[0][0]).toContain("denied");
        expect(c.state.syncStatus).toBe("error");
    });

    it("with two servers, only the refusal reaches the dialog", async () => {
        const { c, databaseService } = screen();
        c.doPushCore.mockImplementation(async (cfg: { id: string }) => {
            throw cfg.id === "a" ? new ServerUnreachableError("timeout") : new OdooRpcError("denied", null);
        });
        await c.doPushAll([cfgA, cfgB]);
        expect(databaseService.markNotePendingForConfigs).toHaveBeenCalledWith("n1", ["a"]);
        expect(databaseService.setNotePerServerStatus).toHaveBeenCalledWith("n1", "b", "error");
        expect(databaseService.setNotePerServerStatus).not.toHaveBeenCalledWith("n1", "a", "error");
        expect(c.showErrorDialog).toHaveBeenCalledTimes(1);
        const text = c.showErrorDialog.mock.calls[0][0];
        expect(text).toContain(cfgB.name);
        expect(text).not.toContain(cfgA.name);
    });

    it("every server unreachable: pending, no dialog", async () => {
        const { c, databaseService } = screen();
        c.doPushCore.mockRejectedValue(new ServerUnreachableError("timeout"));
        await c.doPushAll([cfgA, cfgB]);
        expect(databaseService.markNotePendingForConfigs).toHaveBeenCalledWith("n1", ["a"]);
        expect(databaseService.markNotePendingForConfigs).toHaveBeenCalledWith("n1", ["b"]);
        expect(c.showErrorDialog).not.toHaveBeenCalled();
        expect(c.state.syncStatus).toBe("pending");
        expect(c.state.syncAnnouncement).toBe(t("label.sync_announce_pending_unreachable"));
    });

    it.each([
        [new Error("HTTP 301 depuis https://a.example.com/web/dataset/call_kw — <html>Moved</html>"), "Moved"],
        [new Error("Réponse non-JSON (HTTP 200) de https://a.example.com/web/dataset/call_kw : <html>site</html>"), "site"],
    ])("an https server answering 301 or a 200 HTML page still shows the error dialog (%#)", async (error, preview) => {
        const { c, databaseService } = screen();
        c.doPushCore.mockRejectedValue(error);
        await c.doPush(cfgA);
        expect(databaseService.setNotePerServerStatus).toHaveBeenCalledWith("n1", "a", "error");
        expect(databaseService.markNotePendingForConfigs).not.toHaveBeenCalled();
        expect(c.showErrorDialog).toHaveBeenCalledTimes(1);
        expect(c.showErrorDialog.mock.calls[0][0]).toContain(preview);
        expect(c.state.syncStatus).toBe("error");
    });
});
