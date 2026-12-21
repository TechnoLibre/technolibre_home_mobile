// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The suite's Owl stub renders nothing: this file mounts the page on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
/** The Capacitor App listeners the page registered, by event name. */
const appListeners = vi.hoisted(() => new Map<string, () => void>());
vi.mock("@capacitor/app", () => ({
    App: {
        addListener: vi.fn(async (name: string, fn: () => void) => {
            appListeners.set(name, fn);
            return { remove: vi.fn(async () => { appListeners.delete(name); }) };
        }),
    },
}));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub"/>`;
    }
    return { HeadingComponent };
});

import { mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { OptionsTorchComponent } from "../components/options/torch/options_torch_component";
import { t } from "../i18n";
import { makeHardwareMock } from "./fixtures/hardwareMock";
import type { HardwareMock } from "./fixtures/hardwareMock";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OWNER = { owner: "torch-page" };

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

let mock: HardwareMock;
let host: HTMLElement;
let app: { destroy(): void } | null = null;

async function mountPage(): Promise<void> {
    const c: any = await mount(OptionsTorchComponent as any, host, {
        props: {},
        env: { eventBus: new EventTarget() },
    } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

async function destroyPage(): Promise<void> {
    app?.destroy();
    app = null;
    await settle();
}

async function emit(event: Record<string, unknown>): Promise<void> {
    mock.emit("torch", { cameraId: "0", level: null, ...event });
    await settle();
}

function switchButton(): HTMLButtonElement {
    const b = host.querySelector<HTMLButtonElement>(".torch__switch");
    if (!b) throw new Error("no switch");
    return b;
}

function stateText(): string {
    return host.querySelector(".torch__state")!.textContent!.trim();
}

function strength(): HTMLInputElement | null {
    return host.querySelector<HTMLInputElement>(".torch__strength");
}

function setHidden(hidden: boolean): void {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event("visibilitychange"));
}

function torchInfo(over: Record<string, unknown>): void {
    mock.hw.getTorch.mockResolvedValue({ present: true, cameraId: "0", maxLevel: null, defaultLevel: null, ...over });
}

/** setTorch calls that would switch the torch off. */
function offCalls(): unknown[] {
    return mock.hw.setTorch.mock.calls.filter(([o]) => (o as { on: boolean }).on === false);
}

beforeEach(() => {
    mock = makeHardwareMock();
    __setPluginMock("HardwarePlugin", mock.hw);
    appListeners.clear();
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    host = document.createElement("div");
    document.body.appendChild(host);
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
});

afterEach(() => {
    app?.destroy();
    app = null;
    host.remove();
    __clearPluginMocks();
    vi.restoreAllMocks();
});

describe("Outils › Lampe page", () => {
    it("uses its own watch owner (Review Focus 1)", async () => {
        await mountPage();
        expect(mock.hw.getTorch).toHaveBeenCalledTimes(1);
        expect(mock.hw.startTorchWatch).toHaveBeenCalledTimes(1);
        expect(mock.hw.startTorchWatch).toHaveBeenCalledWith(OWNER);
        expect(mock.live("torch")).toBe(1);
    });

    it("shows the real state from events", async () => {
        await mountPage();
        await emit({ state: "on" });
        expect(stateText()).toBe(t("torch.state.on"));
        expect(switchButton().textContent!.trim()).toBe(t("torch.turn_off"));
        expect(switchButton().getAttribute("aria-pressed")).toBe("true");
        expect(switchButton().classList.contains("torch__switch--on")).toBe(true);
        await emit({ state: "off" });
        expect(stateText()).toBe(t("torch.state.off"));
        expect(switchButton().textContent!.trim()).toBe(t("torch.turn_on"));
        expect(switchButton().getAttribute("aria-pressed")).toBe("false");
        expect(switchButton().classList.contains("torch__switch--on")).toBe(false);
    });

    it("a click alone does not change the shown state (Review Focus 2)", async () => {
        await mountPage();
        await emit({ state: "off" });
        switchButton().click();
        await settle();
        expect(mock.hw.setTorch).toHaveBeenCalledWith({ on: true });
        expect(stateText()).toBe(t("torch.state.off"));
        await emit({ state: "on" });
        expect(stateText()).toBe(t("torch.state.on"));
        switchButton().click();
        await settle();
        expect(mock.hw.setTorch).toHaveBeenLastCalledWith({ on: false });
        expect(stateText()).toBe(t("torch.state.on"));
    });

    it("pause then resume restarts the watch and shows the new state (Review Focus 2)", async () => {
        await mountPage();
        await emit({ state: "on" });
        appListeners.get("pause")!();
        await settle();
        expect(mock.hw.stopTorchWatch).toHaveBeenCalledWith(OWNER);
        expect(mock.live("torch")).toBe(0);
        appListeners.get("resume")!();
        await settle();
        expect(mock.hw.startTorchWatch).toHaveBeenCalledTimes(2);
        expect(mock.live("torch")).toBe(1);
        await emit({ state: "off" });
        expect(stateText()).toBe(t("torch.state.off"));

        setHidden(true);
        await settle();
        expect(mock.hw.stopTorchWatch).toHaveBeenCalledTimes(2);
        expect(mock.live("torch")).toBe(0);
        setHidden(false);
        await settle();
        expect(mock.hw.startTorchWatch).toHaveBeenCalledTimes(3);
        await emit({ state: "on" });
        expect(stateText()).toBe(t("torch.state.on"));
        expect(mock.hw.setTorch).not.toHaveBeenCalled();
    });

    it("resume while hidden does not restart the watch", async () => {
        await mountPage();
        setHidden(true);
        await settle();
        appListeners.get("pause")!();
        appListeners.get("resume")!();
        await settle();
        expect(mock.hw.startTorchWatch).toHaveBeenCalledTimes(1);
        expect(mock.live("torch")).toBe(0);
    });

    it("unavailable disables the button; a rejected switch shows the message (Review Focus 3)", async () => {
        await mountPage();
        await emit({ state: "unavailable" });
        expect(switchButton().disabled).toBe(true);
        expect(stateText()).toBe(t("torch.state.unavailable"));

        await emit({ state: "off" });
        expect(switchButton().disabled).toBe(false);
        mock.hw.setTorch.mockRejectedValueOnce({ code: "torch_unavailable" });
        switchButton().click();
        await settle();
        expect(host.textContent).toContain(t("torch.error.unavailable"));
        expect(host.querySelector(".torch__switch")).not.toBeNull();

        mock.hw.setTorch.mockRejectedValueOnce(new Error("boom"));
        switchButton().click();
        await settle();
        expect(host.textContent).toContain(t("torch.error.failed"));
        expect(host.textContent).not.toContain(t("torch.error.unavailable"));

        switchButton().click();
        await settle();
        expect(host.textContent).not.toContain(t("torch.error.failed"));
    });

    it("strength on Android 13+", async () => {
        torchInfo({ maxLevel: 5, defaultLevel: 3 });
        await mountPage();
        await emit({ state: "off" });
        const slider = strength()!;
        expect(slider.getAttribute("min")).toBe("1");
        expect(slider.getAttribute("max")).toBe("5");
        expect(slider.value).toBe("3");
        expect(host.textContent).toContain(t("torch.strength", { level: 3, max: 5 }));

        switchButton().click();
        await settle();
        expect(mock.hw.setTorch).toHaveBeenLastCalledWith({ on: true, level: 3 });

        await emit({ state: "on", level: 3 });
        slider.value = "4";
        slider.dispatchEvent(new Event("change"));
        await settle();
        expect(mock.hw.setTorch).toHaveBeenLastCalledWith({ on: true, level: 4 });

        switchButton().click();
        await settle();
        expect(mock.hw.setTorch).toHaveBeenLastCalledWith({ on: false });
    });

    it("a strength chosen while off is used by the next switch on", async () => {
        torchInfo({ maxLevel: 5, defaultLevel: 3 });
        await mountPage();
        await emit({ state: "off" });
        const slider = strength()!;
        slider.value = "2";
        slider.dispatchEvent(new Event("change"));
        await settle();
        expect(mock.hw.setTorch).not.toHaveBeenCalled();
        expect(strength()!.value).toBe("2");
        switchButton().click();
        await settle();
        expect(mock.hw.setTorch).toHaveBeenLastCalledWith({ on: true, level: 2 });
    });

    it("strength fixed: no slider, the on/off line", async () => {
        await mountPage();
        await emit({ state: "off" });
        expect(strength()).toBeNull();
        expect(host.textContent).toContain(t("torch.strength_fixed"));
    });

    it("returning to the page while on at level 2 shows 2, not defaultLevel (Review Focus 2)", async () => {
        torchInfo({ maxLevel: 5, defaultLevel: 3 });
        await mountPage();
        await emit({ state: "on", level: 2 });
        expect(strength()!.value).toBe("2");
        await destroyPage();

        // The native watch re-sends the current state and level at registration
        mock.hw.startTorchWatch.mockImplementation(async () => {
            mock.emit("torch", { cameraId: "0", state: "on", level: 2 });
        });
        await mountPage();
        expect(strength()!.value).toBe("2");
        expect(stateText()).toBe(t("torch.state.on"));

        // Strength changed outside the app
        await emit({ state: "on", level: 4 });
        expect(strength()!.value).toBe("4");
        expect(mock.hw.setTorch).not.toHaveBeenCalled();
    });

    it("no flash", async () => {
        torchInfo({ present: false, cameraId: null });
        await mountPage();
        expect(switchButton().disabled).toBe(true);
        expect(stateText()).toBe(t("torch.state.none"));
        expect(mock.hw.startTorchWatch).not.toHaveBeenCalled();
        expect(mock.hw.addListener).not.toHaveBeenCalled();
    });

    it("a failed read disables the button and starts no watch", async () => {
        mock.hw.getTorch.mockRejectedValue(new Error("boom"));
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        await mountPage();
        expect(switchButton().disabled).toBe(true);
        expect(stateText()).toBe(t("resources.unavailable"));
        expect(mock.hw.startTorchWatch).not.toHaveBeenCalled();
    });

    it("leaving the page keeps the torch on", async () => {
        await mountPage();
        await emit({ state: "on" });
        expect(host.textContent).toContain(t("torch.stays_on"));
        expect(host.textContent).toContain(t("torch.force_close"));
        await destroyPage();
        expect(mock.hw.stopTorchWatch).toHaveBeenCalledWith(OWNER);
        expect(mock.live("torch")).toBe(0);
        expect(offCalls()).toEqual([]);
        expect(appListeners.size).toBe(0);
    });

    it("web: notice and no call", async () => {
        vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
        await mountPage();
        expect(host.textContent).toContain(t("torch.native_only"));
        expect(mock.hw.getTorch).not.toHaveBeenCalled();
        expect(mock.hw.startTorchWatch).not.toHaveBeenCalled();
        expect(host.querySelector(".torch__switch")).toBeNull();
    });

    it("scss uses theme variables", () => {
        const scss = readFileSync(resolve(SRC, "components/options/torch/options_torch_component.scss"), "utf-8");
        expect(scss).not.toMatch(/#[0-9a-f]{3,8}\b/i);
        expect(scss).toContain("var(--btn-blue-color)");
        expect(scss).toContain("var(--btn-on-color-text)");
    });
});
