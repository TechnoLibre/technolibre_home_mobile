// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the section on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));
// jsdom has no WebGL
vi.mock("../components/options/resources/gpu_renderer", () => ({ readGpuRenderer: () => "Test GPU 1" }));

import { Component, mount, useState, xml } from "@odoo/owl";
import { __clearPluginMocks, __setPluginMock } from "@capacitor/core";
import { HardwareSectionComponent } from "../components/options/resources/hardware_section_component";
import { HARDWARE_PARTS, TORCH_ROUTE } from "../components/options/resources/hardware_view";
import type { HardwarePart } from "../components/options/resources/hardware_view";
import { SECTION_IDS } from "../components/options/resources/resources_view";
import { PRESENCE_KEYS } from "../plugins/hardwarePlugin";
import { t } from "../i18n";
import {
    audioDevice,
    BATTERY_HW,
    camera,
    CAMERAS,
    CHIP,
    DISPLAY,
    makeHardwareMock,
    MEMORY,
    presences,
} from "./fixtures/hardwareMock";
import type { HardwareMock } from "./fixtures/hardwareMock";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

const OWNER = { owner: "hardware-section" };

/** The parts in the order their sections come on the page. */
const PAGE_ORDER: readonly HardwarePart[] = SECTION_IDS.filter((id): id is HardwarePart =>
    (HARDWARE_PARTS as readonly string[]).includes(id));

let mock: HardwareMock;
let host: HTMLElement;
let app: { destroy(): void } | null = null;
let parent: { state: { active: boolean; shown: boolean } };
let urls: string[];
/** `active` the next mounted Host starts with. */
let initialActive = true;

/** The parts the next mounted Host shows: all of them, in the page's order, by default. */
let shownParts: readonly HardwarePart[] = PAGE_ORDER;

/**
 * Holds one section per part the way the Ressources page does, every
 * section open: `active` and their presence change from outside.
 */
class Host extends Component {
    static template = xml`<div><t t-if="state.shown"><t t-foreach="parts" t-as="part" t-key="part">
        <HardwareSectionComponent part="part" active="state.active"/>
    </t></t></div>`;
    static components = { HardwareSectionComponent };
    state!: { active: boolean; shown: boolean };
    parts = shownParts;
    setup() {
        this.state = useState({ active: initialActive, shown: true });
        parent = this as unknown as typeof parent;
    }
}

