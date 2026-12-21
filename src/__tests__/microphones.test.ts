// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the cards on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { Component, mount, useState, xml } from "@odoo/owl";
import { __clearPluginMocks, __setPluginMock } from "@capacitor/core";
import { MicrophonesComponent } from "../components/options/resources/microphones_component";
import {
    fmtDb,
    fmtLevel,
    fmtPositionCm,
    isClipping,
    meterPct,
    meterValue,
} from "../components/options/resources/mic_view";
import { MIC_PLACES, micFailure, micRefusal } from "../plugins/hardwarePlugin";
import type { MicrophonesResult } from "../plugins/hardwarePlugin";
import { t } from "../i18n";
import { makeHardwareMock, mic, mics } from "./fixtures/hardwareMock";
import type { HardwareMock } from "./fixtures/hardwareMock";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

let mock: HardwareMock;
let host: HTMLElement;
let app: { destroy(): void } | null = null;
let parent: { state: { active: boolean; shown: boolean } };
let initialActive = true;

/** Holds the cards the way Son et micros does: `active` and their presence change from outside. */
class Host extends Component {
    static template = xml`<div><MicrophonesComponent t-if="state.shown" active="state.active"/></div>`;
    static components = { MicrophonesComponent };
    state!: { active: boolean; shown: boolean };
    setup() {
        this.state = useState({ active: initialActive, shown: true });
        parent = this as unknown as typeof parent;
    }
}

