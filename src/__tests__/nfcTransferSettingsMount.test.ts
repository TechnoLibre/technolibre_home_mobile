// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the pages on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub"/>`;
    }
    return { HeadingComponent };
});

import { EventBus, mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { NfcTransferSettingsComponent } from "../components/nfc_transfer/settings/nfc_transfer_settings_component";
import { OptionsNfcSettingsComponent } from "../components/options/nfc/options_nfc_settings_component";
import { Events } from "../constants/events";
import { routes } from "../js/routes";
import { formatBytes } from "../utils/formatBytes";
import { MAX_RECEIVE_CHOICES, THRESHOLD_CHOICES } from "../services/nfcTransfer/transferSettings";

let host: HTMLElement;
let app: { destroy(): void } | null;
let store: Record<string, string>;
const getPlatform = Capacitor.getPlatform;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

/** Capacitor's mock answers "web" unless a test sets another platform. */
function setPlatform(platform: () => string): void {
    (Capacitor as { getPlatform: () => string }).getPlatform = platform;
}

async function mountPage(component: unknown): Promise<string[]> {
    const eventBus = new EventBus();
    const urls: string[] = [];
    eventBus.addEventListener(Events.ROUTER_NAVIGATION, (ev: Event) => {
        urls.push((ev as CustomEvent).detail.url);
    });
    const c = (await mount(component as never, host, { props: {}, env: { eventBus } } as never)) as {
        __owl__: { app: { destroy(): void } };
    };
    app = { destroy: () => c.__owl__.app.destroy() };
    for (let i = 0; i < 3; i++) await flush();
    return urls;
}

const select = (id: string) => host.querySelector<HTMLSelectElement>("#" + id)!;
/** formatBytes joins the number and the unit by a no-break space. */
const nbsp = (s: string) => s.replace(" ", "\u00a0");
const optionTexts = (s: HTMLSelectElement) => [...s.options].map((o) => o.textContent!.trim());

function choose(s: HTMLSelectElement, value: number): void {
    s.value = String(value);
    s.dispatchEvent(new Event("change", { bubbles: true }));
}

beforeEach(() => {
    store = { app_lang: "fr" };
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k in store ? store[k] : null),
        setItem: (k: string, v: string) => {
            store[k] = String(v);
        },
        removeItem: (k: string) => {
            delete store[k];
        },
    });
    __clearPluginMocks();
    host = document.createElement("div");
    document.body.appendChild(host);
    app = null;
});

afterEach(() => {
    app?.destroy();
    host.remove();
    setPlatform(getPlatform);
    __clearPluginMocks();
    vi.unstubAllGlobals();
});

