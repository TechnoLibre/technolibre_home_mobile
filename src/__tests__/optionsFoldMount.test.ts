// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the page on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("sortablejs", () => ({ Sortable: { create: vi.fn(() => ({ destroy: vi.fn() })) } }));

// Two panels built on the common header, with the real fold and reveal
// hooks, and one route row stand in for the registry.
vi.mock("../components/options/optionsRegistry", async () => {
    const { Component, useState, xml } = await import("@odoo/owl");
    const { useFeatureSection } = await import("../utils/featureSection");
    const { useOptionsFold } = await import("../components/options/fold/optionsFold");
    const { OptionsIconComponent } = await import("../components/options/optionsIcons");
    const { OptionsHelpComponent } = await import("../components/options/help/options_help_component");
    const real = await vi.importActual<typeof import("../components/options/optionsRegistry")>(
        "../components/options/optionsRegistry",
    );

    function panel(id: string, title: string) {
        return class extends Component {
            static template = xml`
              <li id="${id}" class="options-list__item options-fold" t-att-class="{ 'options-fold--open': state.expanded }" t-att-hidden="props.hidden">
                <div class="options-fold__header" role="button" tabindex="0"
                     t-att-aria-expanded="state.expanded ? 'true' : 'false'" aria-controls="options-${id}__body"
                     t-on-click="() => this.fold.toggle()" t-on-keydown="(ev) => this.fold.onKey(ev)">
                  <t t-slot="icon"/>
                  <span class="options-fold__title">${title}</span>
                  <span t-if="props.status" class="options-fold__status" t-esc="props.status"/>
                  <span class="options-fold__chevron" aria-hidden="true"><OptionsIconComponent name="'chevron'"/></span>
                </div>
                <t t-slot="aside"/>
                <div t-if="state.expanded" id="options-${id}__body" class="options-fold__body">
                  <OptionsHelpComponent id="'${id}-help'" title="'${title}'" text="'Long help'"/>
                </div>
              </li>`;
            static components = { OptionsIconComponent, OptionsHelpComponent };
            state: any;
            fold: any;
            setup() {
                this.state = useState({ expanded: false });
                this.fold = useOptionsFold(id, {
                    isOpen: () => this.state.expanded,
                    setOpen: (open: boolean) => { this.state.expanded = open; },
                });
                useFeatureSection(id, () => this.fold.open(false));
            }
        };
    }

    return {
        ...real,
        OPTIONS_SECTIONS: [{ id: "tools", titleKey: "options.section.tools" }],
        OPTIONS_ROWS: [
            { id: "stub-a", section: "tools", titleKey: "section.sleep", keywordsKey: "options.keywords.keep-awake", icon: "sun", kind: "panel", component: panel("stub-a", "Section A"), status: async () => "Ouvert" },
            { id: "stub-b", section: "tools", titleKey: "button.appearance", keywordsKey: "options.keywords.graphic", icon: "chart", kind: "panel", component: panel("stub-b", "Section B") },
            { id: "nfc", section: "tools", titleKey: "options.nfc", keywordsKey: "options.keywords.nfc", icon: "nfc", kind: "route", url: "/options/nfc" },
        ],
    };
});

import { EventBus, mount } from "@odoo/owl";
import { OptionsComponent } from "../components/options/options_component";
import { Events } from "../constants/events";
import { OPTIONS_ICONS } from "../components/options/optionsIcons";

let host: HTMLElement;
let app: { destroy(): void } | null;
let bus: EventBus;
/** Each scrollIntoView call: the element's id, and whether A's body was still drawn at that moment. */
let scrolls: Array<{ id: string; aBodyDrawn: boolean }>;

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

const header = (id: string) => host.querySelector<HTMLElement>(`#${id} .options-fold__header`)!;

beforeEach(() => {
    const store = new Map([["app_lang", "fr"]]);
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
    });
    bus = new EventBus();
    scrolls = [];
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
        scrolls.push({ id: this.id, aBodyDrawn: document.getElementById("options-stub-a__body") !== null });
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    app = null;
});

