import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@capacitor/app", () => ({ App: { addListener: vi.fn(), exitApp: vi.fn() } }));
vi.mock("@capacitor/status-bar", () => ({ StatusBar: { setStyle: vi.fn() }, Style: { Dark: "DARK" } }));

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { EventBus } from "@odoo/owl";
import { RootComponent } from "../components/root/root_component";
import { Events } from "../constants/events";
import { PULLED_RUN_MS } from "../services/note/pullChanges";

/** A root without Owl: its state and env set by hand, navigations recorded. */
function root() {
    const c = new (RootComponent as any)();
    const eventBus = new EventBus();
    const navigations: string[] = [];
    eventBus.addEventListener(Events.ROUTER_NAVIGATION, (ev: any) => navigations.push(ev.detail.url));
    c.env = { eventBus };
    c.state = { pulledRun: { noteIds: [], conflictNoteIds: [] } };
    return { c, eventBus, navigations };
}

/** The detail of a NOTES_PULLED_RUN. */
const run = (noteIds: string[], conflictNoteIds: string[] = []) => ({ detail: { noteIds, conflictNoteIds } });

let lang = "fr";

beforeEach(() => {
    lang = "fr";
    vi.useFakeTimers();
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? lang : null),
        setItem: () => {},
        removeItem: () => {},
    });
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("RootComponent pulled run message", () => {
    it("shows « N notes mises à jour depuis Odoo · Voir » for 8 s", () => {
        const { c } = root();
        c.showPulledRun(run(["a", "b", "c"]));
        expect(c.pulledRunShown()).toBe(true);
        expect(c.pulledRunText()).toBe("3 notes mises à jour depuis Odoo");
        expect(c.pulledRunAction()).toBe("Voir");
        expect(PULLED_RUN_MS).toBe(8000);
        vi.advanceTimersByTime(7999);
        expect(c.pulledRunShown()).toBe(true);
        vi.advanceTimersByTime(1);
        expect(c.pulledRunShown()).toBe(false);
    });

    it("a conflict settled while the message shows is no longer counted when a later run joins it", async () => {
        const { c } = root();
        const open = new Set(["x"]);
        c.env.databaseService = { getConflictNoteIds: vi.fn(async () => new Set(open)) };
        c.showPulledRun(run([], ["x"]));
        expect(c.pulledRunText()).toBe("1 note en conflit avec Odoo");
        // Resolved, then changed by a pull within the 8 s
        open.delete("x");
        c.showPulledRun(run(["x"]));
        await vi.advanceTimersByTimeAsync(0);
        expect(c.pulledRunText()).toBe("1 note mise à jour depuis Odoo");
        expect(c.pulledRunAction()).toBe("Voir");
    });

    it("a conflict still open stays counted when a later run joins it", async () => {
        const { c } = root();
        c.env.databaseService = { getConflictNoteIds: vi.fn(async () => new Set(["x"])) };
        c.showPulledRun(run([], ["x"]));
        c.showPulledRun(run(["y"]));
        await vi.advanceTimersByTimeAsync(0);
        expect(c.pulledRunText()).toBe("1 note mise à jour, 1 en conflit");
    });

    it("one note reads in the singular", () => {
        const { c } = root();
        c.showPulledRun(run(["a"]));
        expect(c.pulledRunText()).toBe("1 note mise à jour depuis Odoo");
    });

    it("a second run while the message shows joins its notes and restarts the 8 s", () => {
        const { c } = root();
        c.showPulledRun(run(["a", "b"]));
        vi.advanceTimersByTime(5000);
        c.showPulledRun(run(["b", "c"], ["d"]));
        expect(c.pulledRunText()).toBe("3 notes mises à jour, 1 en conflit");
        vi.advanceTimersByTime(5000);
        expect(c.pulledRunShown()).toBe(true);
        vi.advanceTimersByTime(3000);
        expect(c.pulledRunShown()).toBe(false);
        // Hidden, the next run counts its own notes only
        c.showPulledRun(run(["e"]));
        expect(c.pulledRunText()).toBe("1 note mise à jour depuis Odoo");
    });

    it("updates and conflicts: « N notes mises à jour, M en conflit · Voir »", () => {
        const { c } = root();
        c.showPulledRun(run(["a", "b", "c"], ["x"]));
        expect(c.pulledRunText()).toBe("3 notes mises à jour, 1 en conflit");
        expect(c.pulledRunAction()).toBe("Voir");
        c.closePulledRun();
        c.showPulledRun(run(["a"], ["x", "y"]));
        expect(c.pulledRunText()).toBe("1 note mise à jour, 2 en conflit");
    });

    it("a note changed and in conflict counts in the conflicts only", () => {
        const { c } = root();
        c.showPulledRun(run(["a", "x"], ["x"]));
        expect(c.pulledRunText()).toBe("1 note mise à jour, 1 en conflit");
        c.closePulledRun();
        c.showPulledRun(run(["x"], ["x"]));
        expect(c.pulledRunText()).toBe("1 note en conflit avec Odoo");
    });

    it("one conflict alone: « Résoudre » opens the note on its conflict sheet", () => {
        const { c, navigations } = root();
        c.showPulledRun(run([], ["n/1"]));
        expect(c.pulledRunText()).toBe("1 note en conflit avec Odoo");
        expect(c.pulledRunAction()).toBe("Résoudre");
        c.seePulledRun();
        expect(navigations).toEqual(["/note/n%2F1?resolve=1"]);
        expect(c.pulledRunShown()).toBe(false);
    });

    it("several conflicts alone: « N notes en conflit avec Odoo · Voir »", () => {
        const { c, navigations } = root();
        c.showPulledRun(run([], ["x", "y"]));
        expect(c.pulledRunText()).toBe("2 notes en conflit avec Odoo");
        expect(c.pulledRunAction()).toBe("Voir");
        c.seePulledRun();
        expect(navigations).toEqual(["/notes/updated"]);
    });

    it("says the four cases in English, each count from its own key", () => {
        lang = "en";
        const { c } = root();
        const said = (noteIds: string[], conflicts: string[]) => {
            c.closePulledRun();
            c.showPulledRun(run(noteIds, conflicts));
            return `${c.pulledRunText()} · ${c.pulledRunAction()}`;
        };
        expect(said(["a", "b", "c"], [])).toBe("3 notes updated from Odoo · Show");
        expect(said(["a", "b", "c"], ["x"])).toBe("3 notes updated, 1 in conflict · Show");
        expect(said(["a"], ["x", "y"])).toBe("1 note updated, 2 in conflict · Show");
        expect(said([], ["x"])).toBe("1 note in conflict with Odoo · Resolve");
        expect(said([], ["x", "y"])).toBe("2 notes in conflict with Odoo · Show");
    });

    it("a run with no note, or no detail, shows nothing", () => {
        const { c } = root();
        c.showPulledRun(run([], []));
        expect(c.pulledRunShown()).toBe(false);
        c.showPulledRun({ detail: {} });
        c.showPulledRun(undefined);
        expect(c.pulledRunShown()).toBe(false);
    });

    it("Voir opens the list filtered on them", () => {
        const { c, navigations } = root();
        c.showPulledRun(run(["a", "b"]));
        c.seePulledRun();
        expect(navigations).toEqual(["/notes/updated"]);
        expect(c.pulledRunShown()).toBe(false);
    });

    it("✕ closes the message", () => {
        const { c } = root();
        c.showPulledRun(run(["a", "b"]));
        c.closePulledRun();
        expect(c.pulledRunShown()).toBe(false);
        // The timer of the closed message hides nothing later
        c.showPulledRun(run(["a", "b", "c", "d", "e"]));
        vi.advanceTimersByTime(PULLED_RUN_MS - 1);
        expect(c.pulledRunShown()).toBe(true);
    });

    it("the message sits in a status region the root always renders; the banner is gone", () => {
        const src = readFileSync(
            resolve(dirname(fileURLToPath(import.meta.url)), "../components/root/root_component.ts"), "utf-8");
        const region = src.match(/<div class="pulled-run-region"[^>]*>([\s\S]*?)<\/div>\s*<NfcReceivedNoticeComponent/);
        expect(region, "region before the NFC notice, at the root's top level").not.toBeNull();
        expect(region![0]).toMatch(/^<div class="pulled-run-region" role="status" aria-live="polite">/);
        expect(region![1]).toContain(`t-if="pulledRunShown()"`);
        expect(region![1]).toContain("seePulledRun");
        expect(region![1]).toContain("pulledRunAction()");
        expect(region![1]).toContain("closePulledRun");
        expect(region![1]).toContain("t('aria.close_notification')");
        expect(src).toMatch(/addEventListener\(Events\.NOTES_PULLED_RUN/);
        expect(src).toMatch(/removeEventListener\(Events\.NOTES_PULLED_RUN/);
        expect(src).not.toMatch(/sync-banner|syncBanner|odoo_changes_available/);
    });
});
