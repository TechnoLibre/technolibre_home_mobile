// @vitest-environment jsdom
// Options › Fonctionnalités: the « Titres seulement » switch beside the
// search narrows it to the labels in the page language, and the page
// keeps the choice across visits. In the tree, the rows a search keeps
// only around a match are muted.
import { afterEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the screen on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { EventBus, mount } from "@odoo/owl";
import { OptionsFeaturesComponent } from "../components/options/features/options_features_component";

const KEY = "options.features.titlesOnly";
let destroy: (() => void) | null = null;
let store: Record<string, string> = {};

/** The view mounted with `stored` as the localStorage content. */
async function mounted(stored: Record<string, string> = {}): Promise<HTMLElement> {
    store = { app_lang: "fr", ...stored };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    history.replaceState(null, "", "/options/features");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const component = await mount(OptionsFeaturesComponent as any, host,
        { env: { eventBus: new EventBus() } } as any);
    destroy = () => (component as any).__owl__.app.destroy();
    return host;
}

async function settle(): Promise<void> {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 10));
}

const switchOf = (host: HTMLElement): HTMLButtonElement =>
    host.querySelector(".features__filters [role='switch']") as HTMLButtonElement;

async function search(host: HTMLElement, query: string): Promise<void> {
    const input = host.querySelector(".features__search") as HTMLInputElement;
    input.value = query;
    input.dispatchEvent(new Event("input"));
    await settle();
}

afterEach(() => {
    destroy?.();
    destroy = null;
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
});

describe("Fonctionnalités: « Titres seulement » switch", () => {
    it("is a labelled switch, off by default", async () => {
        const host = await mounted();
        const sw = switchOf(host);
        expect(sw).not.toBeNull();
        expect(sw.tagName).toBe("BUTTON");
        expect(sw.getAttribute("aria-checked")).toBe("false");
        expect(sw.textContent?.trim()).toBe("Titres seulement");
    });

    it("narrows the search to the labels, and says when none matches", async () => {
        const host = await mounted();
        // « maplibre » is in a description, in no label.
        await search(host, "maplibre");
        expect(host.querySelectorAll(".features__tree [role='treeitem']").length)
            .toBeGreaterThan(0);
        expect(host.querySelector(".features__no-match")).toBeNull();
        switchOf(host).click();
        await settle();
        expect(switchOf(host).getAttribute("aria-checked")).toBe("true");
        expect(host.querySelectorAll(".features__tree [role='treeitem']").length).toBe(0);
        expect(host.querySelector(".features__no-match")).not.toBeNull();
        switchOf(host).click();
        await settle();
        expect(switchOf(host).getAttribute("aria-checked")).toBe("false");
        expect(host.querySelector(".features__no-match")).toBeNull();
    });

    it("keeps the choice in localStorage", async () => {
        const host = await mounted();
        switchOf(host).click();
        await settle();
        expect(store[KEY]).toBe("true");
        switchOf(host).click();
        await settle();
        expect(store[KEY]).toBe("false");
    });

    it("starts on when the stored choice is on", async () => {
        const host = await mounted({ [KEY]: "true" });
        expect(switchOf(host).getAttribute("aria-checked")).toBe("true");
        await search(host, "maplibre");
        expect(host.querySelector(".features__no-match")).not.toBeNull();
    });
});

describe("Fonctionnalités: the rows a search keeps", () => {
    const rowsOf = (host: HTMLElement) =>
        [...host.querySelectorAll(".features__tree .features__row")].map((r) => ({
            label: r.querySelector(".features__label")!.textContent!.trim(),
            context: r.classList.contains("features__row--context"),
        }));
    const holds = (label: string) =>
        label.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().includes("liste");

    it("mutes the rows kept only to show where a match sits", async () => {
        const host = await mounted({ [KEY]: "true" });
        await search(host, "liste");
        const rows = rowsOf(host);
        expect(rows.filter((r) => holds(r.label)).length).toBeGreaterThan(0);
        expect(rows.filter((r) => !holds(r.label)).length).toBeGreaterThan(0);
        for (const r of rows) expect(r.context).toBe(!holds(r.label));
    });

    it("mutes no row without a search", async () => {
        const host = await mounted();
        expect(rowsOf(host).filter((r) => r.context)).toEqual([]);
        await search(host, "liste");
        await search(host, "");
        expect(rowsOf(host).filter((r) => r.context)).toEqual([]);
    });
});
