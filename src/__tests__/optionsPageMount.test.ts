// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the page on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

// A small registry stands in for the real one, so the page is tested without
// mounting the 16 real row components and their plugins.
vi.mock("../components/options/optionsRegistry", async () => {
    const { Component, useState, xml } = await import("@odoo/owl");
    const { useFeatureSection } = await import("../utils/featureSection");
    const real = await vi.importActual<typeof import("../components/options/optionsRegistry")>(
        "../components/options/optionsRegistry",
    );

    class StubAction extends Component {
        static template = xml`
          <li id="stub-action" class="options-list__item" t-att-hidden="props.hidden">
            <a href="#" data-options-primary="" t-on-click.stop.prevent="onClick"><t t-slot="icon"/><span>Act</span></a>
            <t t-slot="aside"/>
          </li>`;
        onClick() { (globalThis as any).__stubActionClicks = ((globalThis as any).__stubActionClicks ?? 0) + 1; }
    }

    class StubPanel extends Component {
        static template = xml`
          <li id="stub-panel" class="options-list__item" t-att-hidden="props.hidden">
            <div class="options-sync__header" role="button" t-on-click="toggle"><t t-slot="icon"/><span>Panel</span></div>
            <t t-slot="aside"/>
            <div t-if="state.expanded" class="stub-panel__body">open</div>
          </li>`;
        setup() {
            this.state = useState({ expanded: false });
            useFeatureSection("stub-panel", () => { this.state.expanded = true; });
        }
        state: any;
        toggle() { this.state.expanded = !this.state.expanded; }
    }

    return {
        ...real,
        OPTIONS_SECTIONS: [
            { id: "tools", titleKey: "options.section.tools" },
            { id: "about", titleKey: "options.section.about" },
        ],
        OPTIONS_ROWS: [
            { id: "nfc", section: "tools", titleKey: "options.nfc", keywordsKey: "options.keywords.nfc", icon: "nfc", kind: "route", url: "/options/nfc", status: () => (globalThis as any).__nfcStatus },
            { id: "stub-panel", section: "tools", titleKey: "section.sleep", keywordsKey: "options.keywords.keep-awake", icon: "sun", kind: "panel", component: StubPanel, status: async () => "Ouvert" },
            { id: "qr", section: "tools", titleKey: "options.qr", keywordsKey: "options.keywords.qr", icon: "qr", kind: "route", url: "/options/qr", status: () => { throw new Error("unreadable"); } },
            { id: "stub-action", section: "about", titleKey: "button.reset_browser", keywordsKey: "options.keywords.clear-cache", icon: "trash", kind: "action", component: StubAction },
            { id: "gone", section: "about", titleKey: "options.biometry", keywordsKey: "options.keywords.biometry", icon: "fingerprint", kind: "route", url: "/options/x", available: () => false },
            { id: "database", section: "about", titleKey: "options.database", keywordsKey: "options.keywords.database", icon: "database", kind: "route", url: "/options/database", debugOnly: true },
        ],
    };
});

import { EventBus, mount } from "@odoo/owl";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { OptionsComponent } from "../components/options/options_component";
import { Events } from "../constants/events";
import { OPTIONS_ICONS } from "../components/options/optionsIcons";

let host: HTMLElement;
let app: { destroy(): void } | null;
let bus: EventBus;
let navigated: string[];

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

async function mountPage() {
    const env = { eventBus: bus, appService: {} };
    const c: any = await mount(OptionsComponent as any, host, { env } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await flush();
    await flush();
    return c;
}

const rowIds = (root: ParentNode) =>
    [...root.querySelectorAll<HTMLElement>(".options-list > li")].map((li) => li.id);
/** The path drawn by the first stroke icon under `el`. */
const iconOf = (el: Element | null) => el?.querySelector("svg.options-icon path")?.getAttribute("d") ?? null;
const shownRowIds = (root: ParentNode) =>
    [...root.querySelectorAll<HTMLElement>(".options-list > li")].filter((li) => !li.hidden).map((li) => li.id);

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    (SecureStoragePlugin as any)._store.clear();
    bus = new EventBus();
    navigated = [];
    bus.addEventListener(Events.ROUTER_NAVIGATION, (ev: any) => navigated.push(ev.detail.url));
    // jsdom lays nothing out and has no scrollIntoView
    Element.prototype.scrollIntoView = vi.fn();
    host = document.createElement("div");
    document.body.appendChild(host);
    app = null;
    (globalThis as any).__stubActionClicks = 0;
    (globalThis as any).__nfcStatus = "Prêt";
});

