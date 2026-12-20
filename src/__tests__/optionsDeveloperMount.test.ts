// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the page on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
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

import { EventBus, mount } from "@odoo/owl";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { OptionsDeveloperComponent, developerTools } from "../components/options/developer/options_developer_component";
import { Events } from "../constants/events";
import { StorageConstants } from "../constants/storage";
import { OPTIONS_ICONS } from "../components/options/optionsIcons";
import { resetDevModeSession } from "../services/options/devMode";
import { translations as fr } from "../i18n/fr";

let host: HTMLElement;
let app: { destroy(): void } | null;
let bus: EventBus;
let navigated: string[];

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

async function mountPage() {
    const c: any = await mount(OptionsDeveloperComponent as any, host, { env: { eventBus: bus } } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await flush();
    await flush();
    return c;
}

const tools = () => [...host.querySelectorAll<HTMLElement>("[data-developer-tool]")];
const tool = (id: string) => host.querySelector<HTMLElement>(`[data-developer-tool="${id}"]`)!;

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    (SecureStoragePlugin as any)._store.clear();
    (SecureStoragePlugin as any)._store.set(StorageConstants.DEV_MODE_UNLOCKED_KEY, "true");
    resetDevModeSession();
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
