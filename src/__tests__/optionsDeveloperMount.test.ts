// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the page on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<h1 class="heading-stub" t-esc="props.title"/>`;
    }
    return { HeadingComponent };
});

// A small registry stands in for the real one: a route tool, a panel tool,
// the developer row itself and a row outside developer mode.
vi.mock("../components/options/optionsRegistry", async () => {
    const real = await vi.importActual<typeof import("../components/options/optionsRegistry")>(
        "../components/options/optionsRegistry",
    );
    return {
        ...real,
        OPTIONS_ROWS: [
            { id: "qr", section: "tools", titleKey: "options.qr", keywordsKey: "options.keywords.qr", icon: "qr", kind: "route", url: "/options/qr" },
            { id: "streamdeck", section: "tools", titleKey: "options.streamdeck", keywordsKey: "options.keywords.streamdeck", icon: "deck", kind: "panel", component: class {}, debugOnly: true, purposeKey: "options.purpose.database" },
            { id: "developer", section: "about", titleKey: "options.developer", keywordsKey: "options.keywords.developer", icon: "wrench", kind: "route", url: "/options/developer", debugOnly: true },
            { id: "database", section: "about", titleKey: "options.database", keywordsKey: "options.keywords.database", icon: "database", kind: "route", url: "/options/database", debugOnly: true, purposeKey: "options.purpose.database" },
        ],
    };
});

import { Component, EventBus, mount, xml } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { OptionsDeveloperComponent, developerTools } from "../components/options/developer/options_developer_component";
import {
    DeveloperGateComponent,
    developerGated,
    gateDeveloperRoutes,
} from "../components/options/developer/developer_gate_component";
import type { OptionsRow } from "../components/options/optionsRegistry";
import { Events } from "../constants/events";
import { StorageConstants } from "../constants/storage";
import { OPTIONS_ICONS } from "../components/options/optionsIcons";
import { knownDevMode, lockDevMode, resetDevModeSession } from "../services/options/devMode";
import { translations as fr } from "../i18n/fr";

let host: HTMLElement;
let app: { destroy(): void } | null;
let bus: EventBus;
let navigated: string[];

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

async function mountPage(page: any = OptionsDeveloperComponent) {
    const c: any = await mount(page, host, { env: { eventBus: bus } } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await flush();
    await flush();
    return c;
}

const tools = () => [...host.querySelectorAll<HTMLElement>("[data-developer-tool]")];
const tool = (id: string) => host.querySelector<HTMLElement>(`[data-developer-tool="${id}"]`)!;
const turnOff = () => host.querySelector<HTMLButtonElement>("#developer-turn-off");
const alertText = () => host.querySelector<HTMLElement>("[role='alert']")!.textContent!.trim();
const stored = () => (SecureStoragePlugin as any)._store.get(StorageConstants.DEV_MODE_UNLOCKED_KEY);

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    (SecureStoragePlugin as any)._store.clear();
    (SecureStoragePlugin as any)._store.set(StorageConstants.DEV_MODE_UNLOCKED_KEY, "true");
    resetDevModeSession();
    vi.mocked(Dialog.confirm).mockClear().mockResolvedValue({ value: true });
    bus = new EventBus();
    navigated = [];
    bus.addEventListener(Events.ROUTER_NAVIGATION, (ev: any) => navigated.push(ev.detail.url));
    host = document.createElement("div");
    document.body.appendChild(host);
    app = null;
});

