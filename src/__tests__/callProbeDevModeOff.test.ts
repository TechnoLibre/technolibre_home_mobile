// @vitest-environment jsdom
// In a CALL_SPIKE=1 build, turning developer mode off from the developer
// page turns the call probe's switch off too, and the confirmation says so;
// the probe's page, behind the mode, then shows the developer page.
// The suite's build has no probe: this file puts the probe's row, from
// src/call_probe/, in the registry and its strings in the dictionaries.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Read by the dictionaries when they load: the probe's strings join them
vi.hoisted(() => {
    (globalThis as { __CALL_SPIKE__?: boolean }).__CALL_SPIKE__ = true;
});

vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<h1 class="heading-stub" t-esc="props.title"/>`;
    }
    return { HeadingComponent };
});

const plugin = vi.hoisted(() => ({
    enabled: vi.fn(async () => ({ enabled: true })),
    setEnabled: vi.fn(async (_opts: { enabled: boolean }) => {}),
}));
vi.mock("../call_probe/spikeCallPlugin", () => ({ SpikeCallPlugin: plugin }));
vi.mock("../call_probe/callSpike", () => ({ startCallSpike: vi.fn(async () => {}) }));

// The database page and the probe's row, as a CALL_SPIKE=1 build lists them
vi.mock("../components/options/optionsRegistry", async () => {
    const real = await vi.importActual<typeof import("../components/options/optionsRegistry")>(
        "../components/options/optionsRegistry",
    );
    const { CALL_PROBE_OPTIONS_ROWS } = await import("../call_probe/options");
    return { ...real, OPTIONS_ROWS: [...real.OPTIONS_ROWS, ...CALL_PROBE_OPTIONS_ROWS] };
});

import { EventBus, mount } from "@odoo/owl";
import { Dialog } from "@capacitor/dialog";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { OptionsDeveloperComponent } from "../components/options/developer/options_developer_component";
import { gateDeveloperRoutes } from "../components/options/developer/developer_gate_component";
import { CALL_PROBE_ROUTES } from "../call_probe/routes";
import { Events } from "../constants/events";
import { StorageConstants } from "../constants/storage";
import { knownDevMode, resetDevModeSession } from "../services/options/devMode";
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

const turnOff = () => host.querySelector<HTMLButtonElement>("#developer-turn-off")!;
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
    plugin.setEnabled.mockReset().mockResolvedValue(undefined);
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
});

afterAll(() => {
    delete (globalThis as { __CALL_SPIKE__?: boolean }).__CALL_SPIKE__;
});

describe("turning developer mode off, in a build with the call probe", () => {
    it("lists the probe, and its confirmation adds that the probe's switch goes off too", async () => {
        await mountPage();
        expect(host.querySelector("[data-developer-tool='call-probe'] .developer__tool-purpose")!.textContent).toBe(
            fr["options.purpose.call-probe"],
        );
        turnOff().click();
        await flush();
        expect(vi.mocked(Dialog.confirm).mock.calls[0][0].message).toBe(
            `${fr["developer.confirm_turn_off"]}\n\n${fr["call_probe.dev_mode_off"]}`,
        );
    });

    it("once confirmed, turns the mode off, then the probe's switch, and returns to Options", async () => {
        await mountPage();
        turnOff().click();
        await flush();
        expect(stored()).toBeUndefined();
        expect(plugin.setEnabled.mock.calls).toEqual([[{ enabled: false }]]);
        expect(navigated).toEqual(["/options#dev-unlock"]);
    });

    it("once the mode is off, the probe's page shows the developer page instead", async () => {
        const [route] = gateDeveloperRoutes(CALL_PROBE_ROUTES);
        await mountPage();
        turnOff().click();
        await flush();
        app!.destroy();
        await mountPage(route.component);
        expect(host.querySelector(".call-spike")).toBeNull();
        expect(host.querySelector(".developer__inactive")!.textContent).toBe(fr["developer.inactive"]);
    });

    it("leaves the switch alone when the confirmation is cancelled", async () => {
        vi.mocked(Dialog.confirm).mockResolvedValueOnce({ value: false });
        await mountPage();
        turnOff().click();
        await flush();
        expect(plugin.setEnabled).not.toHaveBeenCalled();
        expect(stored()).toBe("true");
    });

    it("leaves the switch alone when the mode cannot be turned off", async () => {
        const remove = vi.spyOn(SecureStoragePlugin, "remove").mockRejectedValueOnce(new Error("keystore busy"));
        await mountPage();
        turnOff().click();
        await flush();
        expect(plugin.setEnabled).not.toHaveBeenCalled();
        expect(alertText()).toBe("Le mode développeur n'a pas pu être désactivé : keystore busy");
        remove.mockRestore();
    });

    it("a switch that refuses: logged and named in the alert, the mode off all the same", async () => {
        plugin.setEnabled.mockRejectedValueOnce(new Error("plugin gone"));
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        try {
            await mountPage();
            turnOff().click();
            await flush();
            await flush();
            expect(stored()).toBeUndefined();
            expect(knownDevMode()).toBe(false);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(alertText()).toBe(
                "Le mode développeur est désactivé, mais l'arrêt de « Sonde d'appel (banc) » a échoué : plugin gone",
            );
            expect(host.querySelector(".developer__inactive")).not.toBeNull();
            expect(navigated).toEqual([]);
        } finally {
            warn.mockRestore();
        }
    });
});
