// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

// The suite's Owl stub renders nothing: this file mounts the page on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub" t-esc="props.title"/>`;
    }
    return { HeadingComponent };
});

import { mount } from "@odoo/owl";
import { streamDeckEventLog } from "../services/streamDeckEventLog";
import { OptionsStreamDeckLogComponent } from "../components/options/streamdeck/options_streamdeck_log_component";
import { OptionsStreamDeckComponent } from "../components/options/streamdeck/options_streamdeck_component";
import { FEATURE_TREE, type FeatureNode } from "../data/featureCatalog";
import { t } from "../i18n";
import { contrast, declsOf, resolveVar, sheet, THEMES, themeVars } from "./themeSheets";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

let host: HTMLElement;
let app: { destroy(): void } | null = null;

async function mountLog(): Promise<any> {
    const c: any = await mount(OptionsStreamDeckLogComponent as any, host, { props: {}, env: {} } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await flush();
    return c;
}

const rows = () => [...host.querySelectorAll(".streamdeck-log__row")].map((r) => r.textContent!.replace(/\s+/g, " ").trim());
const button = (label: string) =>
    [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);

beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    streamDeckEventLog.clear();
});

afterEach(() => {
    app?.destroy();
    app = null;
    host.remove();
    streamDeckEventLog.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("OptionsStreamDeckLogComponent", () => {
    it("lists the journal and follows it while open", async () => {
        const realSubscribe = streamDeckEventLog.subscribe.bind(streamDeckEventLog);
        const unsubscribe = vi.fn();
        vi.spyOn(streamDeckEventLog, "subscribe").mockImplementation((fn) => {
            const off = realSubscribe(fn);
            unsubscribe.mockImplementation(off);
            return unsubscribe;
        });
        streamDeckEventLog.add("deck attached");
        await mountLog();
        expect(rows()).toHaveLength(1);
        expect(rows()[0]).toContain("deck attached");
        streamDeckEventLog.add("x");
        await flush();
        expect(rows()).toHaveLength(2);
        expect(rows()[0]).toContain("x");
        expect(unsubscribe).not.toHaveBeenCalled();
        app!.destroy();
        app = null;
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it("says the journal is empty", async () => {
        await mountLog();
        expect(rows()).toEqual([]);
        expect(host.textContent).toContain(t("streamdeck.log_empty"));
    });

    it("copies every line as « ts text »", async () => {
        const writeText = vi.fn(async (_s: string) => undefined);
        vi.stubGlobal("navigator", { clipboard: { writeText } });
        streamDeckEventLog.add("first");
        streamDeckEventLog.add("second");
        const [a, b] = streamDeckEventLog.getAll();
        const c = await mountLog();
        expect(c.text()).toBe(`${a.ts} ${a.text}\n${b.ts} ${b.text}`);
        button(t("options.licenses_copy"))!.click();
        await flush();
        expect(writeText).toHaveBeenCalledWith(`${a.ts} second\n${b.ts} first`);
        expect(host.querySelector('p[role="status"]')!.textContent).toBe(t("options.licenses_copied"));
    });

    it("enlarges the text on demand", async () => {
        await mountLog();
        const larger = button(t("options.licenses_larger"))!;
        larger.click();
        await flush();
        expect(larger.getAttribute("aria-pressed")).toBe("true");
        expect(host.querySelector(".streamdeck-log__text--large")).not.toBeNull();
    });

    it("clear empties the journal", async () => {
        streamDeckEventLog.add("first");
        await mountLog();
        expect(rows()).toHaveLength(1);
        button(t("streamdeck.log_clear"))!.click();
        await flush();
        expect(streamDeckEventLog.getAll()).toEqual([]);
        expect(rows()).toEqual([]);
    });

    it("leads back to Options and to the Stream Deck row", () => {
        const c = new (OptionsStreamDeckLogComponent as any)();
        expect(c.breadcrumbs).toEqual([
            { label: t("options.title"), url: "/options" },
            { label: t("options.streamdeck"), url: "/options#streamdeck" },
        ]);
    });

    it("the panel opens the journal through a › row and comes back to its row", () => {
        const calls: string[] = [];
        vi.stubGlobal("history", {
            state: null,
            replaceState: (_s: unknown, _t: string, url: string) => calls.push("replace " + url),
        });
        // The panel's fields call Owl hooks, which the real Owl refuses
        // outside a mount: openLog runs on a stand-in holding navigate.
        const panel = { navigate: (url: string) => calls.push("navigate " + url) };
        OptionsStreamDeckComponent.prototype.openLog.call(panel);
        expect(calls).toEqual(["replace /options#streamdeck", "navigate /options/streamdeck/log"]);

        const src = readFileSync("src/components/options/streamdeck/options_streamdeck_component.ts", "utf8");
        expect(src).not.toContain("options-streamdeck__log-scroll");
        expect(src).not.toContain("<pre");
        const row = src.split('t-on-click="() => this.openLog()"')[1]?.split("</button>")[0] ?? "";
        expect(row).toContain("t('streamdeck.log_title', { count: state.events.length })");
        expect(row).toContain("name=\"'next'\"");
        expect(src).toMatch(/<button type="button" class="options-link-row" t-on-click="\(\) => this\.openLog\(\)">/);
    });

    it("is routed before /options and listed by the Stream Deck panel node", () => {
        const routes = readFileSync("src/js/routes.ts", "utf8");
        const log = routes.indexOf('"/options/streamdeck/log"');
        expect(log).toBeGreaterThan(0);
        expect(log).toBeLessThan(routes.indexOf('{ pathname: "/options", '));
        const walk = (ns: FeatureNode[]): FeatureNode | undefined =>
            ns.map((n) => (n.id === "streamdeck.options-panel" ? n : walk(n.children ?? []))).find(Boolean);
        const node = walk(FEATURE_TREE)!;
        expect(node.files).toContain("src/components/options/streamdeck/options_streamdeck_log_component.ts");
        expect(node.files).toContain("src/components/options/streamdeck/options_streamdeck_log_component.scss");
    });
});

describe("journal page sheet", () => {
    const CSS = sheet("components/options/streamdeck/options_streamdeck_log_component.scss");

    // Reads the colours the sheet really sets, so a later switch back to a
    // muted grey on the field background fails here.
    it.each(THEMES)("%s: the lines and their timestamps keep 4.5:1 on the field", (theme) => {
        const vars = themeVars(theme);
        const box = declsOf(CSS, ".streamdeck-log__text");
        const bg = resolveVar(box.background, vars);
        expect(box.background).toBe("var(--input-bg)");
        expect(contrast(resolveVar(box.color, vars), bg)).toBeGreaterThanOrEqual(4.5);
        const ts = declsOf(CSS, ".streamdeck-log__ts").color;
        expect(contrast(resolveVar(ts, vars), bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(resolveVar("var(--text)", vars), resolveVar("var(--input-bg)", vars))).toBeGreaterThanOrEqual(4.5);
    });
});
