import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

import { migrationBootProgress } from "../js/bootMigrationProgress";

const HTML = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "..", "index.html"), "utf8");

/** A localStorage holding the app language `lang`. */
function stubLanguage(lang: "fr" | "en") {
    vi.stubGlobal("localStorage", { getItem: () => lang, setItem: () => {}, removeItem: () => {} });
}

/**
 * The page's boot screen, a step writer as app.ts's setBootStep, and the
 * text changes a screen reader is told of: those inside the polite live
 * region #boot-screen and outside any aria-hidden subtree.
 */
function bootScreen() {
    const dom = new JSDOM(HTML);
    const doc = dom.window.document;
    const screen = doc.getElementById("boot-screen")!;
    const announced: string[] = [];
    const observer = new dom.window.MutationObserver((records) => {
        for (const r of records) {
            const el = r.target.nodeType === 1 ? (r.target as Element) : r.target.parentElement!;
            if (el.closest("[aria-hidden='true']")) continue;
            const text = el.textContent ?? "";
            if (announced[announced.length - 1] !== text) announced.push(text);
        }
    });
    observer.observe(screen, { subtree: true, childList: true, characterData: true });
    const setStep = (msg: string) => { doc.getElementById("boot-step")!.textContent = msg; };
    /** Lets the observer's callback, queued as a microtask, run. */
    const flush = () => new Promise<void>((r) => setTimeout(r, 0));
    return { doc, announced, setStep, flush };
}

describe("boot screen during the migrations", () => {
    beforeEach(() => { vi.spyOn(console, "log").mockImplementation(() => {}); });
    afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

    it("keeps the progress line out of the live region's announcements", () => {
        const { doc } = bootScreen();
        const screen = doc.getElementById("boot-screen")!;
        expect(screen.getAttribute("role")).toBe("status");
        expect(screen.getAttribute("aria-live")).toBe("polite");
        const progress = doc.getElementById("boot-progress")!;
        expect(screen.contains(progress)).toBe(true);
        expect(progress.getAttribute("aria-hidden")).toBe("true");
        expect(doc.getElementById("boot-step")!.closest("[aria-hidden='true']")).toBeNull();
    });

    it("announces the start and the end of 56 migrations, and shows each one", async () => {
        stubLanguage("fr");
        const { doc, announced, setStep, flush } = bootScreen();
        const progress = migrationBootProgress(doc, setStep);
        const shown: string[] = [];
        for (let i = 1; i <= 56; i++) {
            progress.onProgress(i, 56, `étape ${i}`);
            shown.push(doc.getElementById("boot-progress")!.textContent ?? "");
        }
        await flush();
        expect(announced).toEqual(["Mise à jour de la base, 56 migrations…"]);
        expect(shown[0]).toBe("Migration 1/56 — étape 1");
        expect(shown[55]).toBe("Migration 56/56 — étape 56");
        progress.done();
        await flush();
        expect(announced).toEqual(["Mise à jour de la base, 56 migrations…", "Base à jour, 56 migrations faites"]);
        expect(doc.getElementById("boot-progress")!.textContent).toBe("");
    });

    it("says one migration in the singular", async () => {
        stubLanguage("en");
        const { doc, announced, setStep, flush } = bootScreen();
        const progress = migrationBootProgress(doc, setStep);
        progress.onProgress(1, 1, "Ajout colonne");
        await flush();
        // The descriptions are written in French: an English screen shows the rank only
        expect(doc.getElementById("boot-progress")!.textContent).toBe("Migration 1/1…");
        progress.done();
        await flush();
        expect(announced).toEqual(["Updating the database, 1 migration…", "Database up to date, 1 migration done"]);
    });

    it("announces nothing when no migration ran", async () => {
        const { doc, announced, setStep, flush } = bootScreen();
        migrationBootProgress(doc, setStep).done();
        await flush();
        expect(announced).toEqual([]);
    });
});
