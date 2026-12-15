// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the section on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { Component, mount, useState, xml } from "@odoo/owl";
import { __clearPluginMocks, __setPluginMock } from "@capacitor/core";
import { HardwareSectionComponent } from "../components/options/resources/hardware_section_component";
import { TORCH_ROUTE } from "../components/options/resources/hardware_view";
import { PRESENCE_KEYS } from "../plugins/hardwarePlugin";
import { t } from "../i18n";
import { audioDevice, camera, CAMERAS, makeHardwareMock, presences } from "./fixtures/hardwareMock";
import type { HardwareMock } from "./fixtures/hardwareMock";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

const OWNER = { owner: "hardware-section" };

let mock: HardwareMock;
let host: HTMLElement;
let app: { destroy(): void } | null = null;
let parent: { state: { active: boolean; shown: boolean } };
let urls: string[];
/** `active` the next mounted Host starts with. */
let initialActive = true;

/** Holds the section the way the Ressources page does: `active` and its presence change from outside. */
class Host extends Component {
    static template = xml`<div><HardwareSectionComponent t-if="state.shown" active="state.active"/></div>`;
    static components = { HardwareSectionComponent };
    state!: { active: boolean; shown: boolean };
    setup() {
        this.state = useState({ active: initialActive, shown: true });
        parent = this as unknown as typeof parent;
    }
}

async function mountSection(active = true): Promise<void> {
    initialActive = active;
    const eventBus = new EventTarget();
    eventBus.addEventListener("routernav", (e) => urls.push((e as CustomEvent).detail.url));
    const c: any = await mount(Host as any, host, { props: {}, env: { eventBus } } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

/** The block titled `key`. */
function block(key: string): HTMLElement {
    const b = [...host.querySelectorAll<HTMLElement>(".devres__card")]
        .find((e) => e.querySelector(".devres__card-title")?.textContent!.trim() === t(key));
    if (!b) throw new Error(`no block ${key}`);
    return b;
}

function cards(): HTMLElement[] {
    return [...host.querySelectorAll<HTMLElement>(".devres__camera")];
}

function previewButtons(card: HTMLElement): HTMLButtonElement[] {
    return [...card.querySelectorAll<HTMLButtonElement>("button")]
        .filter((b) => b.textContent!.trim() === t("resources.hw.preview"));
}

function button(scope: HTMLElement, label: string): HTMLButtonElement | undefined {
    return [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent!.trim() === label);
}

function testButton(): HTMLButtonElement | undefined {
    return button(block("resources.hw.vibrator"), t("resources.hw.vibrator.test"));
}

function modeSelect(): HTMLSelectElement {
    return block("resources.hw.vibrator").querySelector<HTMLSelectElement>("select")!;
}

async function chooseMode(mode: string): Promise<void> {
    const select = modeSelect();
    select.value = mode;
    select.dispatchEvent(new Event("change"));
    await settle();
}

/** A pointer, click or focus event on Tester; jsdom has no PointerEvent, a MouseEvent carries `button`. */
function press(type: string, init: { button?: number; pointerType?: string } = {}): void {
    const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button: init.button ?? 0 });
    Object.defineProperty(ev, "pointerType", { value: init.pointerType ?? "touch" });
    testButton()!.dispatchEvent(ev);
}