async function mountSection(active = true, parts: readonly HardwarePart[] = PAGE_ORDER): Promise<void> {
    initialActive = active;
    shownParts = parts;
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

    // The guides open from Options › Sécurité & appareil, never from the section
    it("ends on the maker's sensors and links to no guide", async () => {
        await mountSection();
        const all = [...host.querySelectorAll<HTMLElement>(".devres__card-title")];
        expect(all[all.length - 1].textContent!.trim()).toBe(t("resources.hw.vendor_sensors"));
        const labels = [...host.querySelectorAll("button")].map((b) => b.textContent!.trim());
        for (const key of ["guide.repair.title", "guide.free_os.title"]) {
            expect(labels.some((l) => l.startsWith(t(key))), key).toBe(false);
        }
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

describe("Matériel device sheet: Puce, Mémoire, Écran, Batterie", () => {
    const GIB = 2 ** 30;

    function titles(): string[] {
        return [...host.querySelectorAll(".devres__card-title")].map((e) => e.textContent!.trim());
    }

    function hint(scope: HTMLElement, label: string): string | undefined {
        const r = [...scope.querySelectorAll<HTMLElement>(".devres__row")]
            .find((e) => e.querySelector(".devres__row-label")!.firstChild!.textContent!.trim() === label);
        return r?.querySelector(".devres__row-hint")?.textContent!.trim();
    }

    function labels(scope: HTMLElement): string[] {
        return [...scope.querySelectorAll<HTMLElement>(".devres__row-label")]
            .map((e) => e.firstChild!.textContent!.trim());
    }

    it("follows the page's order: Puce, Mémoire, Batterie, Caractéristiques, Audio, Vibreur, Lampe, Caméras", async () => {
        await mountSection();
        expect(titles().slice(0, 8)).toEqual([
            t("resources.hw.chip"),
            t("resources.hw.memory"),
            t("resources.hw.battery_hw"),
            t("resources.hw.display"),
            t("resources.hw.audio"),
            t("resources.hw.vibrator"),
            t("resources.hw.torch"),
            t("resources.hw.cameras"),
        ]);
        for (const m of ["getChip", "getMemory", "getDisplay", "getBatteryHardware"]) {
            expect(mock.hw[m]).toHaveBeenCalledTimes(1);
        }
    });

    it("each part shows its own cards and calls only what they show", async () => {
        const parts: Record<HardwarePart, { cards: string[]; calls: string[] }> = {
            chip: { cards: ["resources.hw.chip", "resources.hw.memory"], calls: ["getChip", "getMemory"] },
            battery: { cards: ["resources.hw.battery_hw"], calls: ["getBatteryHardware"] },
            display: { cards: ["resources.hw.display"], calls: ["getDisplay"] },
            audio: { cards: ["resources.hw.audio"], calls: ["listAudioDevices", "addListener", "startAudioWatch"] },
            buttons: { cards: ["resources.hw.vibrator"], calls: ["getVibrator"] },
            cameras: {
                cards: ["resources.hw.torch", "resources.hw.cameras"],
                calls: ["getTorch", "listCameras", "addListener", "startTorchWatch"],
            },
            others: { cards: ["resources.hw.presences", "resources.hw.vendor_sensors"], calls: ["getPresences"] },
        };
        expect(Object.keys(parts).sort()).toEqual([...HARDWARE_PARTS].sort());
        for (const part of HARDWARE_PARTS) {
            mock = makeHardwareMock();
            __setPluginMock("HardwarePlugin", mock.hw);
            await mountSection(true, [part]);
            expect(titles(), part).toEqual(parts[part].cards.map((key) => t(key)));
            const called = Object.entries(mock.hw).filter(([, fn]) => fn.mock.calls.length > 0).map(([name]) => name);
            expect(called.sort(), part).toEqual([...parts[part].calls].sort());
            // The unmount stops a watch asynchronously: settled here, its stop reaches this part's mock
            app!.destroy();
            app = null;
            await settle();
            host.innerHTML = "";
        }
    });

    it("Puce: commercial name and source, cores, GPU, graphics, phone and Android", async () => {
        await mountSection();
        const chip = block("resources.hw.chip");
        expect(rowValue(chip, t("resources.hw.chip.name"))).toBe("Snapdragon 835 (MSM8998)");
        expect(hint(chip, t("resources.hw.chip.name"))).toBe(t("resources.hw.chip.source.cpuinfo"));
        expect(rowValue(chip, t("resources.hw.chip.cpu")))
            .toBe("4 × 2.46 GHz Kryo 2xx Gold + 4 × 1.9 GHz Kryo 2xx Silver");
        expect(rowValue(chip, t("resources.hw.chip.gpu"))).toBe("Test GPU 1");
        expect(rowValue(chip, "OpenGL ES")).toBe("3.2");
        expect(rowValue(chip, "Vulkan")).toBe("1.1");
        expect(rowValue(chip, t("resources.hw.chip.abis"))).toBe("arm64-v8a · armeabi-v7a · armeabi");
        expect(rowValue(chip, t("resources.hw.chip.phone"))).toBe("Example Phone X1");
        expect(hint(chip, t("resources.hw.chip.phone"))).toBe(t("resources.hw.chip.codename", { name: "x1" }));
        expect(rowValue(chip, "Android")).toBe("11 (API 30)");
        expect(hint(chip, "Android")).toBe(t("resources.hw.chip.patch", { date: "2024-01-05" }));
        expect(rowValue(chip, t("resources.hw.chip.kernel"))).toBe("4.4.0");
        expect(rowValue(chip, t("resources.hw.chip.bootloader"))).toBe("x1-1.0");
    });

    it("Puce: an unknown platform stays raw; no frequency gives a core count; no Vulkan says so", async () => {
        mock.hw.getChip.mockResolvedValue({
            ...CHIP, cpuinfoHardware: null, boardPlatform: "kona", vulkan: null,
            clusters: [{ count: 8, maxKhz: null, name: null }],
        });
        await mountSection();
        const chip = block("resources.hw.chip");
        expect(rowValue(chip, t("resources.hw.chip.name"))).toBe("kona");
        expect(hint(chip, t("resources.hw.chip.name"))).toBe(t("resources.hw.chip.source.platform"));
        expect(rowValue(chip, t("resources.hw.chip.cpu"))).toBe(t("resources.hw.chip.cores", { n: 8 }));
        expect(rowValue(chip, "Vulkan")).toBe(t("resources.hw.chip.vulkan_none"));
        // No part number: the memory card claims nothing about the chip
        const memory = block("resources.hw.memory");
        expect(rowValue(memory, t("resources.hw.memory.type"))).toBe(t("resources.hw.memory.type_unknown"));
        expect(memory.querySelector(".devres__note")).toBeNull();
    });

    it("Mémoire: installed estimate, usable, type not given by Android, what the chip supports", async () => {
        await mountSection();
        const memory = block("resources.hw.memory");
        expect(rowValue(memory, t("resources.hw.memory.installed"))).toBe(`≈ ${t("resources.hw.unit.gb", { n: "4" })}`);
        expect(hint(memory, t("resources.hw.memory.installed"))).toBe(t("resources.hw.memory.installed.estimate"));
        expect(rowValue(memory, t("resources.hw.memory.usable"))).toBe(t("resources.hw.unit.gb", { n: "3.7" }));
        expect(rowValue(memory, t("resources.hw.memory.type"))).toBe("Non fourni par Android");
        expect(rowValue(memory, t("resources.hw.memory.low_ram"))).toBe(t("resources.hw.no"));
        expect(rowValue(memory, t("resources.hw.memory.heap")))
            .toBe(t("resources.hw.memory.heap_value", { normal: 256, large: 512 }));
        expect(memory.querySelector(".devres__note")!.textContent!.trim())
            .toBe("La puce Snapdragon 835 prend en charge la LPDDR4X ; le type exact dépend du téléphone.");
    });

    it("Mémoire: the advertised size has no ≈; a chip with two types names both", async () => {
        mock.hw.getMemory.mockResolvedValue({
            ...MEMORY, advertisedBytes: 8 * GIB, installedBytes: 8 * GIB, installedSource: "advertised",
        });
        mock.hw.getChip.mockResolvedValue({ ...CHIP, socManufacturer: "QTI", socModel: "SM8250" });
        await mountSection();
        const memory = block("resources.hw.memory");
        expect(rowValue(memory, t("resources.hw.memory.installed"))).toBe(t("resources.hw.unit.gb", { n: "8" }));
        expect(hint(memory, t("resources.hw.memory.installed"))).toBe(t("resources.hw.memory.installed.advertised"));
        expect(memory.querySelector(".devres__note")!.textContent).toContain("LPDDR5 ou LPDDR4X");
        expect(rowValue(block("resources.hw.chip"), t("resources.hw.chip.name"))).toBe("Snapdragon 865 / 865+ / 870 (SM8250)");
    });

    it("Mémoire: a failed chip read leaves the type row, without a chip note", async () => {
        mock.hw.getChip.mockRejectedValue(new Error("boom"));
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        await mountSection();
        expect(block("resources.hw.chip").textContent).toContain(t("resources.unavailable"));
        const memory = block("resources.hw.memory");
        expect(rowValue(memory, t("resources.hw.memory.type"))).toBe(t("resources.hw.memory.type_unknown"));
        expect(memory.querySelector(".devres__note")).toBeNull();
    });

    it("Écran: resolution, computed diagonal, density, supported rates, HDR and the panel note", async () => {
        await mountSection();
        const display = block("resources.hw.display");
        expect(rowValue(display, t("resources.hw.display.resolution"))).toBe("1440 × 2880 px");
        expect(hint(display, t("resources.hw.display.resolution"))).toBeUndefined();
        expect(rowValue(display, t("resources.hw.display.diagonal"))).toBe("≈ 6.0 po (15.2 cm)");
        expect(hint(display, t("resources.hw.display.diagonal"))).toBe(t("resources.hw.display.diagonal_hint"));
        expect(rowValue(display, t("resources.hw.display.density"))).toBe("560 dpi");
        expect(hint(display, t("resources.hw.display.density"))).toBe(t("resources.hw.display.density_hint"));
        // The current rate is a live line of Réglages, not of the read-once card
        expect(() => rowValue(display, t("resources.hw.display.refresh"))).toThrow();
        expect(rowValue(display, t("resources.hw.display.refresh_rates"))).toBe("60 · 90 Hz");
        expect(rowValue(display, "HDR")).toBe("HDR10 · HLG");
        expect(rowValue(display, t("resources.hw.display.wide_gamut"))).toBe(t("resources.hw.yes"));
        expect(rowValue(display, t("resources.hw.display.cutout"))).toBe(t("resources.hw.display.cutout_none"));
        expect(rowValue(display, t("resources.hw.display.rounded_corners"))).toBe(t("resources.unavailable"));
        expect(rowValue(display, t("resources.hw.display.orientation"))).toBe(t("resources.hw.display.orientation.portrait"));
        expect(rowValue(display, t("resources.hw.display.touch"))).toBe(t("resources.hw.display.touch.five_plus"));
        expect(display.querySelector(".devres__note")!.textContent!.trim())
            .toBe("Android ne dit pas la technologie de la dalle (OLED, LCD).");
    });

    it("Écran: an emulated size, an unbelievable density, a cutout and no HDR", async () => {
        mock.hw.getDisplay.mockResolvedValue({
            ...DISPLAY, widthPx: 1080, heightPx: 2160, diagonalIn: null, hdrTypes: [],
            cutout: { sides: ["top", "left"] }, wideColorGamut: null, roundedCorners: true,
        });
        await mountSection();
        const display = block("resources.hw.display");
        expect(rowValue(display, t("resources.hw.display.resolution"))).toBe("1440 × 2880 px");
        expect(hint(display, t("resources.hw.display.resolution")))
            .toBe(t("resources.hw.display.shown", { size: "1080 × 2160" }));
        expect(rowValue(display, t("resources.hw.display.diagonal"))).toBe(t("resources.hw.display.diagonal_unknown"));
        expect(hint(display, t("resources.hw.display.diagonal"))).toBe(t("resources.hw.display.diagonal_unknown_hint"));
        expect(rowValue(display, "HDR")).toBe(t("resources.hw.display.hdr_none"));
        expect(rowValue(display, t("resources.hw.display.cutout"))).toBe("en haut · à gauche");
        expect(rowValue(display, t("resources.hw.display.wide_gamut"))).toBe(t("resources.unavailable"));
        expect(rowValue(display, t("resources.hw.display.rounded_corners"))).toBe(t("resources.hw.yes"));
    });

    it("Batterie: the part's facts, the design capacity and the estimates marked as such", async () => {
        await mountSection();
        const battery = block("resources.hw.battery_hw");
        expect(rowValue(battery, t("resources.hw.battery_hw.technology"))).toBe("Li-ion");
        expect(rowValue(battery, t("resources.hw.battery_hw.present"))).toBe(t("resources.hw.present"));
        expect(rowValue(battery, t("resources.hw.battery_hw.health"))).toBe(t("resources.health.good"));
        expect(rowValue(battery, t("resources.hw.battery_hw.design"))).toBe("3500 mAh");
        expect(hint(battery, t("resources.hw.battery_hw.design"))).toBe(t("resources.hw.battery_hw.design_hint"));
        expect(rowValue(battery, t("resources.hw.battery_hw.estimate"))).toBe("≈ 3000 mAh");
        expect(hint(battery, t("resources.hw.battery_hw.estimate"))).toBe(t("resources.hw.battery_hw.estimate_hint"));
        expect(rowValue(battery, t("resources.hw.battery_hw.health_estimate"))).toBe("≈ 86 %");
        expect(hint(battery, t("resources.hw.battery_hw.health_estimate")))
            .toBe(t("resources.hw.battery_hw.health_estimate_hint"));
        expect(rowValue(battery, t("resources.hw.battery_hw.cycles"))).toBe(t("resources.unavailable"));
        expect(hint(battery, t("resources.hw.battery_hw.cycles"))).toBe(t("resources.hw.battery_hw.cycles_hint"));
    });

    it("Batterie: a capacity the maker left unset, a low charge, cycles on Android 14", async () => {
        mock.hw.getBatteryHardware.mockResolvedValue({
            ...BATTERY_HW, levelPct: 30, designCapacityMah: null, designCapacitySource: "not_set",
            estimatedFullMah: null, estimatedHealthPct: null, cycleCount: 412, cycleCountReadable: true,
        });
        await mountSection();
        const battery = block("resources.hw.battery_hw");
        expect(rowValue(battery, t("resources.hw.battery_hw.design"))).toBe(t("resources.hw.battery_hw.design_not_set"));
        expect(rowValue(battery, t("resources.hw.battery_hw.estimate")))
            .toBe(t("resources.hw.battery_hw.estimate_low", { pct: 50 }));
        expect(labels(battery)).not.toContain(t("resources.hw.battery_hw.health_estimate"));
        expect(rowValue(battery, t("resources.hw.battery_hw.cycles"))).toBe("412");
        expect(hint(battery, t("resources.hw.battery_hw.cycles"))).toBeUndefined();
    });

    it("Batterie: the threshold comes from native, and an absent count on Android 14 has no hint", async () => {
        mock.hw.getBatteryHardware.mockResolvedValue({
            ...BATTERY_HW, levelPct: 55, estimateMinLevelPct: 60, estimatedFullMah: null, estimatedHealthPct: null,
            cycleCount: null, cycleCountReadable: true,
        });
        await mountSection();
        const battery = block("resources.hw.battery_hw");
        expect(rowValue(battery, t("resources.hw.battery_hw.estimate")))
            .toBe(t("resources.hw.battery_hw.estimate_low", { pct: 60 }));
        expect(rowValue(battery, t("resources.hw.battery_hw.cycles"))).toBe(t("resources.unavailable"));
        expect(hint(battery, t("resources.hw.battery_hw.cycles"))).toBeUndefined();
    });

    it("Batterie: an unreadable profile and no charge counter", async () => {
        mock.hw.getBatteryHardware.mockResolvedValue({
            ...BATTERY_HW, technology: null, present: null, health: null, chargeCounterUah: null,
            designCapacityMah: null, designCapacitySource: "unreadable", estimatedFullMah: null, estimatedHealthPct: null,
        });
        await mountSection();
        const battery = block("resources.hw.battery_hw");
        expect(rowValue(battery, t("resources.hw.battery_hw.design"))).toBe(t("resources.hw.battery_hw.design_unreadable"));
        expect(rowValue(battery, t("resources.hw.battery_hw.estimate"))).toBe(t("resources.unavailable"));
        expect(rowValue(battery, t("resources.hw.battery_hw.technology"))).toBe(t("resources.unavailable"));
        expect(rowValue(battery, t("resources.hw.battery_hw.health"))).toBe(t("resources.unavailable"));
    });

    it("Relire reads the battery again; it waits while reading and a failed reread keeps the values", async () => {
        await mountSection();
        const reread = () => button(block("resources.hw.battery_hw"), t("resources.hw.battery_hw.reread"))!;
        expect(reread().disabled).toBe(false);
        let resolve!: (b: typeof BATTERY_HW) => void;
        mock.hw.getBatteryHardware.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
        reread().click();
        await settle();
        expect(reread().disabled).toBe(true);
        reread().click();
        expect(mock.hw.getBatteryHardware).toHaveBeenCalledTimes(2);
        resolve({ ...BATTERY_HW, estimatedFullMah: 3100 });
        await settle();
        expect(reread().disabled).toBe(false);
        expect(rowValue(block("resources.hw.battery_hw"), t("resources.hw.battery_hw.estimate"))).toBe("≈ 3100 mAh");

        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        mock.hw.getBatteryHardware.mockRejectedValueOnce(new Error("boom"));
        reread().click();
        await settle();
        expect(mock.hw.getBatteryHardware).toHaveBeenCalledTimes(3);
        expect(rowValue(block("resources.hw.battery_hw"), t("resources.hw.battery_hw.estimate"))).toBe("≈ 3100 mAh");
        expect(reread().disabled).toBe(false);
    });

    it("each failed read is « Non disponible » in its own card; Relire stays to try again", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        for (const m of ["getMemory", "getDisplay", "getBatteryHardware"]) mock.hw[m].mockRejectedValue(new Error("boom"));
        await mountSection();
        for (const key of ["resources.hw.memory", "resources.hw.display", "resources.hw.battery_hw"]) {
            expect(block(key).querySelector(".devres__reading")!.textContent).toBe(t("resources.unavailable"));
        }
        expect(rowValue(block("resources.hw.chip"), t("resources.hw.chip.name"))).toBe("Snapdragon 835 (MSM8998)");
        expect(button(block("resources.hw.battery_hw"), t("resources.hw.battery_hw.reread"))).toBeTruthy();
        mock.hw.getBatteryHardware.mockResolvedValue({ ...BATTERY_HW });
        button(block("resources.hw.battery_hw"), t("resources.hw.battery_hw.reread"))!.click();
        await settle();
        expect(rowValue(block("resources.hw.battery_hw"), t("resources.hw.battery_hw.technology"))).toBe("Li-ion");
    });

    it("shows « … » while reading, and no Relire before the first answer", async () => {
        const never = () => new Promise<never>(() => undefined);
        for (const m of ["getChip", "getMemory", "getDisplay", "getBatteryHardware"]) mock.hw[m].mockImplementation(never);
        await mountSection();
        for (const key of ["resources.hw.chip", "resources.hw.memory", "resources.hw.display", "resources.hw.battery_hw"]) {
            expect(block(key).querySelector(".devres__reading")!.textContent).toBe("…");
        }
        expect(button(block("resources.hw.battery_hw"), t("resources.hw.battery_hw.reread"))).toBeUndefined();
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

    it("the device-sheet cards print text only through the card's palette classes", async () => {
        await mountSection();
        const palette = [
            "devres__card-title", "devres__row-label", "devres__row-hint", "devres__row-value",
            "devres__note", "devres__reading", "devres__hw-action",
        ];
        for (const key of ["resources.hw.chip", "resources.hw.memory", "resources.hw.display", "resources.hw.battery_hw"]) {
            const walker = document.createTreeWalker(block(key), NodeFilter.SHOW_TEXT);
            for (let n = walker.nextNode(); n; n = walker.nextNode()) {
                if (!n.textContent!.trim()) continue;
                const owner = n.parentElement!.closest(palette.map((c) => `.${c}`).join(","));
                expect(owner, `unstyled text « ${n.textContent} » in ${key}`).not.toBeNull();
            }
        }
    });

    it("Relire is a 48 px target", async () => {
        const { readFileSync } = await import("node:fs");
        const { resolve, dirname } = await import("node:path");
        const { fileURLToPath } = await import("node:url");
        const scss = readFileSync(
            resolve(dirname(fileURLToPath(import.meta.url)), "../components/options/resources/hardware_section_component.scss"),
            "utf-8",
        );
        expect(scss).toMatch(/\.devres__hw-reread\s*\{[^}]*min-height:\s*48px;/);
        await mountSection();
        const reread = button(block("resources.hw.battery_hw"), t("resources.hw.battery_hw.reread"))!;
        expect(reread.classList.contains("devres__hw-reread")).toBe(true);
        expect(reread.classList.contains("devres__hw-action")).toBe(true);
    });
});
