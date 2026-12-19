// @vitest-environment jsdom
// The detail of a feature in Options › Fonctionnalités: a feature with no
// demo states its reason as text, in the language the view is shown in;
// a feature with a demo keeps an enabled button that navigates to it.
import { afterEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the screen on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { EventBus, mount } from "@odoo/owl";
import { OptionsFeaturesComponent } from "../components/options/features/options_features_component";
import { Events } from "../constants/events";

let destroy: (() => void) | null = null;

function stubStorage() {
    const store: Record<string, string> = { app_lang: "fr" };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => { store[k] = v; },
        removeItem: (k: string) => { delete store[k]; },
    });
}

/** The view mounted on the detail of feature `id`, opened through its `?id=` deep link. */
async function mounted(id: string): Promise<{ host: HTMLElement; navigations: string[] }> {
    stubStorage();
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    history.replaceState(null, "", "/options/features?id=" + id);
    const eventBus = new EventBus();
    const navigations: string[] = [];
    eventBus.addEventListener(Events.ROUTER_NAVIGATION, (ev: any) => navigations.push(ev.detail.url));
    const host = document.createElement("div");
    document.body.appendChild(host);
    const component: any = await mount(OptionsFeaturesComponent as any, host, { env: { eventBus } } as any);
    destroy = () => component.__owl__.app.destroy();
    // Owl renders on the next animation frame
    for (let i = 0; i < 50 && !host.querySelector(".features__detail"); i++) {
        await new Promise((r) => setTimeout(r, 10));
    }
    return { host, navigations };
}

/** Waits until Owl has rendered the state change the caller just made. */
async function nextRender(): Promise<void> {
    const before = document.body.innerHTML;
    for (let i = 0; i < 50 && document.body.innerHTML === before; i++) {
        await new Promise((r) => setTimeout(r, 10));
    }
}

afterEach(() => {
    destroy?.();
    destroy = null;
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
});

describe("Fonctionnalités: the demo of a feature", () => {
    it("a feature without a demo states its reason as text, with no button", async () => {
        const { host } = await mounted("system.webview-check");
        expect(host.querySelector(".features__demo-btn")).toBeNull();
        expect(host.querySelector("p.features__demo-reason")?.textContent?.trim())
            .toBe("Ne paraît que sur une WebView plus ancienne que la cible de build.");
    });

    it("in English the reason is the English one", async () => {
        const { host } = await mounted("system.webview-check");
        host.querySelector<HTMLElement>(".features__lang button[lang='en']")!.click();
        await nextRender();
        expect(host.querySelector("p.features__demo-reason")?.textContent?.trim())
            .toBe("Shows only on a WebView older than the build target.");
    });

    it("a feature with a demo keeps an enabled button that opens it", async () => {
        const { host, navigations } = await mounted("streamdeck.camera-stream");
        const btn = host.querySelector<HTMLButtonElement>("button.features__demo-btn")!;
        expect(btn.disabled).toBe(false);
        expect(host.querySelector(".features__demo-reason")).toBeNull();
        btn.click();
        expect(navigations).toEqual(["/options#camera-stream"]);
    });
});