/** A click whose event has no pointerType, as an older WebView sends. */
function click(): void {
    testButton()!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

function key_(type: string, key: string, repeat = false): KeyboardEvent {
    return new KeyboardEvent(type, { key, repeat, bubbles: true, cancelable: true });
}

function setVisibility(state: "hidden" | "visible"): void {
    Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
}

function rowValue(scope: HTMLElement, label: string): string {
    const r = [...scope.querySelectorAll<HTMLElement>(".devres__row")]
        .find((e) => e.querySelector(".devres__row-label")!.firstChild!.textContent!.trim() === label);
    if (!r) throw new Error(`no row ${label}`);
    return r.querySelector(".devres__row-value")!.textContent!.trim();
}

beforeEach(() => {
    mock = makeHardwareMock();
    __setPluginMock("HardwarePlugin", mock.hw);
    urls = [];
    host = document.createElement("div");
    document.body.appendChild(host);
});

afterEach(() => {
    app?.destroy();
    app = null;
    host.remove();
    __clearPluginMocks();
    vi.restoreAllMocks();
    Reflect.deleteProperty(document, "visibilityState");
});

describe("Ressources › Matériel section", () => {
    it("shows one card per camera", async () => {
        await mountSection();
        const all = cards();
        expect(all).toHaveLength(2);
        expect(all[0].textContent).toContain(t("resources.hw.camera.title", { id: "0", facing: t("resources.hw.facing.back") }));
        expect(all[1].textContent).toContain(t("resources.hw.camera.title", { id: "1", facing: t("resources.hw.facing.front") }));
        expect(all[0].textContent).toContain("Caméra 0 · arrière");
        expect(all[1].textContent).toContain("Caméra 1 · avant");
        expect(all.flatMap(previewButtons)).toHaveLength(2);
        expect(all[0].textContent).toContain("12.2 MP");
        expect(all[0].textContent).toContain("4.38 mm");
        expect(all[0].textContent).toContain("f/1.8");
        expect(all[0].textContent).toContain("65°");
    });

    it("a depth camera carries the depth row and no Aperçu; without one, the no-depth note (Review Focus 4)", async () => {
        mock.hw.listCameras.mockResolvedValue({
            cameras: [...CAMERAS, camera({ id: "2", capabilities: ["depth"], previewable: false, flash: false })],
        });
        await mountSection();
        const depth = cards()[2];
        expect(depth.textContent).toContain(t("resources.hw.depth_sensor"));
        expect(previewButtons(depth)).toHaveLength(0);
        expect(host.textContent).not.toContain(t("resources.hw.no_depth"));
        app!.destroy();
        app = null;
        host.innerHTML = "";

        mock.hw.listCameras.mockResolvedValue({ cameras: CAMERAS.map((c) => ({ ...c })) });
        await mountSection();
        const notes = [...host.querySelectorAll(".devres__note")]
            .filter((n) => n.textContent!.includes(t("resources.hw.no_depth")));
        expect(notes).toHaveLength(1);
        expect(host.textContent).not.toContain(t("resources.hw.depth_sensor"));
    });

    it("UNAVAILABLE shows a message on its card (Review Focus 4)", async () => {
        mock.hw.openCameraPreview.mockRejectedValue({ code: "UNAVAILABLE" });
        await mountSection();
        previewButtons(cards()[1])[0].click();
        await settle();
        expect(mock.hw.openCameraPreview).toHaveBeenCalledWith({
            cameraId: "1",
            labels: {
                title: t("resources.hw.camera.title", { id: "1", facing: t("resources.hw.facing.front") }),
                back: t("resources.hw.preview.back"),
            },
        });
        expect(cards()[1].textContent).toContain(t("resources.hw.preview.unavailable"));
        expect(cards()[0].textContent).not.toContain(t("resources.hw.preview.unavailable"));
    });

    it("denied then blocked: one call per click, note for blocked (Review Focus 5)", async () => {
        mock.hw.openCameraPreview
            .mockRejectedValueOnce({ code: "CAMERA_DENIED" })
            .mockRejectedValueOnce({ code: "CAMERA_BLOCKED" });
        await mountSection();
        previewButtons(cards()[0])[0].click();
        await settle();
        expect(cards()[0].textContent).toContain(t("resources.hw.preview.denied"));
        expect(mock.hw.openCameraPreview).toHaveBeenCalledTimes(1);

        previewButtons(cards()[0])[0].click();
        await settle();
        expect(cards()[0].textContent).toContain(t("resources.permission_refused"));
        expect(cards()[0].textContent).not.toContain(t("resources.hw.preview.denied"));
        expect(mock.hw.openCameraPreview).toHaveBeenCalledTimes(2);
        await settle();
        expect(mock.hw.openCameraPreview).toHaveBeenCalledTimes(2);
    });

    it("the torch row follows the torch events and opens the torch page", async () => {
        await mountSection();
        const torch = block("resources.hw.torch");
        mock.emit("torch", { cameraId: "0", state: "on", level: null });
        await settle();
        expect(block("resources.hw.torch").textContent).toContain(t("resources.hw.torch.on"));
        mock.emit("torch", { cameraId: "0", state: "unavailable", level: null });
        await settle();
        expect(block("resources.hw.torch").textContent).toContain(t("resources.hw.torch.unavailable"));
        button(torch, t("resources.hw.torch.open"))!.click();
        expect(urls).toEqual([TORCH_ROUTE]);
    });

    it("a phone without a torch says so and never watches it", async () => {
        mock.hw.getTorch.mockResolvedValue({ present: false, cameraId: null, maxLevel: null, defaultLevel: null });
        await mountSection();
        expect(block("resources.hw.torch").textContent).toContain(t("resources.hw.torch.none"));
        expect(mock.hw.startTorchWatch).not.toHaveBeenCalled();
    });

    it("watches with its owner, stops on inactive and unmount", async () => {
        await mountSection();
        expect(mock.hw.startTorchWatch).toHaveBeenCalledWith(OWNER);
        expect(mock.hw.startAudioWatch).toHaveBeenCalledWith(OWNER);
        expect(mock.live("torch")).toBe(1);
        expect(mock.live("audioDevices")).toBe(1);

        parent.state.active = false;
        await settle();
        expect(mock.hw.stopTorchWatch).toHaveBeenCalledWith(OWNER);
        expect(mock.hw.stopAudioWatch).toHaveBeenCalledWith(OWNER);
        expect(mock.live("torch") + mock.live("audioDevices")).toBe(0);

        parent.state.active = true;
        await settle();
        expect(mock.hw.startTorchWatch).toHaveBeenCalledTimes(2);
        expect(mock.live("torch")).toBe(1);

        parent.state.shown = false;
        await settle();
        expect(mock.hw.stopTorchWatch).toHaveBeenCalledTimes(2);
        expect(mock.hw.stopAudioWatch).toHaveBeenCalledTimes(2);
        expect(mock.live("torch") + mock.live("audioDevices")).toBe(0);
    });

    it("mounted inactive starts no watch until active", async () => {
        await mountSection(false);
        expect(mock.hw.startTorchWatch).not.toHaveBeenCalled();
        expect(mock.hw.startAudioWatch).not.toHaveBeenCalled();
        expect(cards()).toHaveLength(2);
        parent.state.active = true;
        await settle();
        expect(mock.hw.startTorchWatch).toHaveBeenCalledWith(OWNER);
        expect(mock.hw.startAudioWatch).toHaveBeenCalledWith(OWNER);
    });

    it("tests the vibrator at the chosen amplitude, or plain without amplitude control", async () => {
        await mountSection();
        let vib = block("resources.hw.vibrator");
        const slider = vib.querySelector<HTMLInputElement>('input[type="range"]')!;
        expect(slider).toBeTruthy();
        expect(slider.min).toBe("1");
        expect(slider.max).toBe("255");
        expect(slider.value).toBe("255");
        await chooseMode("pulse");
        testButton()!.click();
        await settle();
        expect(mock.hw.vibrate).toHaveBeenLastCalledWith({ ms: 300, amplitude: 255 });

        slider.value = "40";
        slider.dispatchEvent(new Event("input"));
        await settle();
        testButton()!.click();
        await settle();
        expect(mock.hw.vibrate).toHaveBeenLastCalledWith({ ms: 300, amplitude: 40 });
        await chooseMode("pattern");
        testButton()!.click();
        await settle();
        expect(mock.hw.vibratePattern).toHaveBeenLastCalledWith({ amplitude: 40 });
        await chooseMode("hold");
        press("pointerdown");
        expect(mock.hw.startVibration).toHaveBeenLastCalledWith({ amplitude: 40 });
        press("pointerup");
        app!.destroy();
        app = null;
        host.innerHTML = "";

        mock.hw.getVibrator.mockResolvedValue({ present: true, amplitudeControl: false, count: null, effects: null });
        await mountSection();
        vib = block("resources.hw.vibrator");
        expect(vib.querySelector('input[type="range"]')).toBeNull();
        press("pointerdown");
        expect(mock.hw.startVibration).toHaveBeenLastCalledWith({});
        press("pointerup");
        await chooseMode("pulse");
        testButton()!.click();
        await settle();
        expect(mock.hw.vibrate).toHaveBeenLastCalledWith({ ms: 300 });
        await chooseMode("pattern");
        testButton()!.click();
        await settle();
        expect(mock.hw.vibratePattern).toHaveBeenLastCalledWith({});
        app!.destroy();
        app = null;
        host.innerHTML = "";

        mock.hw.getVibrator.mockResolvedValue({ present: false, amplitudeControl: false, count: null, effects: null });
        await mountSection();
        expect(testButton()).toBeUndefined();
        expect(block("resources.hw.vibrator").querySelector("select")).toBeNull();
    });

    it("offers the three modes, Maintenir first and chosen, with the mode's note", async () => {
        await mountSection();
        const select = modeSelect();
        expect([...select.options].map((o) => o.value)).toEqual(["hold", "pulse", "pattern"]);
        expect([...select.options].map((o) => o.textContent!.trim())).toEqual(["Maintenir", "Impulsion", "Motif"]);
        expect(select.value).toBe("hold");
        expect(block("resources.hw.vibrator").textContent).toContain(t("resources.hw.vibrator.mode.hold.hint"));
        await chooseMode("pattern");
        expect(block("resources.hw.vibrator").textContent).toContain(t("resources.hw.vibrator.mode.pattern.hint"));
        expect(block("resources.hw.vibrator").textContent).not.toContain(t("resources.hw.vibrator.mode.hold.hint"));
    });

    it("Maintenir: the click that ends a press plays nothing more", async () => {
        await mountSection();
        press("pointerdown");
        press("pointerup");
        press("click");
        await settle();
        // A WebView click without pointerType: the pointerdown before it marks it
        press("pointerdown");
        press("pointerup");
        click();
        await settle();
        expect(mock.hw.startVibration).toHaveBeenCalledTimes(2);
        expect(mock.hw.vibrate).not.toHaveBeenCalled();
        expect(mock.hw.vibratePattern).not.toHaveBeenCalled();
    });

    it("Maintenir: a click with no press before it, as a screen reader sends, plays one pulse", async () => {
        await mountSection();
        press("click", { pointerType: "" });
        await settle();
        expect(mock.hw.vibrate).toHaveBeenLastCalledWith({ ms: 300, amplitude: 255 });
        click();
        await settle();
        expect(mock.hw.vibrate).toHaveBeenCalledTimes(2);
        // A cancelled press gets no click: the next activation still pulses
        press("pointerdown");
        press("pointercancel");
        click();
        await settle();
        expect(mock.hw.vibrate).toHaveBeenCalledTimes(3);
        expect(mock.hw.startVibration).toHaveBeenCalledTimes(1);
        expect(mock.hw.stopVibration).toHaveBeenCalledTimes(1);
    });

    it("Tester is described by the mode's note", async () => {
        await mountSection();
        const id = testButton()!.getAttribute("aria-describedby")!;
        expect(id).toBeTruthy();
        expect(document.getElementById(id)!.textContent).toBe(t("resources.hw.vibrator.mode.hold.hint"));
        await chooseMode("pulse");
        expect(document.getElementById(id)!.textContent).toBe(t("resources.hw.vibrator.mode.pulse.hint"));
    });

    for (const end of ["pointerup", "pointercancel", "pointerleave", "lostpointercapture", "blur"]) {
        it(`Maintenir vibrates from pointerdown until ${end}, one start and one stop`, async () => {
            await mountSection();
            press("pointerdown");
            press("pointerdown");
            expect(mock.hw.startVibration).toHaveBeenCalledTimes(1);
            expect(mock.hw.stopVibration).not.toHaveBeenCalled();
            press(end);
            expect(mock.hw.stopVibration).toHaveBeenCalledTimes(1);
            press("pointerup");
            press("pointerleave");
            expect(mock.hw.stopVibration).toHaveBeenCalledTimes(1);
        });
    }

    it("Maintenir starts on the primary mouse button only", async () => {
        await mountSection();
        press("pointerdown", { button: 2, pointerType: "mouse" });
        expect(mock.hw.startVibration).not.toHaveBeenCalled();
        press("pointerdown", { button: 0, pointerType: "mouse" });
        expect(mock.hw.startVibration).toHaveBeenCalledTimes(1);
    });

    it("a release with nothing started sends no stop", async () => {
        await mountSection();
        for (const end of ["pointerup", "pointercancel", "pointerleave", "lostpointercapture", "blur"]) press(end);
        await chooseMode("pulse");
        press("pointerdown");
        press("pointerup");
        expect(mock.hw.startVibration).not.toHaveBeenCalled();
        expect(mock.hw.stopVibration).not.toHaveBeenCalled();
    });

    it("Maintenir follows Space and Enter held down, ignoring the key repeat", async () => {
        await mountSection();
        for (const key of [" ", "Enter"]) {
            mock.hw.startVibration.mockClear();
            mock.hw.stopVibration.mockClear();
            const down = key_("keydown", key);
            testButton()!.dispatchEvent(down);
            expect(down.defaultPrevented).toBe(true);
            testButton()!.dispatchEvent(key_("keydown", key, true));
            expect(mock.hw.startVibration).toHaveBeenCalledTimes(1);
            testButton()!.dispatchEvent(key_("keyup", key));
            expect(mock.hw.stopVibration).toHaveBeenCalledTimes(1);
        }
        testButton()!.dispatchEvent(key_("keydown", "a"));
        expect(mock.hw.startVibration).toHaveBeenCalledTimes(1);
    });

    it("Impulsion and Motif leave the keys to the button's own click", async () => {
        await mountSection();
        await chooseMode("pulse");
        const down = key_("keydown", "Enter");
        testButton()!.dispatchEvent(down);
        expect(down.defaultPrevented).toBe(false);
        expect(mock.hw.startVibration).not.toHaveBeenCalled();
    });

    it("the hidden document, the inactive page, a mode change and the unmount end a hold", async () => {
        await mountSection();
        press("pointerdown");
        setVisibility("hidden");
        expect(mock.hw.stopVibration).toHaveBeenCalledTimes(1);
        setVisibility("visible");

        press("pointerdown");
        parent.state.active = false;
        await settle();
        expect(mock.hw.stopVibration).toHaveBeenCalledTimes(2);
        parent.state.active = true;
        await settle();

        press("pointerdown");
        await chooseMode("pulse");
        expect(mock.hw.stopVibration).toHaveBeenCalledTimes(3);
        await chooseMode("hold");

        press("pointerdown");
        parent.state.shown = false;
        await settle();
        expect(mock.hw.stopVibration).toHaveBeenCalledTimes(4);
        setVisibility("hidden");
        expect(mock.hw.stopVibration).toHaveBeenCalledTimes(4);
        setVisibility("visible");
        expect(mock.hw.startVibration).toHaveBeenCalledTimes(4);
    });

    it("a failed start lets the next press start again", async () => {
        mock.hw.startVibration.mockRejectedValueOnce({ code: "no_vibrator" });
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        await mountSection();
        press("pointerdown");
        await settle();
        press("pointerdown");
        expect(mock.hw.startVibration).toHaveBeenCalledTimes(2);
    });

    it("the long press opens no context menu and selects nothing", async () => {
        await mountSection();
        const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        testButton()!.dispatchEvent(menu);
        expect(menu.defaultPrevented).toBe(true);
        expect(testButton()!.classList.contains("devres__hw-press")).toBe(true);
        expect(testButton()!.classList.contains("devres__hw-press--hold")).toBe(true);
        await chooseMode("pulse");
        expect(testButton()!.classList.contains("devres__hw-press")).toBe(true);
        expect(testButton()!.classList.contains("devres__hw-press--hold")).toBe(false);
        const { readFileSync } = await import("node:fs");
        const { resolve, dirname } = await import("node:path");
        const { fileURLToPath } = await import("node:url");
        const scss = readFileSync(
            resolve(dirname(fileURLToPath(import.meta.url)), "../components/options/resources/hardware_section_component.scss"),
            "utf-8",
        );
        const ruleBody = (selector: string): string => {
            const rule = scss.slice(scss.indexOf(selector + " {"));
            return rule.slice(0, rule.indexOf("}"));
        };
        const body = ruleBody(".devres__hw-press");
        expect(body).toContain("user-select: none;");
        expect(body).toContain("-webkit-user-select: none;");
        expect(body).toContain("-webkit-touch-callout: none;");
        expect(body).not.toContain("touch-action");
        expect(ruleBody(".devres__hw-press--hold")).toContain("touch-action: none;");
    });

    it("the audio list is live", async () => {
        await mountSection();
        const audio = () => block("resources.hw.audio");
        expect(audio().textContent).toContain(t("resources.hw.audio.kind.speaker"));
        expect(audio().textContent).toContain("Phone X1");
        expect(audio().textContent).toContain("44.1 · 48 kHz");
        expect(audio().textContent).not.toContain(t("resources.hw.audio.kind.wired"));
        mock.emit("audioDevices", {
            devices: [
                audioDevice(),
                audioDevice({ id: 9, kind: "wired", type: 3, productName: "Headset Z", input: true, output: true }),
            ],
        });
        await settle();
        expect(audio().textContent).toContain(t("resources.hw.audio.kind.wired"));
        expect(rowValue(audio(), t("resources.hw.audio.kind.wired"))).toContain(t("resources.hw.audio.dir.both"));
        expect(audio().textContent).toContain(t("resources.hw.audio.low_latency"));
    });

    it("lists the presences and the vendor sensors", async () => {
        mock.hw.getPresences.mockResolvedValue(
            presences([{ name: "Squeeze X", vendor: "Acme", typeName: "com.example.sensor.squeeze" }]),
        );
        await mountSection();
        const rows = [...block("resources.hw.presences").querySelectorAll(".devres__row")];
        expect(rows).toHaveLength(PRESENCE_KEYS.length);
        expect(rows).toHaveLength(11);
        const values = rows.map((r) => r.querySelector(".devres__row-value")!.textContent!.trim());
        expect(values[0]).toBe(t("resources.hw.present"));
        expect(values[1]).toBe(t("resources.hw.absent"));
        expect(block("resources.hw.presences").textContent).toContain(t("resources.hw.presence.nfc_hint"));
        const vendor = block("resources.hw.vendor_sensors");
        expect(vendor.textContent).toContain("Squeeze X");
        expect(vendor.textContent).toContain("Acme");
        app!.destroy();
        app = null;
        host.innerHTML = "";

        mock.hw.getPresences.mockResolvedValue(presences([]));
        await mountSection();
        expect(block("resources.hw.vendor_sensors").textContent).toContain(t("resources.hw.vendor_none"));
    });

    it("a failed read is « Non disponible » in its block only", async () => {
        mock.hw.listCameras.mockRejectedValue(new Error("boom"));
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        await mountSection();
        expect(block("resources.hw.cameras").textContent).toContain(t("resources.unavailable"));
        expect(cards()).toHaveLength(0);
        expect(testButton()).toBeTruthy();
        expect(host.textContent).not.toContain(t("resources.hw.no_depth"));
    });
});

describe("Matériel section style", () => {
    it("uses the theme variables, no fixed colour", async () => {
        const { readFileSync } = await import("node:fs");
        const { resolve, dirname } = await import("node:path");
        const { fileURLToPath } = await import("node:url");
        const scss = readFileSync(
            resolve(dirname(fileURLToPath(import.meta.url)), "../components/options/resources/hardware_section_component.scss"),
            "utf-8",
        );
        expect(scss).not.toMatch(/#[0-9a-f]{3,8}\b/i);
        // .devres__card stays dark in every theme: a theme text or border
        // colour turns near-black (light themes) on it. jsdom computes no
        // colour, so the rule is checked on the source.
        expect(scss).not.toMatch(/var\(--text/);
        expect(scss).not.toMatch(/var\(--section-border-color/);
    });

    it("its own text carries the card's palette classes", async () => {
        await mountSection();
        for (const title of host.querySelectorAll(".devres__camera-title")) {
            expect(title.classList.contains("devres__row-value")).toBe(true);
        }
        expect(host.querySelectorAll(".devres__camera-title")).toHaveLength(2);
        const amp = block("resources.hw.vibrator").querySelector(".devres__hw-amplitude")!;
        expect(amp.querySelector(".devres__row-label")!.textContent!.trim()).toBe(t("resources.hw.vibrator.amplitude"));
        expect(amp.querySelector(".devres__hw-amplitude-value")!.classList.contains("devres__row-value")).toBe(true);
    });
});
