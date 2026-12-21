// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the card on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { Component, mount, useState, xml } from "@odoo/owl";
import { __clearPluginMocks, __setPluginMock } from "@capacitor/core";
import { ScreenSettingsComponent } from "../components/options/resources/screen_settings_component";
import {
    brightnessPct,
    fmtLux,
    fontScalePct,
    NEVER_TIMEOUT_MS,
    timeoutParts,
} from "../components/options/resources/screen_view";
import { brightnessFailure, HARDWARE_SECTION_OWNER } from "../plugins/hardwarePlugin";
import type { ScreenSettings } from "../plugins/hardwarePlugin";
import { t } from "../i18n";
import { makeHardwareMock, SCREEN } from "./fixtures/hardwareMock";
import type { HardwareMock } from "./fixtures/hardwareMock";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

const OWNER = { owner: HARDWARE_SECTION_OWNER };

let mock: HardwareMock;
let host: HTMLElement;
let app: { destroy(): void } | null = null;
let parent: { state: { active: boolean; shown: boolean } };
let initialActive = true;

/** Holds the card the way Écran does: `active` and its presence change from outside. */
class Host extends Component {
    static template = xml`<div><ScreenSettingsComponent t-if="state.shown" active="state.active"/></div>`;
    static components = { ScreenSettingsComponent };
    state!: { active: boolean; shown: boolean };
    setup() {
        this.state = useState({ active: initialActive, shown: true });
        parent = this as unknown as typeof parent;
    }
}