describe("NFC transfer settings page", () => {
    it("lists every choice with its size, « 1 Mo » and « 50 Mo » selected by default", async () => {
        await mountPage(NfcTransferSettingsComponent);
        const threshold = select("nfc-transfer-threshold");
        expect(optionTexts(threshold)).toEqual(THRESHOLD_CHOICES.map((v) => formatBytes(v, "fr")));
        expect(optionTexts(threshold)).toEqual(["256 Ko", "512 Ko", "1 Mo", "2 Mo", "5 Mo"].map(nbsp));
        expect(threshold.options[threshold.selectedIndex].textContent!.trim()).toBe(nbsp("1 Mo"));
        const max = select("nfc-transfer-max");
        expect(optionTexts(max)).toEqual(MAX_RECEIVE_CHOICES.map((v) => formatBytes(v, "fr")));
        expect(max.options[max.selectedIndex].textContent!.trim()).toBe(nbsp("50 Mo"));
        expect(host.textContent).toContain("Au-delà de cette taille, proposer le Wi-Fi Direct");
        expect(host.querySelector<HTMLInputElement>("#nfc-transfer-verify")!.checked).toBe(false);
        expect(host.querySelector<HTMLInputElement>("#nfc-transfer-name")!.value).toBe("");
    });

    it("labels the sizes in English", async () => {
        store.app_lang = "en";
        await mountPage(NfcTransferSettingsComponent);
        expect(optionTexts(select("nfc-transfer-threshold"))).toEqual(["256 KB", "512 KB", "1 MB", "2 MB", "5 MB"].map(nbsp));
        expect(host.textContent).toContain("Largest file accepted");
    });

    it("stores each change at once", async () => {
        await mountPage(NfcTransferSettingsComponent);
        choose(select("nfc-transfer-threshold"), 5_242_880);
        choose(select("nfc-transfer-max"), 262_144_000);
        const verify = host.querySelector<HTMLInputElement>("#nfc-transfer-verify")!;
        verify.checked = true;
        verify.dispatchEvent(new Event("change", { bubbles: true }));
        const name = host.querySelector<HTMLInputElement>("#nfc-transfer-name")!;
        name.value = "Téléphone Exemple";
        name.dispatchEvent(new Event("input", { bubbles: true }));
        await flush();
        expect(store["options.nfc.transfer.threshold"]).toBe("5242880");
        expect(store["options.nfc.transfer.maxReceive"]).toBe("262144000");
        expect(store["options.nfc.transfer.verifyDevice"]).toBe("true");
        expect(store["options.nfc.transfer.deviceName"]).toBe("Téléphone Exemple");
    });

    it("shows the stored values when it mounts again", async () => {
        store["options.nfc.transfer.threshold"] = "262144";
        store["options.nfc.transfer.maxReceive"] = "10485760";
        store["options.nfc.transfer.verifyDevice"] = "true";
        store["options.nfc.transfer.deviceName"] = "Téléphone Exemple";
        await mountPage(NfcTransferSettingsComponent);
        expect(select("nfc-transfer-threshold").value).toBe("262144");
        expect(select("nfc-transfer-max").value).toBe("10485760");
        expect(host.querySelector<HTMLInputElement>("#nfc-transfer-verify")!.checked).toBe(true);
        expect(host.querySelector<HTMLInputElement>("#nfc-transfer-name")!.value).toBe("Téléphone Exemple");
    });

    it("keeps a name over 40 bytes out of the field and the storage", async () => {
        await mountPage(NfcTransferSettingsComponent);
        const name = host.querySelector<HTMLInputElement>("#nfc-transfer-name")!;
        name.value = "é".repeat(25);
        name.dispatchEvent(new Event("input", { bubbles: true }));
        await flush();
        expect(store["options.nfc.transfer.deviceName"]).toBe("é".repeat(20));
        expect(name.value).toBe("é".repeat(20));
    });

    it("shows the phone's own name as the placeholder on Android", async () => {
        setPlatform(() => "android");
        const getStatus = vi.fn(async () => ({
            removed: false, nfc: "on", hce: true, hceRouted: true, wifiDirect: false, deviceName: "Téléphone Exemple",
        }));
        __setPluginMock("NfcTransferPlugin", { getStatus });
        await mountPage(NfcTransferSettingsComponent);
        expect(getStatus).toHaveBeenCalled();
        expect(host.querySelector<HTMLInputElement>("#nfc-transfer-name")!.placeholder).toBe("Téléphone Exemple");
    });

    it("leaves the placeholder empty off Android or when the status fails", async () => {
        const getStatus = vi.fn(async () => ({ deviceName: "Téléphone Exemple" }));
        __setPluginMock("NfcTransferPlugin", { getStatus });
        await mountPage(NfcTransferSettingsComponent);
        expect(getStatus).not.toHaveBeenCalled();
        expect(host.querySelector<HTMLInputElement>("#nfc-transfer-name")!.placeholder).toBe("");
        app!.destroy();
        app = null;
        host.replaceChildren();

        setPlatform(() => "android");
        __setPluginMock("NfcTransferPlugin", { getStatus: vi.fn(async () => Promise.reject({ code: "removed" })) });
        await mountPage(NfcTransferSettingsComponent);
        expect(host.querySelector<HTMLInputElement>("#nfc-transfer-name")!.placeholder).toBe("");
    });

    it("is a route after the NFC settings", () => {
        const paths = routes.map((r) => r.pathname);
        const at = paths.indexOf("/options/nfc_transfer_settings");
        expect(at).toBe(paths.indexOf("/options/nfc_settings") + 1);
        expect(routes[at].component).toBe(NfcTransferSettingsComponent);
    });
});

describe("NFC settings page, link to the transfer settings", () => {
    it("shows the link at the end of its section and opens the transfer settings", async () => {
        const urls = await mountPage(OptionsNfcSettingsComponent);
        const section = host.querySelector(".nfc__section")!;
        const link = host.querySelector<HTMLButtonElement>("#nfc-transfer-settings-link")!;
        expect(link).not.toBeNull();
        expect(section.lastElementChild).toBe(link);
        expect(link.textContent!.trim()).toBe("Transfert de fichier ›");
        link.click();
        expect(urls).toEqual(["/options/nfc_transfer_settings"]);
    });
});