afterEach(() => {
    window.location.hash = "";
    app?.destroy();
    host.remove();
    vi.unstubAllGlobals();
});

describe("Options page sections", () => {
    it("renders each section with its heading, in registry order", async () => {
        await mountPage();
        const sections = [...host.querySelectorAll<HTMLElement>("section.options-section")];
        expect(sections.map((s) => s.id)).toEqual(["options-section-tools", "options-section-about"]);
        expect(sections.map((s) => s.querySelector("h2")!.textContent)).toEqual(["Outils", "À propos & maintenance"]);
        for (const s of sections) {
            expect(s.getAttribute("aria-labelledby")).toBe(s.querySelector("h2")!.id);
        }
    });

    it("renders the rows of each section in order, under their registry ids", async () => {
        await mountPage();
        const [tools, about] = host.querySelectorAll("section.options-section");
        expect(rowIds(tools)).toEqual(["nfc", "stub-panel", "qr"]);
        expect(rowIds(about)).toEqual(["stub-action", "gone", "database", "dev-unlock"]);
    });

    it("titles a route row with its icon and translation, and navigates on touch", async () => {
        await mountPage();
        const link = host.querySelector<HTMLElement>("#nfc a")!;
        expect(link.getAttribute("aria-label")).toBe("Cartes NFC");
        expect(link.textContent!.trim()).toBe("Cartes NFC");
        expect(link.firstElementChild!.matches("svg.options-icon[aria-hidden='true']")).toBe(true);
        expect(iconOf(link)).toBe(OPTIONS_ICONS.nfc);
        link.click();
        expect(navigated).toEqual(["/options/nfc"]);
    });

    it("gives an action or panel row its registry icon, first in its own header", async () => {
        await mountPage();
        const panelHeader = host.querySelector<HTMLElement>("#stub-panel .options-sync__header")!;
        expect(panelHeader.firstElementChild!.matches("svg.options-icon")).toBe(true);
        expect(iconOf(panelHeader)).toBe(OPTIONS_ICONS.sun);
        expect(iconOf(host.querySelector("#stub-action a"))).toBe(OPTIONS_ICONS.trash);
    });

    it("draws a different icon on each row, the developer unlock row included", async () => {
        await mountPage();
        const icons = ["nfc", "stub-panel", "qr", "stub-action", "dev-unlock"].map((id) => iconOf(host.querySelector(`#${id}`)));
        expect(icons.every(Boolean)).toBe(true);
        expect(new Set(icons).size).toBe(icons.length);
        expect(iconOf(host.querySelector("#dev-unlock"))).toBe(OPTIONS_ICONS.unlock);
    });

    it("gives every row its aside, beside the header rather than inside it", async () => {
        await mountPage();
        for (const id of ["nfc", "stub-panel", "stub-action"]) {
            const aside = host.querySelector<HTMLElement>(`#${id} > .options-row-aside`);
            expect(aside, id).not.toBeNull();
            expect(aside!.dataset.optionsAside).toBe(id);
        }
    });

    it("hides the developer row until developer mode is unlocked", async () => {
        await mountPage();
        expect(host.querySelector<HTMLElement>("#database")!.hidden).toBe(true);
        bus.trigger(Events.DEV_MODE_UNLOCKED, {});
        await flush();
        expect(host.querySelector<HTMLElement>("#database")!.hidden).toBe(false);
    });

    it("hides a row whose availability says no", async () => {
        await mountPage();
        expect(host.querySelector<HTMLElement>("#gone")!.hidden).toBe(true);
        expect(shownRowIds(host)).toEqual(["nfc", "stub-panel", "qr", "stub-action", "dev-unlock"]);
    });

    it("keeps a panel unfolded while rows around it show and hide", async () => {
        await mountPage();
        host.querySelector<HTMLElement>("#stub-panel .options-sync__header")!.click();
        await flush();
        expect(host.querySelector(".stub-panel__body")).not.toBeNull();
        bus.trigger(Events.DEV_MODE_UNLOCKED, {});
        await flush();
        expect(host.querySelector(".stub-panel__body")).not.toBeNull();
    });
});