afterEach(() => {
    app?.destroy();
    host.remove();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

describe("developer page", () => {
    it("is titled « Mode développeur » and says what developer mode is for", async () => {
        await mountPage();
        expect(host.querySelector(".heading-stub")!.textContent).toBe("Mode développeur");
        expect(host.querySelector(".developer__intro")!.textContent).toBe(fr["developer.intro"]);
        const section = host.querySelector<HTMLElement>("section.developer__tools")!;
        expect(section.getAttribute("aria-labelledby")).toBe(section.querySelector("h2")!.id);
        expect(section.querySelector("h2")!.textContent).toBe("Outils offerts");
    });

    it("lists every debugOnly row but its own, in registry order, with title, purpose and icon", async () => {
        await mountPage();
        expect(tools().map((li) => li.dataset.developerTool)).toEqual(["streamdeck", "database"]);
        const db = tool("database");
        expect(db.querySelector("h3")!.textContent).toBe("Base de données");
        expect(db.querySelector(".developer__tool-purpose")!.textContent).toBe(fr["options.purpose.database"]);
        expect(db.querySelector("svg.options-icon path")!.getAttribute("d")).toBe(OPTIONS_ICONS.database);
    });

    it("names each « Ouvrir » button after its tool", async () => {
        await mountPage();
        const open = tool("database").querySelector<HTMLButtonElement>("button")!;
        expect(open.type).toBe("button");
        expect(open.textContent).toBe("Ouvrir");
        expect(open.getAttribute("aria-label")).toBe("Ouvrir : Base de données");
    });

    it("opens a route tool at its url, a panel tool at its place in Options", async () => {
        await mountPage();
        tool("database").querySelector<HTMLButtonElement>("button")!.click();
        tool("streamdeck").querySelector<HTMLButtonElement>("button")!.click();
        expect(navigated).toEqual(["/options/database", "/options#streamdeck"]);
    });

    it("leads back to Options at its row, like a reading page", () => {
        const c = new (OptionsDeveloperComponent as any)();
        expect(c.breadcrumbs).toEqual([{ label: fr["options.title"], url: "/options#developer" }]);
    });
});

describe("turning developer mode off", () => {
    it("offers its button, described by its hint", async () => {
        await mountPage();
        expect(turnOff()!.type).toBe("button");
        expect(turnOff()!.textContent).toBe("Désactiver le mode développeur");
        const hint = host.querySelector(`#${turnOff()!.getAttribute("aria-describedby")}`)!;
        expect(hint.textContent).toBe(fr["developer.turn_off_hint"]);
        expect(host.querySelector(".developer__build")).toBeNull();
    });

    it("keeps the mode on when the confirmation is cancelled", async () => {
        vi.mocked(Dialog.confirm).mockResolvedValueOnce({ value: false });
        await mountPage();
        turnOff()!.click();
        await flush();
        expect(Dialog.confirm).toHaveBeenCalledWith({
            message: fr["developer.confirm_turn_off"],
            okButtonTitle: "Désactiver",
            cancelButtonTitle: "Annuler",
        });
        expect(stored()).toBe("true");
        expect(navigated).toEqual([]);
    });

    it("once confirmed, removes the key, announces it and returns to the unlock row", async () => {
        const locked = vi.fn();
        bus.addEventListener(Events.DEV_MODE_LOCKED, locked);
        await mountPage();
        turnOff()!.click();
        await flush();
        expect(stored()).toBeUndefined();
        expect(locked).toHaveBeenCalledTimes(1);
        expect(knownDevMode()).toBe(false);
        expect(navigated).toEqual(["/options#dev-unlock"]);
    });

    it("says why in an alert, and stays on, when the key cannot be removed", async () => {
        const remove = vi.spyOn(SecureStoragePlugin, "remove").mockRejectedValueOnce(new Error("keystore busy"));
        await mountPage();
        turnOff()!.click();
        await flush();
        expect(alertText()).toBe("Le mode développeur n'a pas pu être désactivé : keystore busy");
        expect(stored()).toBe("true");
        expect(navigated).toEqual([]);
        expect(tools()).toHaveLength(2);
        remove.mockRestore();
    });

    it("has no button in a development build, and says the mode is always on there", async () => {
        vi.stubEnv("VITE_DEBUG_DEV", "true");
        (SecureStoragePlugin as any)._store.clear();
        await mountPage();
        expect(turnOff()).toBeNull();
        const note = host.querySelector<HTMLElement>(".developer__build")!;
        expect(note.getAttribute("role")).toBe("note");
        expect(note.textContent).toBe(fr["developer.build_always_on"]);
        expect(tools()).toHaveLength(2);
    });

    it("shows how to turn the mode on, and neither tools nor button, while it is off", async () => {
        (SecureStoragePlugin as any)._store.clear();
        await mountPage();
        expect(host.querySelector(".developer__inactive")!.textContent).toBe(fr["developer.inactive"]);
        expect(host.querySelector(".developer__intro")).not.toBeNull();
        expect(tools()).toEqual([]);
        expect(turnOff()).toBeNull();
    });

    it("drops its tools when the mode is turned off elsewhere", async () => {
        await mountPage();
        bus.trigger(Events.DEV_MODE_LOCKED, {});
        await flush();
        expect(tools()).toEqual([]);
        expect(host.querySelector(".developer__inactive")).not.toBeNull();
    });
});

describe("developer tools of the real registry", () => {
    // The suite's build has no CALL_SPIKE: the call probe row is absent, and
    // the database page is the one tool.
    it("lists the database page alone, without the call probe", async () => {
        const real = await vi.importActual<typeof import("../components/options/optionsRegistry")>(
            "../components/options/optionsRegistry",
        );
        const ids = developerTools(real.OPTIONS_ROWS).map((r) => r.id);
        expect(ids).toEqual(["database"]);
        expect(ids).not.toContain("call-probe");
    });
});

/** A tool's page, as the gate shows it. */
class ToolPage extends Component {
    static template = xml`<p class="tool-page">tool</p>`;
}

/** A route row; a gated route's component names the page it shows in `page`. */
type Route = { pathname: string; component: typeof Component & { page?: unknown } };

describe("a developer tool's own route", () => {
    it("is behind developer mode for each route tool, the developer page and other routes untouched", () => {
        const others: Route[] = [
            { pathname: "/options/qr", component: ToolPage },
            { pathname: "/options/developer", component: OptionsDeveloperComponent },
        ];
        const routes = gateDeveloperRoutes<Route>([...others, { pathname: "/options/database", component: ToolPage }]);
        expect(routes.slice(0, 2)).toEqual(others);
        const gate = routes[2].component;
        expect(gate.prototype).toBeInstanceOf(DeveloperGateComponent);
        expect(gate.page).toBe(ToolPage);
    });

    it("is behind developer mode for each page a panel tool declares, and only for a developer row's", () => {
        const panel: OptionsRow = { id: "probe", section: "about", titleKey: "t", keywordsKey: "k", icon: "wrench", kind: "panel", debugOnly: true, pages: ["/tool/page"] };
        const routes: Route[] = [{ pathname: "/tool/page", component: ToolPage }];
        expect(gateDeveloperRoutes(routes, [panel]).map((r) => r.component.page)).toEqual([ToolPage]);
        expect(gateDeveloperRoutes(routes, [{ ...panel, debugOnly: false }])).toEqual(routes);
    });

    it("shows the tool's page while the mode is on", async () => {
        await mountPage(developerGated(ToolPage));
        expect(host.querySelector(".tool-page")).not.toBeNull();
        expect(host.querySelector(".developer__inactive")).toBeNull();
    });

    it("shows the developer page, mode off, in place of the tool once the mode is turned off", async () => {
        await mountPage(developerGated(ToolPage));
        await lockDevMode(bus);
        await flush();
        expect(host.querySelector(".tool-page")).toBeNull();
        expect(host.querySelector(".developer__inactive")!.textContent).toBe(fr["developer.inactive"]);
    });

    it("never shows the tool on a back navigation after turning the mode off", async () => {
        await lockDevMode(bus);
        await mountPage(developerGated(ToolPage));
        expect(host.querySelector(".tool-page")).toBeNull();
        expect(host.querySelector(".heading-stub")!.textContent).toBe("Mode développeur");
        expect(host.querySelector(".developer__inactive")).not.toBeNull();
        expect(turnOff()).toBeNull();
    });

    it("shows the tool in a development build, whatever is stored", async () => {
        vi.stubEnv("VITE_DEBUG_DEV", "true");
        (SecureStoragePlugin as any)._store.clear();
        await mountPage(developerGated(ToolPage));
        expect(host.querySelector(".tool-page")).not.toBeNull();
    });
});