afterEach(() => {
    window.location.hash = "";
    app?.destroy();
    host.remove();
    vi.unstubAllGlobals();
});

describe("Options sections, one open at a time", () => {
    it("opening B while A is open closes A and scrolls B into view", async () => {
        await mountPage();
        header("stub-a").click();
        await flush();
        await flush();
        expect(header("stub-a").getAttribute("aria-expanded")).toBe("true");
        header("stub-b").click();
        await flush();
        await flush();
        expect(header("stub-a").getAttribute("aria-expanded")).toBe("false");
        expect(host.querySelector("#options-stub-a__body")).toBeNull();
        expect(header("stub-b").getAttribute("aria-expanded")).toBe("true");
        expect(host.querySelector("#stub-b")!.classList.contains("options-fold--open")).toBe(true);
        expect(host.querySelector("#stub-a")!.classList.contains("options-fold--open")).toBe(false);
        expect(scrolls.at(-1)!.id).toBe("stub-b");
    });

    it("a reveal from a shortcut closes the section open above and scrolls once it is closed", async () => {
        await mountPage();
        header("stub-a").click();
        await flush();
        await flush();
        scrolls.length = 0;
        bus.trigger(Events.OPTIONS_REVEAL, { id: "stub-b" });
        await flush();
        await flush();
        await flush();
        expect(header("stub-a").getAttribute("aria-expanded")).toBe("false");
        expect(header("stub-b").getAttribute("aria-expanded")).toBe("true");
        expect(scrolls.at(-1)).toEqual({ id: "stub-b", aBodyDrawn: false });
        expect(document.activeElement).toBe(header("stub-b"));
    });

    it("a panel's state sits in its header before the chevron, its aside holds only the star", async () => {
        await mountPage();
        const status = host.querySelector<HTMLElement>("#stub-a .options-fold__status")!;
        expect(status.textContent).toBe("Ouvert");
        expect(status.parentElement).toBe(header("stub-a"));
        expect(status.nextElementSibling!.classList.contains("options-fold__chevron")).toBe(true);
        expect(host.querySelector("#stub-a .options-row-aside__status")).toBeNull();
        expect(host.querySelector("#stub-a > .options-row-aside .options-row-aside__star")).not.toBeNull();
        expect(host.querySelector("#stub-b .options-fold__status")).toBeNull();
        expect(host.querySelector("#stub-a .options-fold__chevron svg path")!.getAttribute("d")).toBe(OPTIONS_ICONS.chevron);
    });

    it("a route row ends its link with the › icon and keeps its title as name", async () => {
        await mountPage();
        const link = host.querySelector<HTMLElement>("#nfc a")!;
        const next = link.lastElementChild!;
        expect(next.matches("span.options-list__next")).toBe(true);
        expect(next.querySelector("svg path")!.getAttribute("d")).toBe(OPTIONS_ICONS.next);
        expect(link.getAttribute("aria-label")).toBe("Cartes NFC");
        expect(link.textContent!.trim()).toBe("Cartes NFC");
    });

    it("the ⓘ button shows its text and says so", async () => {
        await mountPage();
        header("stub-a").click();
        await flush();
        const button = host.querySelector<HTMLButtonElement>("#stub-a .options-help")!;
        const text = host.querySelector<HTMLElement>("#stub-a-help")!;
        expect(button.getAttribute("type")).toBe("button");
        expect(button.getAttribute("aria-controls")).toBe("stub-a-help");
        expect(button.getAttribute("aria-expanded")).toBe("false");
        expect(button.getAttribute("aria-label")).toBe("Aide : Section A");
        expect(button.querySelector("svg path")!.getAttribute("d")).toBe(OPTIONS_ICONS.info);
        expect(text.hidden).toBe(true);
        expect(text.textContent).toBe("Long help");
        button.click();
        await flush();
        expect(text.hidden).toBe(false);
        expect(button.getAttribute("aria-expanded")).toBe("true");
        expect(button.getAttribute("aria-label")).toBe("Aide : Section A");
    });
});
