// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the page on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

const sortableCreate = vi.hoisted(() => vi.fn((el: HTMLElement, opts: any) => ({ el, opts, destroy: vi.fn() })));
vi.mock("sortablejs", () => ({ Sortable: { create: sortableCreate } }));

// A small registry stands in for the real one, so the page is tested without
// mounting the 16 real row components and their plugins.
vi.mock("../components/options/optionsRegistry", async () => {
    const { Component, useState, xml } = await import("@odoo/owl");
    const { useFeatureSection } = await import("../utils/featureSection");
    const { devModeStatus } = await import("../services/options/optionsStatus");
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
            <div class="options-fold__header" role="button" t-on-click="toggle"><t t-slot="icon"/><span class="options-fold__title">Panel</span><span t-if="props.status" class="options-fold__status" t-esc="props.status"/></div>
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
            { id: "developer", section: "about", titleKey: "options.developer", keywordsKey: "options.keywords.developer", icon: "wrench", kind: "route", url: "/options/developer", debugOnly: true, status: devModeStatus },
            { id: "database", section: "about", titleKey: "options.database", keywordsKey: "options.keywords.database", icon: "database", kind: "route", url: "/options/database", debugOnly: true },
        ],
    };
});

import { EventBus, mount } from "@odoo/owl";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { OptionsComponent } from "../components/options/options_component";
import { Events } from "../constants/events";
import { OPTIONS_ICONS } from "../components/options/optionsIcons";
import { StorageConstants } from "../constants/storage";
import { lockDevMode, resetDevModeSession } from "../services/options/devMode";

let host: HTMLElement;
let app: { destroy(): void } | null;
let bus: EventBus;
let navigated: string[];
let store: Map<string, string>;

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
    store = new Map([["app_lang", "fr"]]);
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
    });
    (SecureStoragePlugin as any)._store.clear();
    resetDevModeSession();
    bus = new EventBus();
    navigated = [];
    bus.addEventListener(Events.ROUTER_NAVIGATION, (ev: any) => navigated.push(ev.detail.url));
    // jsdom lays nothing out and has no scrollIntoView
    Element.prototype.scrollIntoView = vi.fn();
    host = document.createElement("div");
    document.body.appendChild(host);
    app = null;
    (globalThis as any).__stubActionClicks = 0;
    sortableCreate.mockClear();
    (globalThis as any).__nfcStatus = "Prêt";
});

