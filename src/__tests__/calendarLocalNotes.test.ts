import { describe, expect, it, vi } from "vitest";

vi.mock("../services/networkService", () => ({
    networkService: {
        isOnline: vi.fn(async () => false),
        status: vi.fn(async () => ({ connected: false, connectionType: "none" })),
    },
}));

import { EventBus } from "@odoo/owl";
import { ActivityCalendarComponent } from "../components/activities/activity_calendar_component";
import { Events } from "../constants/events";
import type { Note } from "../models/note";

const dated: Note = {
    id: "n-dated",
    title: "Dentist",
    done: false,
    archived: false,
    pinned: false,
    tags: [],
    entries: [{ id: "e1", type: "date", params: { date: new Date(2026, 2, 10, 9).toISOString() } }],
};

const app = {
    url: "https://odoo.example.com",
    username: "user",
    password: "secret",
    database: "db",
    autoSync: false,
    pollIntervalMinutes: 0,
};

/** The calendar without Owl, its services stubbed; apps are the Odoo applications it reads. */
function calendar(apps: unknown[] = [], activities: unknown[] = [], links: unknown[] = []) {
    const eventBus = new EventBus();
    const calendarSync = {
        refresh: vi.fn(async () => ({ activities, uid: 2, truncated: false, error: null })),
        users: vi.fn(async () => []),
        cached: vi.fn(async () => activities),
    };
    const c = new (ActivityCalendarComponent as any)();
    c.env = {
        appService: { getApps: async () => apps },
        noteService: { getNotes: async () => [dated] },
        syncService: { calendar: calendarSync },
        databaseService: { getNoteLinksForConfig: async () => links },
        eventBus,
    };
    c.setup();
    return { c, eventBus };
}

describe("calendar without a server", () => {
    it("without a server, shows the dated notes and no offline line", async () => {
        const { c } = calendar();
        await c.refresh();
        expect(c.state.datedNotes.map((n: { noteId: string }) => n.noteId)).toEqual(["n-dated"]);
        expect(c.state.datedNotes[0].day).toBe("2026-03-10");
        expect(c.state.offline).toBe(false);
        expect(c.hasServer).toBe(false);
        c.selectDay("2026-03-10");
        expect(c.dayNotes.map((n: { noteId: string }) => n.noteId)).toEqual(["n-dated"]);
        expect(c.cells.find((cell: { day: string }) => cell.day === "2026-03-10").notes).toBe(1);
    });

    it("a note linked to an activity shows once, as the activity", async () => {
        const activity = {
            configId: "x", resId: 5, resModel: "res.partner", recordId: 1, recordName: "Acme", typeId: 1,
            typeName: "Call", summary: "", deadline: "2026-03-10", userId: 2, userName: "Me", done: false,
            dateDone: null, pending: false, fetchedAt: "t",
        };
        const { c } = calendar([app], [activity], [{ kind: "activity", resId: 5, noteId: dated.id }]);
        await c.refresh();
        expect(c.hasServer).toBe(true);
        expect(c.state.datedNotes).toEqual([]);
        expect(c.state.offline).toBe(true);
    });

    it("a failing note read leaves the calendar without dated notes", async () => {
        const { c } = calendar();
        c.env.noteService.getNotes = async () => { throw new Error("db closed"); };
        await c.refresh();
        expect(c.state.datedNotes).toEqual([]);
        expect(c.state.loading).toBe(false);
    });

    it("openNote navigates to the note", () => {
        const { c, eventBus } = calendar();
        const seen: unknown[] = [];
        eventBus.addEventListener(Events.ROUTER_NAVIGATION, (ev) => seen.push((ev as CustomEvent).detail));
        c.openNote("n-dated");
        expect(seen).toEqual([{ url: "/note/n-dated" }]);
    });
});