async function type(query: string) {
    const input = host.querySelector<HTMLInputElement>("#options-search")!;
    input.value = query;
    input.dispatchEvent(new Event("input"));
    await flush();
}

const shownSectionIds = () =>
    [...host.querySelectorAll<HTMLElement>("section.options-section")].filter((s) => !s.hidden).map((s) => s.id);

describe("Options page search", () => {
    it("labels its search field", async () => {
        await mountPage();
        const input = host.querySelector<HTMLInputElement>("#options-search")!;
        expect(input.type).toBe("search");
        expect(input.getAttribute("aria-label")).toBe("Rechercher dans les options");
        expect(input.placeholder).toBe("Rechercher (NFC, langue, cache…)");
    });

    it("offers a clear button while the field holds text, which empties it and gives the focus back", async () => {
        await mountPage();
        const clear = () => host.querySelector<HTMLButtonElement>(".options-search__clear");
        expect(clear()).toBeNull();
        await type("qr");
        expect(clear()!.getAttribute("aria-label")).toBe("Effacer la recherche");
        expect(clear()!.type).toBe("button");
        clear()!.click();
        await flush();
        const input = host.querySelector<HTMLInputElement>("#options-search")!;
        expect(input.value).toBe("");
        expect(document.activeElement).toBe(input);
        expect(clear()).toBeNull();
        expect(shownRowIds(host)).toEqual(["nfc", "stub-panel", "qr", "stub-action", "dev-unlock"]);
    });

    it("filters the rows as one types, without case or accents", async () => {
        await mountPage();
        await type("CARTES");
        expect(shownRowIds(host)).toEqual(["nfc"]);
        await type("reinitialiser");
        expect(shownRowIds(host)).toEqual(["stub-action"]);
    });

    it("hides the sections left without a matching row", async () => {
        await mountPage();
        await type("qr");
        expect(shownSectionIds()).toEqual(["options-section-tools"]);
        await type("");
        expect(shownSectionIds()).toEqual(["options-section-tools", "options-section-about"]);
    });

    it("says so when no row matches", async () => {
        await mountPage();
        const status = host.querySelector<HTMLElement>(".options-search__empty")!;
        expect(status.getAttribute("role")).toBe("status");
        expect(status.hidden).toBe(false);
        expect(status.textContent).toBe("");
        await type("zzuia");
        expect(host.querySelector(".options-search__empty")).toBe(status);
        expect(status.textContent).toBe("Aucune option ne correspond à « zzuia ».");
        expect(shownSectionIds()).toEqual([]);
        await type("");
        expect(status.textContent).toBe("");
    });

    it("never finds the developer row outside developer mode", async () => {
        await mountPage();
        await type("sqlite");
        expect(shownRowIds(host)).toEqual([]);
    });

    it("keeps an unfolded panel unfolded through a search that hides it", async () => {
        await mountPage();
        host.querySelector<HTMLElement>("#stub-panel .options-sync__header")!.click();
        await flush();
        await type("qr");
        expect(host.querySelector<HTMLElement>("#stub-panel")!.hidden).toBe(true);
        await type("");
        expect(host.querySelector<HTMLElement>("#stub-panel")!.hidden).toBe(false);
        expect(host.querySelector(".stub-panel__body")).not.toBeNull();
    });

    it("hides the developer unlock row during a search", async () => {
        await mountPage();
        await type("qr");
        expect(host.querySelector<HTMLElement>("#dev-unlock")!.hidden).toBe(true);
        await type(" ");
        expect(host.querySelector<HTMLElement>("#dev-unlock")!.hidden).toBe(false);
    });
});

