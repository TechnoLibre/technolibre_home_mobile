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
import { networkService } from "../services/networkService";

/** A root without Owl: its state and env set by hand, navigations recorded. */
function root(pullNotesReport = vi.fn(async () => ({ updated: 0, noteIds: [] as string[] }))) {
    const c = new (RootComponent as any)();
    const eventBus = new EventBus();
    const navigations: string[] = [];
    eventBus.addEventListener(Events.ROUTER_NAVIGATION, (ev: any) => navigations.push(ev.detail.url));
    vi.spyOn(eventBus, "trigger");
    const recheckOptionalModels = vi.fn(async () => ({ reached: true, caps: {} }));
    c.env = { eventBus, syncService: { pullNotesReport, recheckOptionalModels } };
    c.state = { syncBanner: false, syncBannerCount: 0, syncBannerCreds: null, pulledRun: 0 };
    return { c, eventBus, navigations, pullNotesReport, recheckOptionalModels };
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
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
    it("shows « N notes mises à jour depuis Odoo » for 8 s", () => {
        const { c } = root();
        c.showPulledRun({ detail: { count: 3 } });
        expect(c.state.pulledRun).toBe(3);
        expect(c.pulledRunText()).toBe("3 notes mises à jour depuis Odoo");
        expect(PULLED_RUN_MS).toBe(8000);
        vi.advanceTimersByTime(7999);
        expect(c.state.pulledRun).toBe(3);
        vi.advanceTimersByTime(1);
        expect(c.state.pulledRun).toBe(0);
    });

    it("one note reads in the singular", () => {
        const { c } = root();
        c.showPulledRun({ detail: { count: 1 } });
        expect(c.pulledRunText()).toBe("1 note mise à jour depuis Odoo");
    });

    it("a second run restarts the 8 s with its own count", () => {
        const { c } = root();
        c.showPulledRun({ detail: { count: 2 } });
        vi.advanceTimersByTime(5000);
        c.showPulledRun({ detail: { count: 4 } });
        vi.advanceTimersByTime(5000);
        expect(c.state.pulledRun).toBe(4);
        vi.advanceTimersByTime(3000);
        expect(c.state.pulledRun).toBe(0);
    });

    it("a run without a count shows nothing", () => {
        const { c } = root();
        c.showPulledRun({ detail: {} });
        expect(c.state.pulledRun).toBe(0);
    });

    it("Voir opens the list filtered on them", () => {
        const { c, navigations } = root();
        c.showPulledRun({ detail: { count: 2 } });
        c.seePulledRun();
        expect(navigations).toEqual(["/notes/updated"]);
        expect(c.state.pulledRun).toBe(0);
    });

    it("✕ closes the message", () => {
        const { c } = root();
        c.showPulledRun({ detail: { count: 2 } });
        c.closePulledRun();
        expect(c.state.pulledRun).toBe(0);
        // The timer of the closed message hides nothing later
        c.showPulledRun({ detail: { count: 5 } });
        vi.advanceTimersByTime(PULLED_RUN_MS - 1);
        expect(c.state.pulledRun).toBe(5);
    });

    it("the message sits in a status region the root always renders", () => {
        const src = readFileSync(
            resolve(dirname(fileURLToPath(import.meta.url)), "../components/root/root_component.ts"), "utf-8");
        const region = src.match(/<div class="pulled-run-region"[^>]*>([\s\S]*?)<\/div>\s*<NfcReceivedNoticeComponent/);
        expect(region, "region before the NFC notice, at the root's top level").not.toBeNull();
        expect(region![0]).toMatch(/^<div class="pulled-run-region" role="status" aria-live="polite">/);
        expect(region![1]).toContain(`t-if="state.pulledRun > 0"`);
        expect(region![1]).toContain("seePulledRun");
        expect(region![1]).toContain("closePulledRun");
        expect(region![1]).toContain("t('aria.close_notification')");
        expect(src).toMatch(/addEventListener\(Events\.NOTES_PULLED_RUN/);
        expect(src).toMatch(/removeEventListener\(Events\.NOTES_PULLED_RUN/);
    });

    it("a pull from the sync banner counts its notes too", async () => {
        const report = vi.fn(async () => ({ updated: 2, noteIds: ["a", "b"] }));
        const { c, eventBus } = root(report);
        const creds = { url: "https://odoo.invalid", username: "u", password: "p", database: "db" };
        c.state.syncBanner = true;
        c.state.syncBannerCreds = creds;
        await c.onSyncBannerSync();
        expect(c.state.syncBanner).toBe(false);
        expect(report).toHaveBeenCalledWith(creds, new Date(0));
        const calls = (eventBus.trigger as any).mock.calls;
        expect(calls.map((call: any[]) => call[0])).toEqual([Events.RELOAD_NOTES, Events.NOTES_PULLED_RUN]);
        expect(calls[1][1]).toEqual({ count: 2 });

        (eventBus.trigger as any).mockClear();
        report.mockResolvedValueOnce({ updated: 0, noteIds: [] });
        await c.onSyncBannerSync();
        expect((eventBus.trigger as any).mock.calls.map((call: any[]) => call[0])).toEqual([Events.RELOAD_NOTES]);
    });

    it("the banner's « Synchroniser », tapped by hand, rechecks the server before the pull", async () => {
        vi.spyOn(networkService, "isOnline").mockResolvedValue(true);
        const report = vi.fn(async () => ({ updated: 0, noteIds: [] as string[] }));
        const { c, recheckOptionalModels } = root(report);
        const creds = { url: "https://odoo.invalid", username: "u", password: "p", database: "db" };
        c.state.syncBannerCreds = creds;
        await c.onSyncBannerSync();
        expect(recheckOptionalModels).toHaveBeenCalledWith(creds, { online: true });
        expect(recheckOptionalModels.mock.invocationCallOrder[0]).toBeLessThan(report.mock.invocationCallOrder[0]);

        vi.spyOn(networkService, "isOnline").mockResolvedValue(false);
        await c.onSyncBannerSync();
        expect(recheckOptionalModels).toHaveBeenLastCalledWith(creds, { online: false });
        expect(report).toHaveBeenCalledTimes(2);
    });

    it("a failed recheck from the sync banner still pulls", async () => {
        const { c, recheckOptionalModels, pullNotesReport } = root();
        recheckOptionalModels.mockRejectedValueOnce(new Error("db busy"));
        vi.spyOn(console, "warn").mockImplementation(() => {});
        c.state.syncBannerCreds = { url: "https://odoo.invalid", username: "u", password: "p", database: "db" };
        await c.onSyncBannerSync();
        expect(pullNotesReport).toHaveBeenCalled();
    });

    it("a failed pull from the sync banner only warns", async () => {
        const report = vi.fn(async () => { throw new Error("offline"); });
        const { c, eventBus } = root(report as any);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        c.state.syncBannerCreds = { url: "https://odoo.invalid", username: "u", password: "p", database: "db" };
        await c.onSyncBannerSync();
        expect(warn).toHaveBeenCalled();
        expect((eventBus.trigger as any).mock.calls).toEqual([]);
    });
});
