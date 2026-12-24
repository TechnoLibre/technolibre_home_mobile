// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the hub on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub"/>`;
    }
    return { HeadingComponent };
});
// @capacitor/app has no alias in vitest.config.ts: the listeners are kept by event.
const app = vi.hoisted(() => ({ listeners: new Map<string, () => void>(), removed: [] as string[] }));
vi.mock("@capacitor/app", () => ({
    App: {
        addListener: vi.fn(async (event: string, fn: () => void) => {
            app.listeners.set(event, fn);
            return {
                remove: async () => {
                    app.listeners.delete(event);
                    app.removed.push(event);
                },
            };
        }),
    },
}));

import { EventBus, mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { NfcTransferHubComponent } from "../components/nfc_transfer/hub/nfc_transfer_hub_component";
import { OPTIONS_ROWS } from "../components/options/optionsRegistry";
import { routes } from "../js/routes";
import { Events } from "../constants/events";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { matchingRowIds } from "../services/options/optionsSearch";
import type { TransferStatus } from "../plugins/nfcTransferPlugin";

let host: HTMLElement;
let destroy: (() => void) | null;
let urls: string[];
const getPlatform = Capacitor.getPlatform;

const flush = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
};

function setPlatform(platform: () => string): void {
    (Capacitor as { getPlatform: () => string }).getPlatform = platform;
}

const STATUS: TransferStatus = {
    removed: false, nfc: "on", hce: true, hceRouted: true, wifiDirect: false, deviceName: "Téléphone Exemple",
};

let getStatus: ReturnType<typeof vi.fn>;
let openNfcSettings: ReturnType<typeof vi.fn>;

function plugin(status: Partial<TransferStatus>): void {
    getStatus = vi.fn(async () => ({ ...STATUS, ...status }));
    openNfcSettings = vi.fn(async () => undefined);
    __setPluginMock("NfcTransferPlugin", { getStatus, openNfcSettings });
}

async function mountHub(): Promise<void> {
    const eventBus = new EventBus();
    eventBus.addEventListener(Events.ROUTER_NAVIGATION, (ev: Event) => {
        urls.push((ev as CustomEvent).detail.url);
    });
    const c = (await mount(NfcTransferHubComponent as never, host, { props: {}, env: { eventBus } } as never)) as {
        __owl__: { app: { destroy(): void } };
    };
    destroy = () => c.__owl__.app.destroy();
    await flush();
}

const el = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector<T>("#" + id);
const notes = () => [...host.querySelectorAll(".nfc-transfer-hub__note")].map((n) => n.textContent!.trim());

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("app_lang", "fr");
    __clearPluginMocks();
    app.listeners.clear();
    app.removed.length = 0;
    setPlatform(() => "android");
    host = document.createElement("div");
    document.body.appendChild(host);
    destroy = null;
    urls = [];
});

afterEach(() => {
    destroy?.();
    host.remove();
    setPlatform(getPlatform);
    __clearPluginMocks();
});

