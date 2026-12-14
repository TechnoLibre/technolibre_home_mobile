// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the map settings on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub"/>`;
    }
    return { HeadingComponent };
});

import { mount } from "@odoo/owl";
import { MapSettingsComponent } from "../components/map/settings/map_settings_component";
import { BUILTIN_PROFILES } from "../services/map/mapProfiles";

let host: HTMLElement;
let app: { destroy(): void } | null;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

/** A map store holding the two Odoo preferences in memory, the profiles as built. */
function fakeStore() {
    const prefs = { upload: true, simplifyM: 5 };
    return {
        prefs,
        listProfiles: vi.fn(async () => BUILTIN_PROFILES.map((b) => ({ ...b }))),
        getActiveProfileId: vi.fn(async () => "walk"),
        getNorth: vi.fn(async () => "true"),
        getTrackUploadEnabled: vi.fn(async () => prefs.upload),
        setTrackUploadEnabled: vi.fn(async (on: boolean) => { prefs.upload = on; }),
        getTrackSimplifyM: vi.fn(async () => prefs.simplifyM),
        setTrackSimplifyM: vi.fn(async (m: number) => { prefs.simplifyM = m; }),
    };
}

/** Mounts the settings page with `servers` live sync configs; resolves to its store. */
async function mountSettings(servers: string[]): Promise<ReturnType<typeof fakeStore>> {
    const mapStore = fakeStore();
    const env = { mapStore, databaseService: { getLiveSyncConfigIds: vi.fn(async () => new Set(servers)) } };
    const c: any = await mount(MapSettingsComponent as any, host, { props: {}, env } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    for (let i = 0; i < 3; i++) await flush();
    return mapStore;
}

const odooSection = () => host.querySelector(".map-settings-component__odoo");
const uploadBox = () => odooSection()!.querySelector<HTMLInputElement>("input[type=checkbox]")!;
const simplify = () => host.querySelector<HTMLSelectElement>(".map-settings-component__simplify");

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    app = null;
});

afterEach(() => {
    app?.destroy();
    host.remove();
    vi.unstubAllGlobals();
});

describe("Map settings, Odoo section", () => {
    it("hides the Odoo section without a server", async () => {
        await mountSettings([]);
        expect(host.querySelector(".map-settings-component__section")).not.toBeNull();
        expect(odooSection()).toBeNull();
        expect(host.textContent).not.toContain("Envoyer mes traces à Odoo");
    });

    it("shows the switch on and 5 m with a server", async () => {
        await mountSettings(["cfg1"]);
        expect(odooSection()).not.toBeNull();
        expect(uploadBox().checked).toBe(true);
        const select = simplify()!;
        expect([...select.options].map((o) => o.textContent!.trim())).toEqual(["Aucune", "5 m", "15 m", "30 m", "50 m"]);
        expect(select.value).toBe("5");
    });

    it("stores the switch and the tolerance", async () => {
        const store = await mountSettings(["cfg1"]);
        const box = uploadBox();
        box.checked = false;
        box.dispatchEvent(new Event("change", { bubbles: true }));
        await flush();
        expect(store.setTrackUploadEnabled).toHaveBeenCalledWith(false);
        expect(simplify()).not.toBeNull();
        const select = simplify()!;
        select.value = "30";
        select.dispatchEvent(new Event("change", { bubbles: true }));
        await flush();
        expect(store.setTrackSimplifyM).toHaveBeenCalledWith(30);
    });
});
