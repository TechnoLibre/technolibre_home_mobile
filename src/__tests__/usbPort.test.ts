// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the cards on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { Component, mount, useState, xml } from "@odoo/owl";
import { __clearPluginMocks, __setPluginMock } from "@capacitor/core";
import { UsbPortComponent } from "../components/options/resources/usb_port_component";
import {
    currentFlow,
    currentMa,
    dataModes,
    debuggingOnCable,
    deviceName,
    fmtVolts,
    fmtWatts,
    linkSummary,
    powerW,
    showsPower,
    usbIdText,
} from "../components/options/resources/usb_view";
import { USB_CLASSES, USB_FUNCTIONS } from "../plugins/hardwarePlugin";
import type { UsbPortInfo } from "../plugins/hardwarePlugin";
import { t } from "../i18n";
import { makeHardwareMock, usbPort } from "./fixtures/hardwareMock";
import type { HardwareMock } from "./fixtures/hardwareMock";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

let mock: HardwareMock;
let host: HTMLElement;
let app: { destroy(): void } | null = null;
let parent: { state: { active: boolean; shown: boolean; refreshSec: number } };

/** Holds the cards the way Port USB does: `active`, the rate and their presence change from outside. */
class Host extends Component {
    static template = xml`<div><UsbPortComponent t-if="state.shown" active="state.active" refreshSec="state.refreshSec"/></div>`;
    static components = { UsbPortComponent };
    state!: { active: boolean; shown: boolean; refreshSec: number };
    setup() {
        this.state = useState({ active: true, shown: true, refreshSec: 5 });
        parent = this as unknown as typeof parent;
    }
}