describe("NFC transfer hub", () => {
    it("says Android only off Android, and asks nothing", async () => {
        setPlatform(() => "web");
        plugin({});
        await mountHub();
        expect(notes()).toEqual([fr["nfc_transfer.android_only"]]);
        expect(getStatus).not.toHaveBeenCalled();
        expect(el("nfc-transfer-receive")).toBeNull();
    });

    it("says removed in a build without the transfer", async () => {
        plugin({ removed: true });
        await mountHub();
        expect(notes()).toEqual([fr["nfc_transfer.removed"]]);
        expect(el("nfc-transfer-receive")).toBeNull();
        expect(el("nfc-transfer-send")).toBeNull();
    });

    it("says a phone without NFC has none", async () => {
        plugin({ nfc: "unsupported", hce: false });
        await mountHub();
        expect(notes()).toEqual([fr["nfc_transfer.nfc_unsupported"]]);
        expect(el("nfc-transfer-receive")).toBeNull();
    });

    it("offers to turn NFC on when it is off", async () => {
        plugin({ nfc: "off" });
        await mountHub();
        expect(notes()).toEqual([fr["nfc_transfer.nfc_off"]]);
        const enable = el<HTMLButtonElement>("nfc-transfer-enable")!;
        expect(enable.textContent!.trim()).toBe(fr["nfc_transfer.enable"]);
        enable.click();
        await flush();
        expect(openNfcSettings).toHaveBeenCalledOnce();
    });

    it("reads the status again when the app comes back", async () => {
        plugin({ nfc: "off" });
        await mountHub();
        getStatus.mockImplementation(async () => STATUS);
        app.listeners.get("resume")!();
        await flush();
        expect(getStatus).toHaveBeenCalledTimes(2);
        expect(el("nfc-transfer-enable")).toBeNull();
        expect(el("nfc-transfer-receive")).not.toBeNull();
    });

    it("opens the receive, send and settings screens", async () => {
        plugin({});
        await mountHub();
        expect(notes()).toEqual([]);
        expect(el("nfc-transfer-receive")!.textContent!.trim()).toBe(fr["nfc_transfer.receive"]);
        expect(el("nfc-transfer-send")!.textContent!.trim()).toBe(fr["nfc_transfer.send"]);
        el<HTMLButtonElement>("nfc-transfer-receive")!.click();
        el<HTMLButtonElement>("nfc-transfer-send")!.click();
        el<HTMLButtonElement>("nfc-transfer-settings")!.click();
        expect(urls).toEqual(["/nfc_transfer/receive", "/nfc_transfer/send", "/options/nfc_transfer_settings"]);
    });

    it("keeps sending disabled without card emulation", async () => {
        plugin({ hce: false, hceRouted: false });
        await mountHub();
        const send = el<HTMLButtonElement>("nfc-transfer-send")!;
        expect(send.disabled).toBe(true);
        expect(notes()).toEqual([fr["nfc_transfer.no_hce"]]);
        send.click();
        expect(urls).toEqual([]);
        expect(el<HTMLButtonElement>("nfc-transfer-receive")!.disabled).toBe(false);
    });

    it("warns when the AID is routed elsewhere, sending still enabled", async () => {
        plugin({ hceRouted: false });
        await mountHub();
        expect(el<HTMLButtonElement>("nfc-transfer-send")!.disabled).toBe(false);
        expect(notes()).toEqual([fr["nfc_transfer.hce_not_routed"]]);
    });

    it("stops following the app once left", async () => {
        plugin({});
        await mountHub();
        destroy!();
        destroy = null;
        await flush();
        expect(app.removed).toContain("resume");
    });
});

describe("NFC transfer routes and Options row", () => {
    it("is a route at /nfc_transfer and /nfc_transfer/receive", () => {
        const paths = routes.map((r) => r.pathname);
        expect(paths).toContain("/nfc_transfer");
        expect(paths).toContain("/nfc_transfer/receive");
        expect(routes.find((r) => r.pathname === "/nfc_transfer")!.component).toBe(NfcTransferHubComponent);
    });

    it("has an Options row right after NFC, opening the hub", () => {
        const at = OPTIONS_ROWS.findIndex((r) => r.id === "nfc-transfer");
        expect(at).toBe(OPTIONS_ROWS.findIndex((r) => r.id === "nfc") + 1);
        const row = OPTIONS_ROWS[at];
        expect(row).toMatchObject({ section: "tools", titleKey: "options.nfc_transfer", kind: "route", url: "/nfc_transfer" });
        expect(fr["options.nfc_transfer"]).toBe("Transfert NFC");
        expect(en["options.nfc_transfer"]).toBe("NFC transfer");
    });

    it.each([
        ["fr", fr, ["transfert", "musique", "photo", "recevoir"]],
        ["en", en, ["transfer", "song", "picture", "receive"]],
    ] as Array<[string, Record<string, string>, string[]]>)("is found by its words in %s", (_lang, dict, words) => {
        const read = {
            title: (r: { titleKey: string }) => dict[r.titleKey],
            keywords: (r: { keywordsKey: string }) => dict[r.keywordsKey],
            isShown: () => true,
        };
        for (const w of words) expect(matchingRowIds(OPTIONS_ROWS, w, read), w).toContain("nfc-transfer");
    });
});