const statusOf = (id: string) => host.querySelector<HTMLElement>(`#${id} > .options-row-aside .options-row-aside__status`)?.textContent ?? null;

describe("Options page states", () => {
    it("shows each row's state once read, beside its title", async () => {
        await mountPage();
        expect(statusOf("nfc")).toBe("Prêt");
        expect(statusOf("stub-panel")).toBe("Ouvert");
    });

    it("shows no state for a row without one, nor for a reader that fails", async () => {
        await mountPage();
        expect(statusOf("stub-action")).toBeNull();
        expect(statusOf("qr")).toBeNull();
    });

    it("reads the states again when a setting announces a change", async () => {
        await mountPage();
        (globalThis as any).__nfcStatus = "Occupé";
        bus.trigger(Events.OPTIONS_STATUS_CHANGED, {});
        await flush();
        await flush();
        expect(statusOf("nfc")).toBe("Occupé");
    });

    it("reads the states again on the return to the foreground, and each minute", async () => {
        const every = vi.spyOn(globalThis, "setInterval");
        await mountPage();
        (globalThis as any).__nfcStatus = "Occupé";
        document.dispatchEvent(new Event("visibilitychange"));
        await flush();
        await flush();
        expect(statusOf("nfc")).toBe("Occupé");
        // jsdom times its animation frames by setInterval too: the page's is the one of a minute
        const [tick] = every.mock.calls.find(([, ms]) => ms === 60_000)!;
        (globalThis as any).__nfcStatus = "Libre";
        (tick as () => void)();
        await flush();
        await flush();
        expect(statusOf("nfc")).toBe("Libre");
        const stop = vi.spyOn(globalThis, "clearInterval");
        app!.destroy();
        app = null;
        expect(stop).toHaveBeenCalled();
        every.mockRestore();
        stop.mockRestore();
    });
});

describe("Options page reveal", () => {
    it("navigates for a route row", async () => {
        const page = await mountPage();
        page.revealRow("qr");
        expect(navigated).toEqual(["/options/qr"]);
    });

    it("touches the primary control of an action row, once", async () => {
        const page = await mountPage();
        page.revealRow("stub-action");
        expect((globalThis as any).__stubActionClicks).toBe(1);
    });

    it("unfolds a panel row, and unfolds it only once", async () => {
        const page = await mountPage();
        page.revealRow("stub-panel");
        await flush();
        expect(host.querySelector(".stub-panel__body")).not.toBeNull();
        page.revealRow("stub-panel");
        await flush();
        expect(host.querySelector(".stub-panel__body")).not.toBeNull();
    });

    it("scrolls a deep-linked action row into view once, and leaves a panel to its own reveal", async () => {
        const scrolled: string[] = [];
        Element.prototype.scrollIntoView = vi.fn(function (this: Element) { scrolled.push(this.id); });
        window.location.hash = "#stub-action";
        await mountPage();
        await flush();
        expect(scrolled).toEqual(["stub-action"]);
        app!.destroy();
        app = null;
        scrolled.length = 0;
        window.location.hash = "#stub-panel";
        await mountPage();
        await flush();
        expect(scrolled).toEqual(["stub-panel"]);
        expect(host.querySelector(".stub-panel__body")).not.toBeNull();
    });

    it("stays at the top for a deep link that names no row", async () => {
        window.location.hash = "#options-search";
        await mountPage();
        await flush();
        expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    });

    it("ignores an id the registry does not know", async () => {
        const page = await mountPage();
        expect(() => page.revealRow("nowhere")).not.toThrow();
        expect(navigated).toEqual([]);
    });
});
