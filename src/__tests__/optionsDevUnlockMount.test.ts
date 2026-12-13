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

async function tap(times: number) {
    for (let i = 0; i < times; i++) {
        row()!.click();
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
    it("unlocks after ten taps, stores the flag and announces it", async () => {
        const heard = vi.fn();
        bus.addEventListener(Events.DEV_MODE_UNLOCKED, heard);
        await mountRow();
        await tap(9);
        expect(row()!.textContent!.trim()).toBe("1");
        expect(heard).not.toHaveBeenCalled();
        await tap(1);
        expect(heard).toHaveBeenCalledTimes(1);
        expect((SecureStoragePlugin as any)._store.get(StorageConstants.DEV_MODE_UNLOCKED_KEY)).toBe("true");
        expect(row()).toBeNull();
    });

    it("starts the count over after a two-second pause", async () => {
        await mountRow();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        row()!.click();
        row()!.click();
        vi.advanceTimersByTime(2000);
        vi.useRealTimers();
        await flush();
        expect(row()!.textContent).toContain("Activer mode dev");
    });

    it("unlocks this visit when secure storage refuses the write", async () => {
        const heard = vi.fn();
        bus.addEventListener(Events.DEV_MODE_UNLOCKED, heard);
        const set = vi.spyOn(SecureStoragePlugin, "set").mockRejectedValueOnce(new Error("refused"));
        await mountRow();
        await tap(10);
        expect(set).toHaveBeenCalledTimes(1);
        expect(heard).toHaveBeenCalledTimes(1);
        expect(row()).toBeNull();
        set.mockRestore();
    });

    it("stays hidden once developer mode is unlocked", async () => {
        await SecureStoragePlugin.set({ key: StorageConstants.DEV_MODE_UNLOCKED_KEY, value: "true" });
        await mountRow();
        expect(row()).toBeNull();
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