async function mountCards(active = true, list: MicrophonesResult = mics()): Promise<void> {
    initialActive = active;
    mock.hw.listMicrophones.mockImplementation(async () => list);
    const c: any = await mount(Host as any, host, { props: {}, env: { eventBus: new EventTarget() } } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

function cards(): HTMLElement[] {
    return [...host.querySelectorAll<HTMLElement>(".devres__mic")];
}

function title(card: HTMLElement): string {
    return card.querySelector(".devres__card-title")!.textContent!.trim();
}

function rows(card: HTMLElement): Record<string, string> {
    const out: Record<string, string> = {};
    for (const r of card.querySelectorAll<HTMLElement>(".devres__row")) {
        out[r.querySelector(".devres__row-label")!.firstChild!.textContent!.trim()] =
            r.querySelector(".devres__row-value")!.textContent!.trim();
    }
    return out;
}

function testButton(i: number): HTMLButtonElement {
    return cards()[i].querySelector<HTMLButtonElement>(".devres__mic-test")!;
}

function meter(): HTMLElement | null {
    return host.querySelector<HTMLElement>("[role='meter']");
}

function status(i: number): string | undefined {
    return cards()[i].querySelector("[role='status']")?.textContent!.trim();
}

async function press(i: number): Promise<void> {
    testButton(i).click();
    await settle();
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

describe("mic_view, micFailure and micRefusal", () => {
    it("puts a level on the meter's -60 to 0 dB scale", () => {
        expect(meterPct(-60)).toBe(0);
        expect(meterPct(-90)).toBe(0);
        expect(meterPct(-30)).toBe(50);
        expect(meterPct(0)).toBe(100);
        expect(meterPct(3)).toBe(100);
        expect(meterPct(Number.NaN)).toBe(0);
        expect(meterValue(-32.6)).toBe(-33);
        expect(meterValue(-90)).toBe(-60);
        expect(meterValue(0.4)).toBe(0);
        expect(meterValue(Number.NaN)).toBe(-60);
    });

    it("writes levels and positions", () => {
        expect(fmtDb(-32.4)).toBe("-32 dB");
        expect(fmtDb(-0.3)).toBe("0 dB");
        expect(fmtLevel(-37.46)).toBe("-37.5");
        expect(fmtLevel(28)).toBe("28");
        expect(fmtPositionCm({ x: 0.035, y: 0.004, z: 0.005 })).toBe("3.5, 0.4, 0.5 cm");
        expect(isClipping(-0.5)).toBe(true);
        expect(isClipping(-1)).toBe(true);
        expect(isClipping(-3)).toBe(false);
    });

    it("reads a meter rejection and a refused permission", () => {
        expect(micFailure({ code: "mic_denied" })).toBe("denied");
        expect(micFailure({ code: "unknown_device" })).toBe("unknown_device");
        expect(micFailure({ code: "paused" })).toBe("paused");
        expect(micFailure({ code: "unavailable" })).toBe("unavailable");
        expect(micFailure(new Error("x"))).toBe("unavailable");
        expect(micFailure(null)).toBe("unavailable");
        // A first dialog dismissed reads "denied" too: the next test asks again
        expect(micRefusal("prompt", "denied")).toBe("denied");
        expect(micRefusal("prompt", "prompt-with-rationale")).toBe("denied");
        expect(micRefusal("prompt-with-rationale", "denied")).toBe("blocked");
        expect(micRefusal("denied", "denied")).toBe("blocked");
    });

    it("names every place, directionality and failure in both languages", async () => {
        const { translations: fr } = await import("../i18n/fr");
        const { translations: en } = await import("../i18n/en");
        const keys = [
            ...MIC_PLACES.map((p) => `resources.mic.place.${p}`),
            ...["omni", "bi_directional", "cardioid", "hyper_cardioid", "super_cardioid"]
                .map((d) => `resources.mic.directionality.${d}`),
            ...["denied", "unknown_device", "unavailable", "time_limit", "read_failed"]
                .map((f) => `resources.mic.failed.${f}`),
        ];
        for (const k of keys) {
            expect(fr[k], k).toBeTruthy();
            expect(en[k], k).toBeTruthy();
        }
    });
});

describe("Son et micros › Micros", () => {
    it("shows a card per microphone, titled with where it sits", async () => {
        await mountCards();
        expect(host.querySelector(".devres__mics > .devres__card .devres__card-title")!.textContent!.trim())
            .toBe("Micros (3)");
        expect(host.textContent).toContain(t("resources.mic.count_note"));
        expect(host.textContent).not.toContain(t("resources.mic.devices_note"));
        expect(cards().map(title)).toEqual([
            "Micro 1 · bas du téléphone", "Micro 2 · dos du téléphone", "Micro 3 · accessoire branché",
        ]);
        expect(rows(cards()[0])).toEqual({
            "Nom": "built-in mic",
            "Type": "Micro intégré",
            "Directivité": "Omnidirectionnel (capte de tous les côtés)",
            "Sensibilité": "-37.5 dBFS à 94 dB SPL",
            "Son le plus fort capté": "132.5 dB SPL",
            "Son le plus faible capté": "28 dB SPL",
            "Position (x, y, z)": "3.5, 0.4, 0.5 cm",
        });
        // What Android does not give is left out
        expect(rows(cards()[2])).toEqual({ "Nom": "headset mic", "Type": "Filaire" });
        // Each card is a group named by its title; each Tester is described by the test note
        expect(cards()[1].getAttribute("aria-labelledby")).toBe("devres-mic-1");
        expect(host.querySelector("#devres-mic-1")!.textContent!.trim()).toBe("Micro 2 · dos du téléphone");
        expect(testButton(0).textContent!.trim()).toBe("Tester");
        expect(testButton(0).getAttribute("aria-describedby")).toBe("devres-mic-test-note");
        // Each button's name carries its card's title: three « Tester » would sound alike
        for (const [i, card] of cards().entries()) {
            const ids = testButton(i).getAttribute("aria-labelledby")!.split(" ");
            const name = ids.map((id) => host.querySelector(`#${id}`)!.textContent!.trim()).join(" ");
            expect(name).toBe(`${testButton(i).textContent!.trim()} ${card.querySelector(".devres__card-title")!.textContent!.trim()}`);
        }
        expect(host.querySelector("#devres-mic-test-note")).not.toBeNull();
        expect(meter()).toBeNull();
        expect(mock.hw.startMicMeter).not.toHaveBeenCalled();
    });

    it("says when only the input list is known, and when Android gives no microphone", async () => {
        await mountCards(true, mics({ source: "devices" }));
        expect(host.textContent).toContain(t("resources.mic.devices_note"));
        app!.destroy();
        app = null;
        host.innerHTML = "";
        await mountCards(true, { microphones: [], source: "devices" });
        expect(host.textContent).toContain(t("resources.mic.none"));
        expect(host.querySelector("#devres-mic-test-note")).toBeNull();
        expect(cards()).toHaveLength(0);
    });

    it("shows Non disponible when the list cannot be read", async () => {
        mock.hw.listMicrophones.mockRejectedValue({ code: "read_failed" });
        const c: any = await mount(Host as any, host, { props: {}, env: { eventBus: new EventTarget() } } as any);
        app = { destroy: () => c.__owl__.app.destroy() };
        await settle();
        expect(host.querySelector(".devres__reading")!.textContent!.trim()).toBe(t("resources.unavailable"));
        expect(cards()).toHaveLength(0);
    });

    it("runs the meter of one microphone and shows its level in words and on the bar", async () => {
        await mountCards();
        await press(1);
        expect(mock.hw.startMicMeter).toHaveBeenCalledWith({ deviceId: 22 });
        expect(testButton(1).textContent!.trim()).toBe("Arrêter le test");
        const m = meter()!;
        expect(cards()[1].contains(m)).toBe(true);
        expect(m.getAttribute("aria-valuetext")).toBe(t("resources.mic.starting"));
        expect(m.getAttribute("aria-valuemin")).toBe("-60");
        expect(m.getAttribute("aria-valuemax")).toBe("0");
        expect(m.getAttribute("aria-label")).toBe("Niveau du micro");

        mock.emit("micLevel", { meter: 1, rmsDb: -30.2, peakDb: -12, routedDeviceId: 22 });
        await settle();
        expect(meter()!.getAttribute("aria-valuenow")).toBe("-30");
        expect(meter()!.getAttribute("aria-valuetext")).toBe("-30 dB · crête -12 dB");
        expect(host.querySelector(".devres__mic-meter-text")!.textContent!.trim()).toBe("-30 dB · crête -12 dB");
        expect(host.querySelector<HTMLElement>(".devres__mic-meter-bar")!.style.width).toBe("50%");
        expect(host.querySelector<HTMLElement>(".devres__mic-meter-peak")!.style.left).toBe("80%");
        expect(host.textContent).not.toContain(t("resources.mic.rerouted"));

        // An event of another run changes nothing
        mock.emit("micLevel", { meter: 7, rmsDb: -3, peakDb: 0, routedDeviceId: 22 });
        await settle();
        expect(meter()!.getAttribute("aria-valuenow")).toBe("-30");

        // A saturated peak is said in words
        mock.emit("micLevel", { meter: 1, rmsDb: -6, peakDb: -0.4, routedDeviceId: 22 });
        await settle();
        expect(meter()!.getAttribute("aria-valuetext")).toBe("-6 dB · crête 0 dB · saturé");

        await press(1);
        expect(mock.hw.stopMicMeter).toHaveBeenCalledTimes(1);
        expect(meter()).toBeNull();
        expect(testButton(1).textContent!.trim()).toBe("Tester");
        expect(mock.live("micLevel")).toBe(0);
        expect(mock.live("micMeterEnded")).toBe(0);
    });

    it("runs one meter at a time: testing another microphone stops the first", async () => {
        await mountCards();
        await press(0);
        await press(1);
        expect(mock.hw.startMicMeter.mock.calls).toEqual([[{ deviceId: 21 }], [{ deviceId: 22 }]]);
        expect(mock.hw.stopMicMeter).toHaveBeenCalledTimes(1);
        expect(mock.hw.stopMicMeter.mock.invocationCallOrder[0])
            .toBeLessThan(mock.hw.startMicMeter.mock.invocationCallOrder[1]);
        expect(host.querySelectorAll("[role='meter']")).toHaveLength(1);
        expect(cards()[1].contains(meter())).toBe(true);
        expect(mock.live("micLevel")).toBe(1);
    });

    it("says when Android records from another microphone than the one tested", async () => {
        await mountCards();
        await press(1);
        mock.emit("micLevel", { meter: 1, rmsDb: -40, peakDb: -30, routedDeviceId: 21 });
        await settle();
        expect(cards()[1].textContent).toContain(t("resources.mic.rerouted"));
    });

    it("tests a microphone tied to no device on the input Android picks", async () => {
        await mountCards(true, { microphones: [mic({ deviceId: null })], source: "microphones" });
        expect(cards()[0].textContent).toContain(t("resources.mic.unbound"));
        await press(0);
        expect(mock.hw.startMicMeter).toHaveBeenCalledWith({});
    });

    it("asks for the microphone at the first test, then starts", async () => {
        mock.hw.checkPermissions.mockResolvedValue({ camera: "granted", microphone: "prompt" });
        await mountCards();
        await press(0);
        expect(mock.hw.requestPermissions).toHaveBeenCalledWith({ permissions: ["microphone"] });
        expect(mock.hw.startMicMeter).toHaveBeenCalledWith({ deviceId: 21 });
    });

    it("says a refusal on the card, and points to the settings once Android no longer asks", async () => {
        mock.hw.checkPermissions.mockResolvedValue({ camera: "granted", microphone: "prompt" });
        mock.hw.requestPermissions.mockResolvedValue({ camera: "granted", microphone: "prompt-with-rationale" });
        await mountCards();
        await press(0);
        expect(status(0)).toBe(t("resources.mic.failed.denied"));
        expect(meter()).toBeNull();
        expect(testButton(0).textContent!.trim()).toBe("Tester");

        mock.hw.checkPermissions.mockResolvedValue({ camera: "granted", microphone: "prompt-with-rationale" });
        mock.hw.requestPermissions.mockResolvedValue({ camera: "granted", microphone: "denied" });
        await press(0);
        expect(status(0)).toBe(t("resources.permission_refused"));
        expect(mock.hw.startMicMeter).not.toHaveBeenCalled();
    });

    it("starts after the permission dialog, which pauses the app, once the page is active again", async () => {
        mock.hw.checkPermissions.mockResolvedValue({ camera: "granted", microphone: "prompt" });
        let answer!: (v: unknown) => void;
        mock.hw.requestPermissions.mockImplementation(() => new Promise((r) => { answer = r; }));
        await mountCards();
        testButton(0).click();
        await settle();
        parent.state.active = false;
        await settle();
        answer({ camera: "granted", microphone: "granted" });
        await settle();
        expect(mock.hw.startMicMeter).not.toHaveBeenCalled();
        parent.state.active = true;
        await settle();
        expect(mock.hw.startMicMeter).toHaveBeenCalledWith({ deviceId: 21 });
        expect(meter()).not.toBeNull();
    });

    it("ends the test when the page turns inactive, without starting again on return", async () => {
        await mountCards();
        await press(0);
        parent.state.active = false;
        await settle();
        expect(mock.hw.stopMicMeter).toHaveBeenCalledTimes(1);
        expect(meter()).toBeNull();
        parent.state.active = true;
        await settle();
        expect(mock.hw.startMicMeter).toHaveBeenCalledTimes(1);
        expect(mock.hw.listMicrophones).toHaveBeenCalledTimes(2);
        expect(testButton(0).textContent!.trim()).toBe("Tester");
    });

    it("stops the meter when the section closes", async () => {
        await mountCards();
        await press(0);
        parent.state.shown = false;
        await settle();
        expect(mock.hw.stopMicMeter).toHaveBeenCalledTimes(1);
        expect(mock.live("micLevel")).toBe(0);
    });

    it("ends the test with its reason when the meter stops by itself", async () => {
        await mountCards();
        await press(0);
        mock.emit("micMeterEnded", { meter: 1, reason: "time_limit" });
        await settle();
        expect(meter()).toBeNull();
        expect(status(0)).toBe("Test arrêté après 2 minutes.");
        // An end of another run changes nothing
        await press(0);
        mock.emit("micMeterEnded", { meter: 9, reason: "read_failed" });
        await settle();
        expect(meter()).not.toBeNull();
    });

    it("says a failed start on the card, and nothing for a start refused while paused", async () => {
        await mountCards();
        mock.hw.startMicMeter.mockRejectedValueOnce({ code: "unavailable" });
        await press(0);
        expect(status(0)).toBe(t("resources.mic.failed.unavailable"));
        expect(meter()).toBeNull();
        expect(mock.live("micLevel")).toBe(0);
        mock.hw.startMicMeter.mockRejectedValueOnce({ code: "paused" });
        await press(1);
        expect(status(1)).toBeUndefined();
        expect(meter()).toBeNull();
        // A later test runs again
        await press(1);
        expect(meter()).not.toBeNull();
    });
});
