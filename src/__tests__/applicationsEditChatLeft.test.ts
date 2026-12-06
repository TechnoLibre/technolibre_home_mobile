// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";

const authenticate = vi.fn().mockResolvedValue(false);
vi.mock("../utils/biometryUtils", () => ({ BiometryUtils: { authenticateIfAvailable: () => authenticate() } }));
vi.mock("@capacitor/dialog", () => ({ Dialog: { alert: vi.fn() } }));

import { ApplicationsEditComponent } from "../components/applications/edit/applications_edit_component";

const stored = {
    url: "https://odoo.example.test", username: "alice", password: "pw",
    database: "db1", odooVersion: "18.0", autoSync: false, pollIntervalMinutes: 5,
    ntfyUrl: "", ntfyTopic: "",
};

function make(posts: number, files: number) {
    (globalThis as any).localStorage = {
        getItem: (k: string) => (k === "app_lang" ? "en" : null),
        setItem: () => {},
        removeItem: () => {},
    };
    const queue = {
        pendingPostCount: vi.fn().mockResolvedValue(posts),
        pendingUploadCount: vi.fn().mockResolvedValue(files),
    };
    const edit = vi.fn().mockResolvedValue(true);
    const c = new (ApplicationsEditComponent as any)();
    c.env = {
        router: { getRouteParams: () => new Map([["url", encodeURIComponent(stored.url)], ["username", "alice"]]) },
        appService: { getMatch: vi.fn().mockResolvedValue(stored), edit },
        syncService: { chat: { queue, repo: { draftFileCount: vi.fn().mockResolvedValue(0) } } },
    };
    c.setup();
    Object.assign(c.state.app, stored, { ignore_password: true });
    c.state.originalAppID = { url: stored.url, username: stored.username };
    return { c, queue, edit };
}

afterEach(() => {
    delete (globalThis as any).localStorage;
    authenticate.mockClear();
    vi.restoreAllMocks();
});

describe("editing an application to another account announces its unsent chat", () => {
    it("another login: the unsent posts and files are announced, and a no keeps the application as it was", async () => {
        const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
        const { c, queue, edit } = make(2, 1);
        c.state.app.username = "bob";
        await c.onAppEditFormSubmit();
        expect(queue.pendingPostCount).toHaveBeenCalledWith("https://odoo.example.test|alice|db1");
        const text = ask.mock.calls[0][0] as string;
        expect(text).toContain("another login, database or server");
        expect(text).toContain("2 message(s)");
        expect(text).toContain("1 file(s)");
        expect(authenticate).not.toHaveBeenCalled();
        expect(edit).not.toHaveBeenCalled();
    });

    it("another database, answered yes: the save goes on", async () => {
        const ask = vi.spyOn(window, "confirm").mockReturnValue(true);
        const { c } = make(0, 3);
        c.state.app.database = "db2";
        await c.onAppEditFormSubmit();
        expect(ask.mock.calls[0][0]).toContain("3 file(s)");
        expect(ask.mock.calls[0][0]).not.toContain("message(s)");
        expect(authenticate).toHaveBeenCalledTimes(1);
    });

    it("nothing unsent, a url merely respelled, or the password alone: no question", async () => {
        const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
        const quiet = make(0, 0);
        quiet.c.state.app.username = "bob";
        await quiet.c.onAppEditFormSubmit();
        const respelled = make(4, 4);
        respelled.c.state.app.url = "https://ODOO.example.test/";
        await respelled.c.onAppEditFormSubmit();
        const password = make(4, 4);
        password.c.state.app.password = "other";
        await password.c.onAppEditFormSubmit();
        expect(ask).not.toHaveBeenCalled();
        expect(respelled.queue.pendingPostCount).not.toHaveBeenCalled();
        expect(authenticate).toHaveBeenCalledTimes(3);
    });

    it("French: the question and the counts are translated", async () => {
        const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
        const { c } = make(2, 0);
        (globalThis as any).localStorage.getItem = (k: string) => (k === "app_lang" ? "fr" : null);
        c.state.app.username = "bob";
        await c.onAppEditFormSubmit();
        expect(ask.mock.calls[0][0]).toContain("autre identifiant");
        expect(ask.mock.calls[0][0]).toContain("2 message(s) pas encore envoyé(s)");
    });
});