async function mountCard(active = true, over: Partial<ScreenSettings> = {}): Promise<void> {
    initialActive = active;
    mock.hw.getScreenSettings.mockImplementation(async () => ({ ...SCREEN, ...over }));
    const c: any = await mount(Host as any, host, { props: {}, env: { eventBus: new EventTarget() } } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

function rowValue(label: string): string {
    const r = [...host.querySelectorAll<HTMLElement>(".devres__row")]
        .find((e) => e.querySelector(".devres__row-label")!.firstChild!.textContent!.trim() === label);
    if (!r) throw new Error(`no row ${label}`);
    return r.querySelector(".devres__row-value")!.textContent!.trim();
}

function hint(label: string): string | undefined {
    const r = [...host.querySelectorAll<HTMLElement>(".devres__row")]
        .find((e) => e.querySelector(".devres__row-label")!.firstChild!.textContent!.trim() === label);
    return r?.querySelector(".devres__row-hint")?.textContent!.trim();
}

function slider(): HTMLInputElement {
    return host.querySelector<HTMLInputElement>("#devres-screen-brightness")!;
}

function autoBox(): HTMLInputElement {
    return host.querySelector<HTMLInputElement>(".devres__screen-auto input")!;
}

function note(): string {
    return host.querySelector("#devres-screen-brightness-note")!.textContent!.trim();
}

function allowButton(): HTMLButtonElement | null {
    return host.querySelector<HTMLButtonElement>(".devres__screen-allow");
}

function drag(value: number): void {
    slider().value = String(value);
    slider().dispatchEvent(new Event("input"));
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

describe("screen_view", () => {
    it("gives the brightness as a whole percentage of its scale", () => {
        expect(brightnessPct(102, 255)).toBe(40);
        expect(brightnessPct(0, 255)).toBe(0);
        expect(brightnessPct(255, 255)).toBe(100);
        expect(brightnessPct(400, 255)).toBe(100);
        expect(brightnessPct(10, 0)).toBe(0);
    });

    it("puts the timeout in seconds, minutes, hours, or never", () => {
        expect(timeoutParts(15_000)).toEqual({ unit: "s", n: "15" });
        expect(timeoutParts(60_000)).toEqual({ unit: "min", n: "1" });
        expect(timeoutParts(90_000)).toEqual({ unit: "min", n: "1.5" });
        expect(timeoutParts(1_800_000)).toEqual({ unit: "min", n: "30" });
        expect(timeoutParts(3_600_000)).toEqual({ unit: "h", n: "1" });
        expect(timeoutParts(NEVER_TIMEOUT_MS)).toEqual({ unit: "never", n: "" });
        expect(timeoutParts(2_147_483_647)).toEqual({ unit: "never", n: "" });
    });

    it("formats lux and the text size", () => {
        expect(fmtLux(3.46)).toBe("3.5");
        expect(fmtLux(320.4)).toBe("320");
        expect(fmtLux(0)).toBe("0");
        expect(fontScalePct(1.15)).toBe(115);
        expect(fontScalePct(1)).toBe(100);
    });

    it("reads a brightness rejection as a missing access or a refusal", () => {
        expect(brightnessFailure({ code: "no_permission" })).toBe("no_permission");
        expect(brightnessFailure({ code: "write_failed" })).toBe("failed");
        expect(brightnessFailure(new Error("x"))).toBe("failed");
        expect(brightnessFailure(null)).toBe("failed");
    });
});

describe("Écran › Réglages", () => {
    it("shows the settings, the slider in % and starts the watch while active", async () => {
        await mountCard();
        expect(host.querySelector(".devres__card-title")!.textContent!.trim()).toBe("Réglages");
        expect(slider().value).toBe("102");
        expect(slider().disabled).toBe(false);
        expect(slider().getAttribute("aria-valuetext")).toBe("40 %");
        expect(slider().getAttribute("aria-describedby")).toBe("devres-screen-brightness-note");
        expect(host.querySelector("label[for='devres-screen-brightness']")!.textContent!.trim()).toBe("Luminosité");
        expect(host.querySelector(".devres__screen-value")!.textContent!.trim()).toBe("40 %");
        expect(note()).toBe(t("resources.screen.scale", { value: 102, max: 255 }));
        expect(autoBox().checked).toBe(false);
        expect(allowButton()).toBeNull();
        expect(rowValue("Mise en veille")).toBe("après 30 s");
        expect(rowValue("Rotation automatique")).toBe("Activée");
        expect(rowValue("Thème sombre")).toBe("Activé");
        expect(hint("Thème sombre")).toBe("automatique, selon l'heure");
        expect(rowValue("Taille du texte")).toBe("115 %");
        expect(rowValue("Fréquence actuelle")).toBe("90 Hz");
        expect(rowValue("Lumière ambiante")).toBe("En attente d'une mesure…");
        expect(mock.hw.startScreenWatch).toHaveBeenCalledWith(OWNER);
        expect(mock.live("screenSettings")).toBe(1);
        expect(mock.live("ambientLight")).toBe(1);
    });

    it("shows the ambient light of each event and follows the settings events", async () => {
        await mountCard();
        mock.emit("ambientLight", { lux: 320.4 });
        await settle();
        expect(rowValue("Lumière ambiante")).toBe("320 lx");
        mock.emit("screenSettings", { ...SCREEN, brightness: 255, autoRotate: false, screenOffTimeoutMs: 600_000 });
        await settle();
        expect(slider().value).toBe("255");
        expect(slider().getAttribute("aria-valuetext")).toBe("100 %");
        expect(rowValue("Rotation automatique")).toBe("Désactivée");
        expect(rowValue("Mise en veille")).toBe("après 10 min");
    });

    it("says when there is no light sensor", async () => {
        await mountCard(true, { lightSensor: false });
        expect(rowValue("Lumière ambiante")).toBe("Aucun capteur de lumière");
        expect(hint("Lumière ambiante")).toBeUndefined();
    });

    it("writes the slider's level; a level moved under the automatic mode turns it off", async () => {
        await mountCard(true, { autoBrightness: true });
        expect(autoBox().checked).toBe(true);
        expect(note()).toBe(t("resources.screen.auto_note"));
        drag(200);
        await settle();
        expect(mock.hw.setScreenBrightness).toHaveBeenCalledWith({ value: 200, auto: false });
        expect(autoBox().checked).toBe(false);
        expect(host.querySelector(".devres__screen-value")!.textContent!.trim()).toBe("78 %");
        drag(150);
        await settle();
        expect(mock.hw.setScreenBrightness).toHaveBeenLastCalledWith({ value: 150 });
    });

    it("sends one write at a time and only the latest level of a drag", async () => {
        await mountCard();
        let release!: () => void;
        mock.hw.setScreenBrightness.mockImplementationOnce(() => new Promise<void>((r) => { release = r; }));
        drag(10);
        drag(20);
        drag(30);
        await settle();
        expect(mock.hw.setScreenBrightness).toHaveBeenCalledTimes(1);
        expect(mock.hw.setScreenBrightness).toHaveBeenCalledWith({ value: 10 });
        // An event of an older level while the writes run leaves the slider where the finger is
        mock.emit("screenSettings", { ...SCREEN, brightness: 10 });
        await settle();
        expect(slider().value).toBe("30");
        release();
        await settle();
        expect(mock.hw.setScreenBrightness).toHaveBeenCalledTimes(2);
        expect(mock.hw.setScreenBrightness).toHaveBeenLastCalledWith({ value: 30 });
        mock.emit("screenSettings", { ...SCREEN, brightness: 30 });
        await settle();
        expect(slider().value).toBe("30");
    });

    it("the checkbox writes the automatic mode", async () => {
        await mountCard();
        autoBox().checked = true;
        autoBox().dispatchEvent(new Event("change"));
        await settle();
        expect(mock.hw.setScreenBrightness).toHaveBeenCalledWith({ auto: true });
    });

    it("without the access: slider and checkbox disabled, the reason, and a button to the setting", async () => {
        await mountCard(true, { canWrite: false });
        expect(slider().disabled).toBe(true);
        expect(autoBox().disabled).toBe(true);
        expect(note()).toBe(t("resources.screen.write_reason"));
        expect(allowButton()!.textContent!.trim()).toBe("Autoriser la modification");
        allowButton()!.click();
        await settle();
        expect(mock.hw.openWriteSettings).toHaveBeenCalledTimes(1);
    });

    it("a settings screen that does not open says so", async () => {
        await mountCard(true, { canWrite: false });
        mock.hw.openWriteSettings.mockRejectedValueOnce({ code: "no_settings" });
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        allowButton()!.click();
        await settle();
        expect(host.querySelector("[role='status']")!.textContent!.trim()).toBe(t("resources.screen.allow_failed"));
    });

    it("a refused write shows why and goes back to the system's values", async () => {
        await mountCard();
        mock.hw.setScreenBrightness.mockRejectedValueOnce({ code: "no_permission" });
        mock.hw.getScreenSettings.mockImplementation(async () => ({ ...SCREEN, canWrite: false }));
        drag(200);
        await settle();
        expect(host.querySelector("[role='status']")!.textContent!.trim()).toBe(t("resources.screen.write_denied"));
        expect(slider().value).toBe("102");
        expect(slider().disabled).toBe(true);
        expect(allowButton()).not.toBeNull();
    });

    it("an unreadable brightness hides the slider; a failed read shows Non disponible", async () => {
        await mountCard(true, { brightness: null, autoBrightness: null });
        expect(host.querySelector("#devres-screen-brightness")).toBeNull();
        expect(host.querySelector(".devres__screen-auto")).toBeNull();
        expect(rowValue("Luminosité")).toBe(t("resources.unavailable"));
        app!.destroy();
        app = null;
        host.replaceChildren();
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        mock.hw.getScreenSettings.mockRejectedValue(new Error("read_failed"));
        mock.hw.startScreenWatch.mockClear();
        const c: any = await mount(Host as any, host, { props: {}, env: { eventBus: new EventTarget() } } as any);
        app = { destroy: () => c.__owl__.app.destroy() };
        await settle();
        expect(host.querySelector(".devres__reading")!.textContent!.trim()).toBe(t("resources.unavailable"));
        expect(mock.hw.startScreenWatch).not.toHaveBeenCalled();
    });

    it("stops the watch when inactive, reads again at the next start, and stops at unmount", async () => {
        await mountCard();
        mock.emit("ambientLight", { lux: 5 });
        await settle();
        const reads = mock.hw.getScreenSettings.mock.calls.length;
        parent.state.active = false;
        await settle();
        expect(mock.hw.stopScreenWatch).toHaveBeenCalledWith(OWNER);
        expect(mock.live("screenSettings")).toBe(0);
        expect(mock.live("ambientLight")).toBe(0);
        expect(rowValue("Lumière ambiante")).toBe("En attente d'une mesure…");
        mock.hw.getScreenSettings.mockImplementation(async () => ({ ...SCREEN, canWrite: false }));
        parent.state.active = true;
        await settle();
        expect(mock.hw.getScreenSettings.mock.calls.length).toBe(reads + 1);
        expect(slider().disabled).toBe(true);
        expect(mock.live("screenSettings")).toBe(1);
        parent.state.shown = false;
        await settle();
        expect(mock.hw.stopScreenWatch).toHaveBeenCalledTimes(2);
        expect(mock.live("screenSettings")).toBe(0);
    });

    it("mounted active, reads once: the watch's own read is the first", async () => {
        await mountCard(true);
        expect(mock.hw.getScreenSettings).toHaveBeenCalledTimes(1);
        expect(mock.hw.startScreenWatch).toHaveBeenCalledTimes(1);
    });

    it("hides the level beside the slider from TalkBack, which reads the value text", async () => {
        await mountCard();
        expect(host.querySelector("output")).toBeNull();
        const level = host.querySelector(".devres__screen-value")!;
        expect(level.getAttribute("aria-hidden")).toBe("true");
        expect(level.textContent!.trim()).toBe(slider().getAttribute("aria-valuetext"));
    });

    it("mounted inactive, reads once and starts no watch", async () => {
        await mountCard(false);
        expect(mock.hw.getScreenSettings).toHaveBeenCalledTimes(1);
        expect(mock.hw.startScreenWatch).not.toHaveBeenCalled();
        expect(slider().value).toBe("102");
    });
});
