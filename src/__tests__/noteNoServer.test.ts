import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import { EventBus } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";
import { NoteComponent } from "../components/note/note_component";
import { CALENDAR_HANDOFF_KEY } from "../services/calendarView";
import { Events } from "../constants/events";
import { t } from "../i18n";

/** A sessionStorage for node: a plain map behind the Storage calls the screen makes. */
function stubSessionStorage(): Map<string, string> {
    const store = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, String(v)); },
        removeItem: (k: string) => { store.delete(k); },
    });
    return store;
}

/** A note screen without Owl, on note n1, with no Odoo application configured. */
function screen(apps: unknown[] = []) {
    const eventBus = new EventBus();
    const c = new (NoteComponent as any)();
    c.state = {
        noteId: "n1",
        isSyncing: false,
        newNote: false,
        syncStatus: "local",
        syncConfigId: null,
        syncConfigs: [],
        selectedConfigIds: [],
        showConfigPicker: false,
        syncAnnouncement: "",
    };
    c.env = {
        appService: { getApps: vi.fn(async () => apps) },
        databaseService: { getNoteSyncStop: vi.fn(async () => null) },
        eventBus,
    };
    return { c, eventBus };
}

describe("note screen without a server", () => {
    let store: Map<string, string>;

    beforeEach(() => {
        store = stubSessionStorage();
        vi.mocked(Dialog.alert).mockClear();
        vi.mocked(Dialog.confirm).mockClear();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("the calendar handoff opens nothing without a server", async () => {
        store.set(CALENDAR_HANDOFF_KEY, JSON.stringify({ noteId: "n1", day: "2026-03-10" }));
        const { c } = screen();
        await c.consumeCalendarHandoff();
        expect(Dialog.alert).not.toHaveBeenCalled();
        expect(Dialog.confirm).not.toHaveBeenCalled();
        expect(c.state.showConfigPicker).toBe(false);
        expect(store.has(CALENDAR_HANDOFF_KEY)).toBe(false);
    });

    it("showSyncButton is false for a local note without server, true with a server or a synced status", () => {
        const { c } = screen();
        expect(c.showSyncButton).toBe(false);
        c.state.syncConfigs = [{ id: "a", name: "A", appUrl: "https://a.example.com" }];
        expect(c.showSyncButton).toBe(true);
        c.state.syncConfigs = [];
        c.state.syncStatus = "synced";
        expect(c.showSyncButton).toBe(true);
    });

    it("openSyncPicker without a server offers to add one", async () => {
        vi.mocked(Dialog.confirm).mockResolvedValueOnce({ value: true });
        const { c, eventBus } = screen();
        const seen: unknown[] = [];
        eventBus.addEventListener(Events.ROUTER_NAVIGATION, (ev) => seen.push((ev as CustomEvent).detail));
        await c.openSyncPicker();
        expect(Dialog.alert).not.toHaveBeenCalled();
        expect(Dialog.confirm).toHaveBeenCalledWith(expect.objectContaining({
            message: t("label.sync_no_server"),
            okButtonTitle: t("label.sync_add_server"),
        }));
        expect(seen).toEqual([{ url: "/applications/add" }]);
    });

    it("pushToOdoo without a server offers to add one, and a refusal stays on the note", async () => {
        vi.mocked(Dialog.confirm).mockResolvedValueOnce({ value: false });
        const { c, eventBus } = screen();
        const seen: unknown[] = [];
        eventBus.addEventListener(Events.ROUTER_NAVIGATION, (ev) => seen.push((ev as CustomEvent).detail));
        await c.pushToOdoo();
        expect(Dialog.alert).not.toHaveBeenCalled();
        expect(Dialog.confirm).toHaveBeenCalledWith(expect.objectContaining({ message: t("label.sync_no_server") }));
        expect(seen).toEqual([]);
    });
});