afterEach(() => {
    window.location.hash = "";
    app?.destroy();
    host.remove();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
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
        expect(rowIds(about)).toEqual(["stub-action", "gone", "developer", "database", "dev-unlock"]);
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
        const panelHeader = host.querySelector<HTMLElement>("#stub-panel .options-fold__header")!;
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

    it("shows « Activer mode dev » while developer mode is off, and no developer row", async () => {
        await mountPage();
        const unlock = host.querySelector<HTMLElement>("#dev-unlock")!;
        expect(unlock.hidden).toBe(false);
        expect(unlock.querySelector("button")!.textContent!.trim()).toBe("Activer mode dev");
        expect(host.querySelector<HTMLElement>("#developer")!.hidden).toBe(true);
    });

    it("shows « Mode développeur », state « Actif », in place of the unlock row once the key is stored", async () => {
        (SecureStoragePlugin as any)._store.set(StorageConstants.DEV_MODE_UNLOCKED_KEY, "true");
        await mountPage();
        const developer = host.querySelector<HTMLElement>("#developer")!;
        expect(developer.hidden).toBe(false);
        expect(developer.querySelector("a")!.getAttribute("aria-label")).toBe("Mode développeur");
        expect(statusOf("developer")).toBe("Actif");
        expect(host.querySelector("#dev-unlock")).toBeNull();
        expect(shownRowIds(host).slice(-2)).toEqual(["developer", "database"]);
        developer.querySelector<HTMLElement>("a")!.click();
        expect(navigated).toEqual(["/options/developer"]);
    });

    it("draws the unlock row as a plain button, no fold header, chevron nor ›", async () => {
        await mountPage();
        const unlock = host.querySelector<HTMLElement>("#dev-unlock")!;
        expect(unlock.firstElementChild!.matches("button.options-dev-unlock__button")).toBe(true);
        expect(unlock.querySelector(".options-fold__header, .options-fold__chevron, .options-list__next")).toBeNull();
    });

    it("draws the developer row as a route row: › at the end of its link, its state in its aside", async () => {
        (SecureStoragePlugin as any)._store.set(StorageConstants.DEV_MODE_UNLOCKED_KEY, "true");
        await mountPage();
        const link = host.querySelector<HTMLElement>("#developer > a")!;
        expect(link.lastElementChild!.matches("span.options-list__next")).toBe(true);
        expect(link.getAttribute("aria-label")).toBe("Mode développeur");
        expect(host.querySelector("#developer .options-fold__header")).toBeNull();
        expect(statusOf("developer")).toBe("Actif");
    });

    it("swaps the unlock row for the developer row on unlock, and gives the latter the focus", async () => {
        await mountPage();
        bus.trigger(Events.DEV_MODE_UNLOCKED, {});
        await flush();
        expect(host.querySelector("#dev-unlock")).toBeNull();
        expect(host.querySelector<HTMLElement>("#developer")!.hidden).toBe(false);
        expect(document.activeElement).toBe(host.querySelector("#developer > a"));
    });

    it("hides the developer row and its tools at once when developer mode is turned off", async () => {
        (SecureStoragePlugin as any)._store.set(StorageConstants.DEV_MODE_UNLOCKED_KEY, "true");
        await mountPage();
        bus.trigger(Events.DEV_MODE_LOCKED, {});
        await flush();
        expect(host.querySelector<HTMLElement>("#developer")!.hidden).toBe(true);
        expect(host.querySelector<HTMLElement>("#database")!.hidden).toBe(true);
        expect(host.querySelector<HTMLElement>("#dev-unlock")!.hidden).toBe(false);
    });

    it("drops the developer rows from the favourites, the recents and the search once turned off", async () => {
        (SecureStoragePlugin as any)._store.set(StorageConstants.DEV_MODE_UNLOCKED_KEY, "true");
        store.set("options.favorites", JSON.stringify({ pinned: ["developer", "qr"], mode: "pinned", manual: [] }));
        store.set("options.recents", JSON.stringify(["database", "nfc"]));
        await mountPage();
        const shortcutIds = (id: string) =>
            [...host.querySelectorAll<HTMLElement>(`#${id} [data-options-row]`)].map((e) => e.dataset.optionsRow);
        expect(shortcutIds("options-favorites")).toEqual(["developer", "qr"]);
        expect(shortcutIds("options-recents")).toEqual(["database", "nfc"]);
        await type("base");
        expect(shownRowIds(host)).toEqual(["database"]);
        await type("développeur");
        expect(shownRowIds(host)).toEqual(["developer"]);
        await type("");
        bus.trigger(Events.DEV_MODE_LOCKED, {});
        await flush();
        expect(shortcutIds("options-favorites")).toEqual(["qr"]);
        expect(shortcutIds("options-recents")).toEqual(["nfc"]);
        // Kept, as a hidden favourite is: unlocking again brings them back.
        expect(JSON.parse(store.get("options.favorites")!).pinned).toEqual(["developer", "qr"]);
        await type("base");
        expect(shownRowIds(host)).toEqual([]);
        await type("développeur");
        expect(shownRowIds(host)).toEqual([]);
    });

    it("opens straight on the unlock row, focused, on the return from turning the mode off", async () => {
        (SecureStoragePlugin as any)._store.set(StorageConstants.DEV_MODE_UNLOCKED_KEY, "true");
        await lockDevMode({ trigger: () => {} } as any);
        window.location.hash = "#dev-unlock";
        const read = vi.spyOn(SecureStoragePlugin, "get");
        await mountPage();
        expect(read).not.toHaveBeenCalled();
        expect(host.querySelector<HTMLElement>("#developer")!.hidden).toBe(true);
        expect(document.activeElement).toBe(host.querySelector("#dev-unlock button"));
        read.mockRestore();
    });

    it("never shows the unlock row in a development build, where developer mode is always on", async () => {
        vi.stubEnv("VITE_DEBUG_DEV", "true");
        await mountPage();
        expect(host.querySelector("#dev-unlock")).toBeNull();
        expect(host.querySelector<HTMLElement>("#developer")!.hidden).toBe(false);
        expect(host.querySelector<HTMLElement>("#database")!.hidden).toBe(false);
    });

    it("hides a row whose availability says no", async () => {
        await mountPage();
        expect(host.querySelector<HTMLElement>("#gone")!.hidden).toBe(true);
        expect(shownRowIds(host)).toEqual(["nfc", "stub-panel", "qr", "stub-action", "dev-unlock"]);
    });

    it("keeps a panel unfolded while rows around it show and hide", async () => {
        await mountPage();
        host.querySelector<HTMLElement>("#stub-panel .options-fold__header")!.click();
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
        host.querySelector<HTMLElement>("#stub-panel .options-fold__header")!.click();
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
        // A panel shows its state in its own header; its aside holds the star alone.
        expect(host.querySelector("#stub-panel .options-fold__status")!.textContent).toBe("Ouvert");
        expect(host.querySelector("#stub-panel > .options-row-aside .options-row-aside__status")).toBeNull();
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

    it("takes a link to the unlock row or to the developer row to the one the mode shows", async () => {
        const scrolled: string[] = [];
        Element.prototype.scrollIntoView = vi.fn(function (this: Element) { scrolled.push(this.id); });
        for (const [on, hash, row] of [
            [false, "#developer", "dev-unlock"],
            [true, "#dev-unlock", "developer"],
            [true, "#developer", "developer"],
        ] as const) {
            resetDevModeSession();
            (SecureStoragePlugin as any)._store.clear();
            if (on) (SecureStoragePlugin as any)._store.set(StorageConstants.DEV_MODE_UNLOCKED_KEY, "true");
            window.location.hash = hash;
            scrolled.length = 0;
            await mountPage();
            await flush();
            expect(scrolled, hash).toEqual([row]);
            app!.destroy();
            app = null;
        }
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

const star = (id: string) => host.querySelector<HTMLButtonElement>(`#${id} > .options-row-aside .options-row-aside__star`)!;
const favoriteIds = () =>
    [...host.querySelectorAll<HTMLElement>("#options-favorites [data-options-row]")].map((e) => e.dataset.optionsRow);

describe("Options page favourites", () => {
    it("gives each row a star, labelled with what it does, not pressed", async () => {
        await mountPage();
        expect(star("nfc").getAttribute("aria-pressed")).toBe("false");
        expect(star("nfc").getAttribute("aria-label")).toBe("Épingler : Cartes NFC");
        expect(star("stub-panel").getAttribute("aria-label")).toBe("Épingler : Mise en veille");
        expect(iconOf(star("nfc"))).toBe(OPTIONS_ICONS.star);
    });

    it("says how to pin a row while there is no favourite", async () => {
        await mountPage();
        const hint = host.querySelector<HTMLElement>("#options-favorites .options-shortcuts__hint")!;
        expect(hint.textContent).toBe("Touchez l'étoile d'une ligne pour l'épingler ici.");
        expect(host.querySelector("#options-favorites-title")!.textContent).toBe("Favoris");
        expect(favoriteIds()).toEqual([]);
        star("qr").click();
        await flush();
        expect(host.querySelector("#options-favorites .options-shortcuts__hint")).toBeNull();
    });

    it("pins a row with its star, above the sections, and stores it", async () => {
        await mountPage();
        star("qr").click();
        await flush();
        star("nfc").click();
        await flush();
        expect(star("qr").getAttribute("aria-pressed")).toBe("true");
        expect(star("qr").getAttribute("aria-label")).toBe("Retirer des favoris : QR code");
        expect(favoriteIds()).toEqual(["qr", "nfc"]);
        const favorites = host.querySelector("#options-favorites")!;
        expect(favorites.compareDocumentPosition(host.querySelector("section.options-section")!))
            .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        expect(JSON.parse(store.get("options.favorites")!).pinned).toEqual(["qr", "nfc"]);
    });

    it("unpins a row with its star again", async () => {
        store.set("options.favorites", JSON.stringify({ pinned: ["qr"], mode: "pinned", manual: [] }));
        await mountPage();
        expect(favoriteIds()).toEqual(["qr"]);
        star("qr").click();
        await flush();
        expect(star("qr").getAttribute("aria-pressed")).toBe("false");
        expect(star("qr").getAttribute("aria-label")).toBe("Épingler : QR code");
        expect(favoriteIds()).toEqual([]);
        expect(host.querySelector("#options-favorites .options-shortcuts__hint")).not.toBeNull();
        expect(JSON.parse(store.get("options.favorites")!).pinned).toEqual([]);
    });

    it("shows a favourite as a chip of the two-column grid: its row's icon and title, no state, no star", async () => {
        store.set("options.favorites", JSON.stringify({ pinned: ["nfc", "qr"], mode: "pinned", manual: [] }));
        await mountPage();
        const grid = host.querySelector<HTMLElement>("#options-favorites ul.options-shortcuts__list")!;
        expect(grid.children).toHaveLength(2);
        const shortcut = host.querySelector<HTMLElement>('#options-favorites [data-options-row="nfc"]')!;
        expect(shortcut.classList.contains("options-shortcut--favorite")).toBe(true);
        const button = shortcut.querySelector("button")!;
        expect(button.getAttribute("aria-label")).toBe("Cartes NFC");
        expect(button.textContent!.trim()).toBe("Cartes NFC");
        expect(iconOf(button)).toBe(OPTIONS_ICONS.nfc);
        expect(shortcut.querySelector(".options-row-aside__star")).toBeNull();
    });

    it("makes a route shortcut navigate, an action shortcut touch its row, a panel shortcut unfold it", async () => {
        store.set("options.favorites", JSON.stringify({ pinned: ["nfc", "stub-action", "stub-panel"], mode: "pinned", manual: [] }));
        await mountPage();
        const tap = (id: string) => host.querySelector<HTMLElement>(`#options-favorites [data-options-row="${id}"] button`)!.click();
        tap("nfc");
        expect(navigated).toEqual(["/options/nfc"]);
        tap("stub-action");
        expect((globalThis as any).__stubActionClicks).toBe(1);
        tap("stub-panel");
        await flush();
        expect(host.querySelector(".stub-panel__body")).not.toBeNull();
        expect(host.querySelectorAll("#stub-panel")).toHaveLength(1);
    });

    it("keeps a hidden favourite stored without showing it", async () => {
        store.set("options.favorites", JSON.stringify({ pinned: ["database", "qr"], mode: "pinned", manual: [] }));
        await mountPage();
        expect(favoriteIds()).toEqual(["qr"]);
        bus.trigger(Events.DEV_MODE_UNLOCKED, {});
        await flush();
        expect(favoriteIds()).toEqual(["database", "qr"]);
    });

    it("hides the favourites during a search", async () => {
        store.set("options.favorites", JSON.stringify({ pinned: ["qr"], mode: "pinned", manual: [] }));
        await mountPage();
        await type("cartes");
        expect(host.querySelector("#options-favorites")).toBeNull();
        await type("");
        expect(favoriteIds()).toEqual(["qr"]);
    });
});

const sortButton = () => host.querySelector<HTMLButtonElement>("#options-favorites-sort");
const sortText = () => sortButton()!.textContent!.trim();
const arrangeButton = () => host.querySelector<HTMLButtonElement>("#options-favorites-arrange");
const handles = () => [...host.querySelectorAll<HTMLElement>("#options-favorites .options-arrange__handle")];
const arrangeIds = () =>
    [...host.querySelectorAll<HTMLElement>("#options-favorites [data-options-arrange]")].map((e) => e.dataset.optionsArrange);
const pin = (pinned: string[], mode = "pinned", manual: string[] = []) =>
    store.set("options.favorites", JSON.stringify({ pinned, mode, manual }));

/** Mounts the page with favourites sorted by hand in `order`, and touches « Ranger ». */
async function mountArranging(order: string[]) {
    pin(order, "manual", order);
    const page = await mountPage();
    arrangeButton()!.click();
    await flush();
    return page;
}

describe("Options page favourites order", () => {
    it("offers the sort button with or without favourites, its mode in its text", async () => {
        await mountPage();
        expect(sortText()).toBe("Tri : Épinglage");
        expect(iconOf(sortButton())).toBe(OPTIONS_ICONS.sort);
        expect(sortButton()!.hasAttribute("aria-label")).toBe(false);
        // Its name is its text; what a press does is its description.
        const hint = host.querySelector<HTMLElement>(`#${sortButton()!.getAttribute("aria-describedby")}`)!;
        expect(hint.textContent).toBe("Changer l'ordre des favoris");
        expect(hint.hidden).toBe(true);
    });

    it("cycles the sort mode, says it, and stores it", async () => {
        pin(["qr", "stub-panel", "nfc"]);
        await mountPage();
        expect(favoriteIds()).toEqual(["qr", "stub-panel", "nfc"]);
        sortButton()!.click();
        await flush();
        expect(sortText()).toBe("Tri : Alphabétique");
        expect(favoriteIds()).toEqual(["nfc", "stub-panel", "qr"]);
        expect(JSON.parse(store.get("options.favorites")!).mode).toBe("alpha");
        sortButton()!.click();
        await flush();
        expect(sortText()).toBe("Tri : Réordonnable");
        expect(JSON.parse(store.get("options.favorites")!).manual).toEqual(["nfc", "stub-panel", "qr"]);
        sortButton()!.click();
        await flush();
        expect(sortText()).toBe("Tri : Épinglage");
        expect(favoriteIds()).toEqual(["qr", "stub-panel", "nfc"]);
    });

    it("offers « Ranger » in the order by hand only, from two favourites on", async () => {
        pin(["qr", "nfc"], "alpha");
        await mountPage();
        expect(arrangeButton()).toBeNull();
        sortButton()!.click();
        await flush();
        expect(arrangeButton()!.textContent).toBe("Ranger");
        // Still the chips until « Ranger » is touched
        expect(favoriteIds()).toEqual(["nfc", "qr"]);
        expect(handles()).toHaveLength(0);
        expect(sortableCreate).not.toHaveBeenCalled();
        star("qr").click();
        await flush();
        expect(arrangeButton()).toBeNull();
    });

    it("arranges the favourites in a list with handles, then « Terminé » shows the chips again", async () => {
        await mountArranging(["qr", "nfc"]);
        expect(arrangeButton()!.textContent).toBe("Terminé");
        expect(favoriteIds()).toEqual([]);
        expect(arrangeIds()).toEqual(["qr", "nfc"]);
        expect(handles()).toHaveLength(2);
        expect(handles().every((h) => h.getAttribute("aria-hidden") === "true")).toBe(true);
        expect(iconOf(handles()[0])).toBe(OPTIONS_ICONS.grip);
        expect(host.querySelector("#options-arrange-hint")!.textContent).toBe("Glissez une poignée ou touchez une flèche pour changer l'ordre.");
        expect(sortableCreate).toHaveBeenCalledTimes(1);
        expect(sortableCreate.mock.calls[0][1].handle).toBe(".options-arrange__handle");
        const { destroy } = sortableCreate.mock.results[0].value;
        arrangeButton()!.click();
        await flush();
        expect(arrangeButton()!.textContent).toBe("Ranger");
        expect(arrangeIds()).toEqual([]);
        expect(favoriteIds()).toEqual(["qr", "nfc"]);
        expect(destroy).toHaveBeenCalled();
    });

    it("leaves the list to arrange when the sort mode changes", async () => {
        await mountArranging(["qr", "nfc"]);
        sortButton()!.click();
        await flush();
        expect(arrangeIds()).toEqual([]);
        expect(arrangeButton()).toBeNull();
        expect(favoriteIds()).toEqual(["qr", "nfc"]);
    });

    it("reorders and stores the favourites when a drag ends", async () => {
        await mountArranging(["qr", "nfc", "stub-panel"]);
        const { el, opts } = sortableCreate.mock.results.at(-1)!.value;
        // SortableJS has moved the node; the page puts it back and lets Owl redraw.
        const item = el.children[0];
        el.appendChild(item);
        opts.onEnd({ from: el, item, oldIndex: 0, newIndex: 2 });
        await flush();
        expect(arrangeIds()).toEqual(["nfc", "stub-panel", "qr"]);
        expect(JSON.parse(store.get("options.favorites")!).manual).toEqual(["nfc", "stub-panel", "qr"]);
    });

    it("moves a favourite one step with its move buttons, shown on each row, the focus following", async () => {
        const moves = (side: string) => [...host.querySelectorAll<HTMLButtonElement>(`#options-favorites .options-arrange__move--${side}`)];
        await mountArranging(["qr", "nfc", "stub-panel"]);
        expect(moves("earlier").map((b) => b.getAttribute("aria-label"))).toEqual([
            "Avancer « QR code »",
            "Avancer « Cartes NFC »",
            "Avancer « Mise en veille »",
        ]);
        expect(moves("later")[0].getAttribute("aria-label")).toBe("Reculer « QR code »");
        expect([...moves("earlier"), ...moves("later")].some((b) => b.classList.contains("sr-only"))).toBe(false);
        // Only the moves out of the list are marked: the first earlier, the last later.
        const disabled = (b: HTMLButtonElement) => b.getAttribute("aria-disabled") === "true";
        expect(moves("earlier").map(disabled)).toEqual([true, false, false]);
        expect(moves("later").map(disabled)).toEqual([false, false, true]);
        moves("later")[0].click();
        await flush();
        expect(arrangeIds()).toEqual(["nfc", "qr", "stub-panel"]);
        expect(JSON.parse(store.get("options.favorites")!).manual).toEqual(["nfc", "qr", "stub-panel"]);
        expect(document.activeElement).toBe(host.querySelector('[data-options-arrange="qr"] .options-arrange__move--later'));
        moves("earlier")[0].click();
        await flush();
        expect(arrangeIds()).toEqual(["nfc", "qr", "stub-panel"]);
        moves("earlier")[2].click();
        await flush();
        expect(arrangeIds()).toEqual(["nfc", "stub-panel", "qr"]);
    });
});

const recents = () => JSON.parse(store.get("options.recents") ?? "[]");
const recentIds = () =>
    [...host.querySelectorAll<HTMLElement>("#options-recents [data-options-row]")].map((e) => e.dataset.optionsRow);

describe("Options page recents", () => {
    it("counts a touch on a route, on an action that stops the event, and inside a panel", async () => {
        await mountPage();
        host.querySelector<HTMLElement>("#nfc a")!.click();
        host.querySelector<HTMLElement>("#stub-action [data-options-primary]")!.click();
        expect((globalThis as any).__stubActionClicks).toBe(1);
        host.querySelector<HTMLElement>("#stub-panel .options-fold__header")!.click();
        expect(recents()).toEqual(["stub-panel", "stub-action", "nfc"]);
    });

    it("counts Enter on a row, not other keys", async () => {
        await mountPage();
        const header = host.querySelector<HTMLElement>("#stub-panel .options-fold__header")!;
        header.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
        expect(recents()).toEqual([]);
        header.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        expect(recents()).toEqual(["stub-panel"]);
    });

    it("does not count a key typed in a field of a row, nor Space on a link", async () => {
        await mountPage();
        const field = document.createElement("input");
        host.querySelector("#stub-panel")!.appendChild(field);
        field.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
        field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        host.querySelector<HTMLElement>("#nfc a")!.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
        expect(recents()).toEqual([]);
    });

    it("does not count the star, the sort and arrange buttons, the list to arrange or the search", async () => {
        await mountArranging(["qr", "nfc"]);
        star("stub-panel").click();
        await flush();
        handles()[0]!.click();
        host.querySelector<HTMLElement>("#options-favorites .options-arrange__title")!.click();
        host.querySelector<HTMLElement>("#options-favorites .options-arrange__move")!.click();
        await flush();
        arrangeButton()!.click();
        await flush();
        sortButton()!.click();
        await flush();
        host.querySelector<HTMLElement>("#options-search")!.click();
        await type("qr");
        host.querySelector<HTMLElement>(".options-search__clear")!.click();
        expect(recents()).toEqual([]);
    });

    it("counts a touch on a favourite shortcut", async () => {
        pin(["qr"]);
        await mountPage();
        host.querySelector<HTMLElement>('#options-favorites [data-options-row="qr"] button')!.click();
        expect(recents()).toEqual(["qr"]);
    });

    it("shows a recent as a neutral chip of the two-column grid: its row's icon and title", async () => {
        store.set("options.recents", JSON.stringify(["qr", "stub-action"]));
        await mountPage();
        const shortcut = host.querySelector<HTMLElement>('#options-recents ul.options-shortcuts__list [data-options-row="qr"]')!;
        expect(shortcut.classList.contains("options-shortcut--recent")).toBe(true);
        expect(shortcut.classList.contains("options-shortcut--favorite")).toBe(false);
        expect(shortcut.querySelector("button")!.textContent!.trim()).toBe("QR code");
        expect(iconOf(shortcut)).toBe(OPTIONS_ICONS.qr);
    });

    it("shows the recents read when the page opened, which do not move under the finger", async () => {
        store.set("options.recents", JSON.stringify(["qr", "stub-action"]));
        await mountPage();
        expect(recentIds()).toEqual(["qr", "stub-action"]);
        host.querySelector<HTMLElement>("#nfc a")!.click();
        await flush();
        expect(recentIds()).toEqual(["qr", "stub-action"]);
        expect(recents()).toEqual(["nfc", "qr", "stub-action"]);
    });

    it("leaves the favourites out of the recents, and brings back one unpinned", async () => {
        store.set("options.recents", JSON.stringify(["qr", "nfc"]));
        pin(["qr"]);
        await mountPage();
        expect(recentIds()).toEqual(["nfc"]);
        star("qr").click();
        await flush();
        expect(recentIds()).toEqual(["qr", "nfc"]);
    });

    it("places the recents under the favourites, and hides them during a search", async () => {
        store.set("options.recents", JSON.stringify(["nfc"]));
        pin(["qr"]);
        await mountPage();
        const favorites = host.querySelector("#options-favorites")!;
        expect(favorites.compareDocumentPosition(host.querySelector("#options-recents")!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        await type("qr");
        expect(host.querySelector("#options-recents")).toBeNull();
    });

    it("has no recents row while nothing was used", async () => {
        await mountPage();
        expect(host.querySelector("#options-recents")).toBeNull();
    });
});