async function mountCards(info: UsbPortInfo = usbPort()): Promise<void> {
    mock.hw.getUsbPort.mockImplementation(async () => info);
    const c: any = await mount(Host as any, host, { props: {}, env: { eventBus: new EventTarget() } } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

function card(i: number): HTMLElement {
    return host.querySelectorAll<HTMLElement>(".devres__usb > .devres__card")[i];
}

/** Label → value of the rows directly in `el`, a fold's and a device's left out. */
function rows(el: HTMLElement): Record<string, string> {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelectorAll("details, .devres__usb-device").forEach((n) => n.remove());
    const out: Record<string, string> = {};
    for (const r of copy.querySelectorAll<HTMLElement>(".devres__row")) {
        out[r.querySelector(".devres__row-label")!.firstChild!.textContent!.trim()] =
            r.querySelector(".devres__row-value")!.textContent!.trim();
    }
    return out;
}

function hint(el: HTMLElement, label: string): string | null {
    for (const r of el.querySelectorAll<HTMLElement>(".devres__row")) {
        if (r.querySelector(".devres__row-label")!.firstChild!.textContent!.trim() === label) {
            return r.querySelector(".devres__row-hint")?.textContent?.trim() ?? null;
        }
    }
    return null;
}

beforeEach(() => {
    mock = makeHardwareMock();
    __setPluginMock("HardwarePlugin", mock.hw);
    host = document.createElement("div");
    document.body.appendChild(host);
});

afterEach(() => {
    app?.destroy();
    app = null;
    host.remove();
    __clearPluginMocks();
    vi.restoreAllMocks();
});

describe("usb_view", () => {
    it("drops the current's sign and takes its direction from the charge status", () => {
        expect(currentMa(-1_234_567)).toBe(1_235);
        expect(currentMa(350_400)).toBe(350);
        expect(currentFlow("charging")).toBe("in");
        expect(currentFlow("discharging")).toBe("out");
        expect(currentFlow("full")).toBeNull();
        expect(currentFlow("not_charging")).toBeNull();
        expect(currentFlow("unknown")).toBeNull();
    });

    it("computes the power from the current's size and the voltage", () => {
        expect(powerW(-2_000_000, 4_000)).toBeCloseTo(8);
        expect(powerW(500_000, 4_000)).toBeCloseTo(2);
        expect(powerW(null, 4_000)).toBeNull();
        expect(powerW(500_000, null)).toBeNull();
        expect(fmtWatts(7.54)).toBe("7.5 W");
        expect(fmtWatts(0.456)).toBe("0.46 W");
        expect(fmtVolts(4_216)).toBe("4.22 V");
        expect(showsPower("charging")).toBe(true);
        expect(showsPower("full")).toBe(false);
        expect(showsPower("discharging")).toBe(false);
    });

    it("sums the data link up, debugging set apart", () => {
        expect(linkSummary(null)).toBe("unknown");
        expect(linkSummary({ link: "disconnected", hostConnected: null, functions: ["mtp"] })).toBe("disconnected");
        expect(linkSummary({ link: "configured", hostConnected: null, functions: ["adb"] })).toBe("charge_only");
        expect(linkSummary({ link: "connected", hostConnected: null, functions: [] })).toBe("charge_only");
        expect(linkSummary({ link: "configured", hostConnected: null, functions: ["ptp", "adb"] })).toBe("data");
        expect(dataModes(["mtp", "adb", "midi"])).toEqual(["mtp", "midi"]);
        expect(debuggingOnCable({ link: "configured", hostConnected: null, functions: ["adb"] })).toBe(true);
        expect(debuggingOnCable({ link: "disconnected", hostConnected: null, functions: ["adb"] })).toBe(false);
        expect(debuggingOnCable(null)).toBe(false);
    });

    it("names a device by its product, else its maker", () => {
        expect(usbIdText({ vendorId: "1a2b", productId: "0c0d" })).toBe("1a2b:0c0d");
        expect(deviceName({ product: "X1 Keys", manufacturer: "Example Co" })).toBe("X1 Keys");
        expect(deviceName({ product: null, manufacturer: "Example Co" })).toBe("Example Co");
        expect(deviceName({ product: null, manufacturer: null })).toBeNull();
    });

    it("names every source, status, link, mode and class in both languages", async () => {
        const { translations: fr } = await import("../i18n/fr");
        const { translations: en } = await import("../i18n/en");
        const keys = [
            "resources.section.usb",
            ...["none", "ac", "usb", "wireless", "dock", "unknown"].map((s) => `resources.usb.source.${s}`),
            ...["charging", "discharging", "not_charging", "full", "unknown"].map((s) => `resources.usb.status.${s}`),
            ...["configured", "connected", "disconnected", "unknown"].map((s) => `resources.usb.link.${s}`),
            ...["in", "out", "plain"].map((s) => `resources.usb.current.${s}`),
            ...USB_FUNCTIONS.flatMap((f) => [`resources.usb.mode.${f}`, `resources.usb.mode.${f}_hint`]),
            ...USB_CLASSES.map((c) => `resources.usb.class.${c}`),
        ];
        for (const k of keys) {
            expect(fr[k as keyof typeof fr], k).toBeTruthy();
            expect(en[k as keyof typeof en], k).toBeTruthy();
        }
        const own = (table: Record<string, string>) => Object.keys(table).filter((k) => k.startsWith("resources.usb."));
        expect(own(fr).sort()).toEqual(own(en).sort());
    });
});

describe("UsbPortComponent", () => {
    it("shows the power: source, charge, current with its direction, voltage and power", async () => {
        await mountCards();
        const r = rows(card(0));
        expect(r[t("resources.usb.source")]).toBe(t("resources.usb.source.usb"));
        expect(hint(card(0), t("resources.usb.source"))).toBe(t("resources.usb.source.usb_hint"));
        expect(r[t("resources.usb.status")]).toBe(t("resources.usb.status.charging"));
        expect(r[t("resources.usb.current")]).toBe(t("resources.usb.current.in", { n: 1200 }));
        expect(r[t("resources.usb.voltage")]).toBe("4.20 V");
        expect(r[t("resources.usb.watts")]).toBe(t("resources.usb.watts_value", { w: "5.0 W" }));
    });

    it("shows a negative current by its size, the direction from the status, and no power off charge", async () => {
        await mountCards(usbPort({ plugged: "none", status: "discharging", currentUa: -350_000, data: null }));
        const r = rows(card(0));
        expect(r[t("resources.usb.source")]).toBe(t("resources.usb.source.none"));
        expect(r[t("resources.usb.current")]).toBe(t("resources.usb.current.out", { n: 350 }));
        expect(r[t("resources.usb.watts")]).toBeUndefined();
    });

    it("says « Non disponible » for a current the phone does not measure", async () => {
        await mountCards(usbPort({ currentUa: null, status: "full" }));
        const r = rows(card(0));
        expect(r[t("resources.usb.current")]).toBe(t("resources.unavailable"));
        expect(hint(card(0), t("resources.usb.current"))).toBeNull();
    });

    it("lists the data modes on with what they mean, and debugging over the cable", async () => {
        await mountCards();
        const r = rows(card(1));
        expect(r[t("resources.usb.link")]).toBe(t("resources.usb.link.configured"));
        expect(r[t("resources.usb.mode.mtp")]).toBe(t("resources.usb.mode_on"));
        expect(hint(card(1), t("resources.usb.mode.mtp"))).toBe(t("resources.usb.mode.mtp_hint"));
        // adb has its own row, not a mode row
        expect(r[t("resources.usb.mode.adb")]).toBeUndefined();
        expect(r[t("resources.usb.adb")]).toBe(t("resources.usb.adb_on_cable"));
        expect(hint(card(1), t("resources.usb.adb"))).toBe(t("resources.usb.adb_hint"));
        expect(r[t("resources.usb.dev_options")]).toBe(t("resources.usb.dev_on"));
    });

    it("says charging only when a computer is there without a data mode", async () => {
        await mountCards(usbPort({
            adb: false,
            data: { link: "configured", hostConnected: false, functions: [] },
        }));
        const r = rows(card(1));
        expect(r[t("resources.usb.exchange")]).toBe(t("resources.usb.charge_only"));
        expect(r[t("resources.usb.adb")]).toBe(t("resources.usb.off"));
        expect(hint(card(1), t("resources.usb.adb"))).toBeNull();
    });

    it("says the link is unknown when the phone keeps no USB state", async () => {
        await mountCards(usbPort({ data: null, adb: null, developerOptions: null }));
        const r = rows(card(1));
        expect(r[t("resources.usb.link")]).toBe(t("resources.usb.link.unknown"));
        expect(hint(card(1), t("resources.usb.link"))).toBe(t("resources.usb.link.unknown_hint"));
        expect(r[t("resources.usb.exchange")]).toBeUndefined();
        expect(r[t("resources.usb.adb")]).toBe(t("resources.unavailable"));
        expect(r[t("resources.usb.dev_options")]).toBe(t("resources.unavailable"));
    });

    it("explains every mode in a fold, the ones on marked in words", async () => {
        await mountCards();
        const fold = card(1).querySelector<HTMLDetailsElement>("details.devres__usb-modes")!;
        expect(fold.open).toBe(false);
        expect(fold.querySelector("summary")!.textContent!.trim()).toBe(t("resources.usb.modes_explained"));
        const explained = [...fold.querySelectorAll<HTMLElement>(".devres__row")];
        expect(explained).toHaveLength(USB_FUNCTIONS.length);
        const on = explained
            .filter((r) => r.querySelector(".devres__row-value")!.textContent!.trim() === t("resources.usb.mode_on"))
            .map((r) => r.querySelector(".devres__row-label")!.firstChild!.textContent!.trim());
        expect(on).toEqual([t("resources.usb.mode.mtp"), t("resources.usb.mode.adb")]);
    });

    it("lists the OTG devices by id with their kind and ids, never a serial number", async () => {
        await mountCards();
        const r = rows(card(2));
        expect(r[t("resources.usb.host")]).toBe("2");
        expect(r[t("resources.usb.accessories")]).toBe(t("resources.usb.none"));
        const blocks = [...card(2).querySelectorAll<HTMLElement>(".devres__usb-device")];
        expect(blocks.map((b) => b.querySelector(".devres__camera-title")!.textContent!.trim()))
            .toEqual(["X1 Keys", t("resources.usb.device_unnamed")]);
        const first = rows(blocks[0].cloneNode(true) as HTMLElement);
        expect(first[t("resources.usb.kind")]).toBe(t("resources.usb.class.hid"));
        expect(first[t("resources.usb.maker")]).toBe("Example Co");
        expect(first[t("resources.usb.id")]).toBe("1a2b:0c0d");
        const second = rows(blocks[1].cloneNode(true) as HTMLElement);
        expect(second[t("resources.usb.kind")]).toBe(t("resources.usb.class.other"));
        expect(second[t("resources.usb.maker")]).toBeUndefined();
        // Each block is a region named by its title
        expect(blocks[0].getAttribute("aria-labelledby")).toBe(blocks[0].querySelector(".devres__camera-title")!.id);
    });

    it("says why the device list is empty", async () => {
        await mountCards(usbPort({ devices: [], hostSupported: true }));
        expect(rows(card(2))[t("resources.usb.host")]).toBe(t("resources.usb.none"));
        expect(hint(card(2), t("resources.usb.host"))).toBe(t("resources.usb.host_none_hint"));
        app!.destroy();
        app = null;
        host.replaceChildren();
        await mountCards(usbPort({ devices: [], hostSupported: false, accessories: null }));
        expect(rows(card(2))[t("resources.usb.host")]).toBe(t("resources.usb.unsupported"));
        expect(rows(card(2))[t("resources.usb.accessories")]).toBe(t("resources.unavailable"));
    });

    it("lists an accessory by its model, without a serial", async () => {
        await mountCards(usbPort({
            accessories: [{ manufacturer: "Example Co", model: "Dash 2", description: "A car radio", version: "1.0" }],
        }));
        expect(rows(card(2))[t("resources.usb.accessories")]).toBe("1");
        const blocks = [...card(2).querySelectorAll<HTMLElement>(".devres__usb-device")];
        const last = blocks[blocks.length - 1];
        expect(last.querySelector(".devres__camera-title")!.textContent!.trim()).toBe("Dash 2");
        const r = rows(last.cloneNode(true) as HTMLElement);
        expect(r[t("resources.usb.maker")]).toBe("Example Co");
        expect(r[t("resources.usb.description")]).toBe("A car radio");
        expect(r[t("resources.usb.version")]).toBe("1.0");
    });

    it("shows « Non disponible » when the first read fails, and keeps a reading after a later failure", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        mock.hw.getUsbPort.mockRejectedValue({ code: "read_failed" });
        const c: any = await mount(Host as any, host, { props: {}, env: { eventBus: new EventTarget() } } as any);
        app = { destroy: () => c.__owl__.app.destroy() };
        await settle();
        expect(card(0).querySelector(".devres__reading")!.textContent).toBe(t("resources.unavailable"));
        expect(host.querySelectorAll(".devres__usb > .devres__card, .devres__usb > section")).toHaveLength(1);
        // A later read that answers replaces it; one that fails then keeps it
        mock.hw.getUsbPort.mockResolvedValue(usbPort());
        parent.state.active = false;
        await settle();
        parent.state.active = true;
        await settle();
        expect(rows(card(0))[t("resources.usb.voltage")]).toBe("4.20 V");
        mock.hw.getUsbPort.mockRejectedValue({ code: "read_failed" });
        parent.state.active = false;
        await settle();
        parent.state.active = true;
        await settle();
        expect(rows(card(0))[t("resources.usb.voltage")]).toBe("4.20 V");
    });

    it("reads again at the page's rate while active only, and stops when unmounted", async () => {
        // The section's timers, by id: their pace and their callback; shorter ones (Owl, the
        // test's own flush) run for real
        const timers = new Map<number, { ms: number; fn: () => void }>();
        let nextId = 1_000_000;
        const realSet = globalThis.setInterval;
        const realClear = globalThis.clearInterval;
        vi.spyOn(globalThis, "setInterval").mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) => {
            if ((ms ?? 0) < 1_000) return realSet(fn, ms, ...rest);
            timers.set(++nextId, { ms: ms!, fn });
            return nextId;
        }) as typeof setInterval);
        vi.spyOn(globalThis, "clearInterval").mockImplementation(((id: number) => {
            if (!timers.delete(id)) realClear(id);
        }) as typeof clearInterval);
        const paces = () => [...timers.values()].map((x) => x.ms);
        const fire = () => { for (const x of [...timers.values()]) x.fn(); };

        await mountCards();
        expect(mock.hw.getUsbPort).toHaveBeenCalledTimes(1);
        expect(paces()).toEqual([5_000]);
        fire();
        expect(mock.hw.getUsbPort).toHaveBeenCalledTimes(2);
        // A new rate restarts the timer at that pace, without a read of its own
        parent.state.refreshSec = 1;
        await settle();
        expect(paces()).toEqual([1_000]);
        expect(mock.hw.getUsbPort).toHaveBeenCalledTimes(2);
        // Inactive: no timer
        parent.state.active = false;
        await settle();
        expect(paces()).toEqual([]);
        // Back: one read at once, then the pace again
        parent.state.active = true;
        await settle();
        expect(mock.hw.getUsbPort).toHaveBeenCalledTimes(3);
        expect(paces()).toEqual([1_000]);
        parent.state.shown = false;
        await settle();
        expect(paces()).toEqual([]);
    });

    it("an older read never replaces a newer one", async () => {
        let first: (v: UsbPortInfo) => void = () => undefined;
        mock.hw.getUsbPort
            .mockImplementationOnce(() => new Promise<UsbPortInfo>((r) => { first = r; }))
            .mockImplementation(async () => usbPort({ voltageMv: 4_300 }));
        const c: any = await mount(Host as any, host, { props: {}, env: { eventBus: new EventTarget() } } as any);
        app = { destroy: () => c.__owl__.app.destroy() };
        parent.state.active = false;
        await settle();
        parent.state.active = true;
        await settle();
        first(usbPort({ voltageMv: 3_900 }));
        await settle();
        expect(rows(card(0))[t("resources.usb.voltage")]).toBe("4.30 V");
    });

    it("opens the developer options, and says so when the phone does not", async () => {
        await mountCards();
        const button = host.querySelector<HTMLButtonElement>(".devres__usb-dev")!;
        expect(button.textContent!.trim()).toBe(t("resources.usb.open_dev"));
        button.click();
        await settle();
        expect(mock.hw.openDeveloperSettings).toHaveBeenCalled();
        expect(host.querySelector("[role=status]")).toBeNull();
        mock.hw.openDeveloperSettings.mockRejectedValueOnce({ code: "no_settings" });
        button.click();
        await settle();
        expect(host.querySelector("[role=status]")!.textContent!.trim()).toBe(t("resources.usb.open_dev_failed"));
    });
});
