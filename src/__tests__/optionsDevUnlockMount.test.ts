// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The suite's Owl stub renders nothing: this file mounts the row on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { EventBus, mount } from "@odoo/owl";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { OptionsDevUnlockComponent } from "../components/options/dev_unlock/options_dev_unlock_component";
import { Events } from "../constants/events";
import { StorageConstants } from "../constants/storage";
import { knownDevMode, resetDevModeSession } from "../services/options/devMode";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");

let host: HTMLElement;
let app: { destroy(): void } | null;
let bus: EventBus;

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

async function mountRow() {
    const c: any = await mount(OptionsDevUnlockComponent as any, host, { env: { eventBus: bus } } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await flush();
}

const row = () => host.querySelector<HTMLElement>("#dev-unlock");
const button = () => row()!.querySelector<HTMLButtonElement>("button")!;

async function tap(times: number) {
    for (let i = 0; i < times; i++) {
        button().click();
        await flush();
    }
}

beforeEach(() => {
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => (k === "app_lang" ? "fr" : null),
        setItem: () => {},
        removeItem: () => {},
    });
    (SecureStoragePlugin as any)._store.clear();
    resetDevModeSession();
    bus = new EventBus();
    host = document.createElement("ul");
    document.body.appendChild(host);
    app = null;
});

afterEach(() => {
    app?.destroy();
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe("developer mode unlock row", () => {
    it("is a native button titled « Activer mode dev », inside its row", async () => {
        await mountRow();
        expect(button().type).toBe("button");
        expect(button().textContent!.trim()).toBe("Activer mode dev");
        expect(row()!.querySelectorAll("button")).toHaveLength(1);
    });

    it("unlocks after ten taps, stores the flag and announces it", async () => {
        const heard = vi.fn();
        bus.addEventListener(Events.DEV_MODE_UNLOCKED, heard);
        await mountRow();
        await tap(9);
        expect(button().textContent!.trim()).toBe("1");
        expect(heard).not.toHaveBeenCalled();
        await tap(1);
        expect(heard).toHaveBeenCalledTimes(1);
        expect((SecureStoragePlugin as any)._store.get(StorageConstants.DEV_MODE_UNLOCKED_KEY)).toBe("true");
        expect(knownDevMode()).toBe(true);
        expect(button().textContent!.trim()).toBe("Activer mode dev");
    });

    it("keeps its name « Activer mode dev » while it counts down, and says the touches left", async () => {
        await mountRow();
        const status = row()!.querySelector<HTMLElement>("[role='status']")!;
        expect(button().hasAttribute("aria-label")).toBe(false);
        expect(status.textContent).toBe("");
        await tap(3);
        expect(button().textContent!.trim()).toBe("7");
        expect(button().getAttribute("aria-label")).toBe("Activer mode dev");
        expect(status.textContent).toBe("Touchers restants : 7");
        expect(status.classList.contains("sr-only")).toBe(true);
        expect(button().contains(status)).toBe(false);
    });

    it("starts the count over after a two-second pause", async () => {
        await mountRow();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        button().click();
        button().click();
        vi.advanceTimersByTime(2000);
        vi.useRealTimers();
        await flush();
        expect(row()!.textContent).toContain("Activer mode dev");
    });

    it("unlocks the session when secure storage refuses the write", async () => {
        const heard = vi.fn();
        bus.addEventListener(Events.DEV_MODE_UNLOCKED, heard);
        const set = vi.spyOn(SecureStoragePlugin, "set").mockRejectedValueOnce(new Error("refused"));
        await mountRow();
        await tap(10);
        expect(set).toHaveBeenCalledTimes(1);
        expect(heard).toHaveBeenCalledTimes(1);
        expect(knownDevMode()).toBe(true);
        set.mockRestore();
    });

    it("takes the focus when mounted under #dev-unlock, where the developer page returns", async () => {
        window.location.hash = "#dev-unlock";
        await mountRow();
        expect(document.activeElement).toBe(button());
        window.location.hash = "";
    });

    it("leaves the focus alone under any other hash", async () => {
        await mountRow();
        expect(document.activeElement).not.toBe(button());
    });

    it("never reads the stored key: the Options page decides whether it is mounted", async () => {
        const get = vi.spyOn(SecureStoragePlugin, "get");
        await mountRow();
        expect(get).not.toHaveBeenCalled();
        get.mockRestore();
    });
});

describe("device info row", () => {
    it("renders only its own row", () => {
        const source = readFileSync(resolve(SRC, "components/options/device_info/options_device_info_component.ts"), "utf8");
        const template = source.match(/static template = xml`([\s\S]*?)`;/)![1];
        expect(template.match(/<li\b/g)).toHaveLength(1);
        expect(template).toContain('<li id="device-info"');
    });
});
