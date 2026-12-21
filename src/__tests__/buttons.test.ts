// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the cards on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

const backButton = vi.hoisted(() => ({
    listeners: [] as Array<() => void>,
    removed: 0,
}));

vi.mock("@capacitor/app", () => ({
    App: {
        addListener: vi.fn(async (name: string, fn: () => void) => {
            if (name !== "backButton") throw new Error(`unexpected ${name}`);
            backButton.listeners.push(fn);
            return {
                remove: vi.fn(async () => {
                    backButton.listeners = backButton.listeners.filter((l) => l !== fn);
                    backButton.removed++;
                }),
            };
        }),
    },
}));

import { Component, mount, useState, xml } from "@odoo/owl";
import { __clearPluginMocks, __setPluginMock } from "@capacitor/core";
import { ButtonsComponent } from "../components/options/resources/buttons_component";
import {
    ALWAYS_TESTED,
    NO_PRESS,
    absentKeys,
    baseTiles,
    gridTiles,
    presentKeys,
    pressed,
    released,
    seenCount,
    tapped,
    tileCode,
    tileOf,
} from "../components/options/resources/buttons_view";
import { BUTTON_KEYS, INPUT_SOURCES } from "../plugins/hardwarePlugin";
import type { ButtonKey, ButtonsResult } from "../plugins/hardwarePlugin";
import { isBackBlocked } from "../js/backGuard";
import { t } from "../i18n";
import { buttons, makeHardwareMock } from "./fixtures/hardwareMock";
import type { HardwareMock } from "./fixtures/hardwareMock";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

let mock: HardwareMock;
let host: HTMLElement;
let app: { destroy(): void } | null = null;
let parent: { state: { active: boolean; shown: boolean } };

/** Holds the cards the way Boutons et vibreur does: `active` and their presence change from outside. */
class Host extends Component {
    static template = xml`<div><ButtonsComponent t-if="state.shown" active="state.active"/></div>`;
    static components = { ButtonsComponent };
    state!: { active: boolean; shown: boolean };
    setup() {
        this.state = useState({ active: true, shown: true });
        parent = this as unknown as typeof parent;
    }
}

async function mountCards(info: ButtonsResult = buttons()): Promise<void> {
    mock.hw.getButtons.mockImplementation(async () => info);
    const c: any = await mount(Host as any, host, { props: {}, env: { eventBus: new EventTarget() } } as any);
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

function keyCard(): HTMLElement {
    return host.querySelector<HTMLElement>(".devres__buttons > .devres__card")!;
}

function rows(el: HTMLElement): Record<string, string> {
    const out: Record<string, string> = {};
    for (const r of el.querySelectorAll<HTMLElement>(".devres__row")) {
        out[r.querySelector(".devres__row-label")!.firstChild!.textContent!.trim()] =
            r.querySelector(".devres__row-value")!.textContent!.trim();
    }
    return out;
}

function ownRows(el: HTMLElement): Record<string, string> {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelector("details")?.remove();
    return rows(copy);
}

function toggle(): HTMLButtonElement {
    return host.querySelector<HTMLButtonElement>(".devres__key-toggle")!;
}

function reset(): HTMLButtonElement {
    return host.querySelector<HTMLButtonElement>(".devres__key-reset")!;
}

/** Each tile: its name and its state in words. */
function tiles(): Array<[string, string]> {
    return [...host.querySelectorAll<HTMLElement>(".devres__key")].map((li) => [
        li.querySelector(".devres__key-name")!.textContent!.trim(),
        li.querySelector(".devres__key-state")!.textContent!.trim(),
    ]);
}

function tile(id: string): HTMLElement {
    return host.querySelector<HTMLElement>(`.devres__key[data-key='${id}']`)!;
}

function last(): string {
    return host.querySelector(".devres__key-last")!.textContent!.trim();
}

function score(): string {
    return host.querySelector(".devres__key-score")!.textContent!.trim();
}

async function click(b: HTMLButtonElement): Promise<void> {
    b.click();
    await settle();
}

async function key(code: number, k: ButtonKey | null, action: "down" | "up", repeat = 0, test = 1): Promise<void> {
    mock.emit("keyPress", { test, keyCode: code, key: k, action, repeat });
    await settle();
}

beforeEach(() => {
    mock = makeHardwareMock();
    __setPluginMock("HardwarePlugin", mock.hw);
    backButton.listeners = [];
    backButton.removed = 0;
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

describe("buttons_view", () => {
    const keys = buttons().keys;

    it("lists the keys present and absent, a key unanswered in neither", () => {
        expect(presentKeys(keys)).toEqual(["volume_up", "volume_down", "power"]);
        expect(absentKeys(keys)).toHaveLength(BUTTON_KEYS.length - 3);
        const unanswered = { ...keys, camera: null } as ButtonsResult["keys"];
        expect(absentKeys(unanswered)).not.toContain("camera");
        expect(presentKeys(unanswered)).not.toContain("camera");
        expect(presentKeys(null)).toEqual([]);
        expect(absentKeys(null)).toEqual([]);
    });

    it("builds the grid from the keys present, the power key and Back, then the keys pressed", () => {
        expect(baseTiles(keys)).toEqual(["volume_up", "volume_down", "power", "back"]);
        expect(baseTiles(null)).toEqual([...ALWAYS_TESTED]);
        expect(gridTiles(["power", "back"], ["volume_up", "code_1082", "power", "code_1082"]))
            .toEqual(["power", "back", "volume_up", "code_1082"]);
        expect(tileOf("volume_up", 24)).toBe("volume_up");
        expect(tileOf(null, 1082)).toBe("code_1082");
        expect(tileCode("code_1082")).toBe(1082);
        expect(tileCode("volume_up")).toBeNull();
    });

    it("counts a press at its down, not at its repeats, and releases it at its up", () => {
        let p = pressed(undefined, "down", 0);
        expect(p).toEqual({ count: 1, down: true, held: false });
        p = pressed(p, "down", 1);
        expect(p).toEqual({ count: 1, down: true, held: true });
        p = pressed(p, "up", 0);
        expect(p).toEqual({ count: 1, down: false, held: false });
        // A key held when the test started counts once
        expect(pressed(undefined, "down", 4)).toEqual({ count: 1, down: true, held: true });
        // A down while down without a repeat: its up was missed, a new press
        expect(pressed({ count: 1, down: true, held: false }, "down", 0).count).toBe(2);
        expect(tapped(undefined)).toEqual({ count: 1, down: false, held: false });
        expect(tapped({ count: 2, down: true, held: true })).toEqual({ count: 3, down: false, held: false });
        expect(NO_PRESS.count).toBe(0);
    });

    it("counts the tiles tried and releases every key", () => {
        const presses = { power: { count: 2, down: false, held: false }, volume_up: { count: 1, down: true, held: true } };
        expect(seenCount(["volume_up", "volume_down", "power"], presses)).toBe(2);
        expect(released(presses).volume_up).toEqual({ count: 1, down: false, held: false });
    });

    it("names every key, source, keyboard and failure in both languages", async () => {
        const { translations: fr } = await import("../i18n/fr");
        const { translations: en } = await import("../i18n/en");
        const keysI18n = [
            ...BUTTON_KEYS.map((k) => `resources.buttons.key.${k}`),
            ...INPUT_SOURCES.map((s) => `resources.buttons.source.${s}`),
            ...["none", "non_alphabetic", "alphabetic"].map((k) => `resources.buttons.keyboard.${k}`),
            ...["unavailable", "time_limit"].map((f) => `resources.buttons.failed.${f}`),
            "resources.buttons.last_power_off", "resources.buttons.last_power_on",
        ];
        for (const k of keysI18n) {
            expect(fr[k], k).toBeTruthy();
            expect(en[k], k).toBeTruthy();
        }
    });
});

describe("Boutons et vibreur › Boutons", () => {
    it("says which keys the phone has and lists its input devices folded", async () => {
        await mountCards();
        expect(keyCard().querySelector(".devres__card-title")!.textContent!.trim()).toBe("Boutons du téléphone");
        const own = ownRows(keyCard());
        expect(own["Touches détectées"]).toBe("Volume +, Volume −, Marche");
        expect(own["Non détectées"]).toContain("Appareil photo");
        expect(own["Non détectées"]).not.toContain("Volume +");
        // The key lists sit under their label, left-aligned; a one-word value stays beside it
        const stacked = [...keyCard().querySelectorAll(".devres__row--stack .devres__row-label")]
            .map((l) => l.firstChild!.textContent!.trim());
        expect(stacked).toEqual(["Touches détectées", "Non détectées", "Boutons", "Boutons"]);
        const details = keyCard().querySelector("details")!;
        expect(details.open).toBe(false);
        expect(details.querySelector("summary")!.textContent!.trim()).toBe("Périphériques d'entrée (3)");
        const devices = [...details.querySelectorAll<HTMLElement>(".devres__buttons-device")];
        expect(devices.map((d) => d.querySelector(".devres__camera-title")!.textContent!.trim()))
            .toEqual(["x1-pwrkey", "x1-keys", "x1-touch"]);
        expect(devices[1].getAttribute("aria-labelledby")).toBe("devres-input-1");
        expect(rows(devices[1])).toEqual({
            "Type": "Touches",
            "Boutons": "Volume +, Volume −",
            "Clavier": "Touches sans lettres",
            "Branchement": "Intégré au téléphone",
        });
        expect(rows(devices[2])["Boutons"]).toBe("Aucun de la liste");
        expect(mock.hw.startKeyTest).not.toHaveBeenCalled();
    });

    it("leaves out what Android does not give", async () => {
        const info = buttons({
            devices: [{ id: 9, name: "", keyboardType: null, sources: [], keys: [], external: null }],
        });
        info.keys = Object.fromEntries(BUTTON_KEYS.map((k) => [k, null])) as ButtonsResult["keys"];
        await mountCards(info);
        expect(ownRows(keyCard())).toEqual({ "Touches détectées": t("resources.unavailable") });
        const device = keyCard().querySelector<HTMLElement>(".devres__buttons-device")!;
        expect(device.querySelector(".devres__camera-title")!.textContent!.trim()).toBe("Périphérique 9");
        expect(rows(device)).toEqual({ "Type": "Non précisé", "Boutons": "Aucun de la liste" });
        // The grid still holds the power key and Back
        expect(tiles().map(([n]) => n)).toEqual(["Marche", "Retour"]);
    });

    it("shows Non disponible when the keys cannot be read, and reads again when active", async () => {
        mock.hw.getButtons.mockRejectedValue({ code: "read_failed" });
        const c: any = await mount(Host as any, host, { props: {}, env: { eventBus: new EventTarget() } } as any);
        app = { destroy: () => c.__owl__.app.destroy() };
        await settle();
        expect(keyCard().querySelector(".devres__reading")!.textContent!.trim()).toBe(t("resources.unavailable"));
        mock.hw.getButtons.mockImplementation(async () => buttons());
        parent.state.active = false;
        await settle();
        parent.state.active = true;
        await settle();
        expect(mock.hw.getButtons).toHaveBeenCalledTimes(2);
        expect(ownRows(keyCard())["Touches détectées"]).toBe("Volume +, Volume −, Marche");
    });

    it("lights a tile when its key is pressed, says it in words and counts it", async () => {
        await mountCards();
        expect(tiles()).toEqual([
            ["Volume +", "pas encore appuyé"],
            ["Volume −", "pas encore appuyé"],
            ["Marche", "pas encore appuyé"],
            ["Retour", "pas encore appuyé"],
        ]);
        expect(score()).toBe("Boutons essayés : 0 sur 4");
        expect(reset().disabled).toBe(true);
        await click(toggle());
        expect(mock.hw.startKeyTest).toHaveBeenCalledTimes(1);
        expect(toggle().textContent!.trim()).toBe("Arrêter le test");

        await key(24, "volume_up", "down");
        expect(tile("volume_up").classList.contains("devres__key--down")).toBe(true);
        expect(tiles()[0]).toEqual(["Volume +", "enfoncé"]);
        await key(24, "volume_up", "down", 1);
        expect(tiles()[0]).toEqual(["Volume +", "maintenu enfoncé"]);
        await key(24, "volume_up", "up");
        expect(tile("volume_up").classList.contains("devres__key--seen")).toBe(true);
        expect(tile("volume_up").classList.contains("devres__key--down")).toBe(false);
        expect(tiles()[0]).toEqual(["Volume +", "appuyé ✓ · 1 fois"]);
        expect(last()).toBe("Volume + : appuyé, 1 fois");
        expect(host.querySelector(".devres__key-last")!.getAttribute("role")).toBe("status");

        await key(24, "volume_up", "down");
        await key(24, "volume_up", "up");
        expect(tiles()[0]).toEqual(["Volume +", "appuyé ✓ · 2 fois"]);
        expect(score()).toBe("Boutons essayés : 1 sur 4");
        expect(tile("volume_down").classList.contains("devres__key--seen")).toBe(false);

        // An event of another run changes nothing
        await key(25, "volume_down", "down", 0, 7);
        expect(tiles()[1]).toEqual(["Volume −", "pas encore appuyé"]);
    });

    it("adds a tile for a key outside the grid, by name or by code", async () => {
        await mountCards();
        await click(toggle());
        await key(85, "media_play_pause", "down");
        await key(1082, null, "down");
        expect(tiles().slice(4).map(([n]) => n)).toEqual(["Lecture et pause", "Touche 1082"]);
        expect(score()).toBe("Boutons essayés : 2 sur 6");
    });

    it("counts the power key from the screen going off and on", async () => {
        await mountCards();
        await click(toggle());
        mock.emit("screenPower", { test: 1, screen: "off" });
        await settle();
        expect(last()).toBe("Marche : écran éteint");
        mock.emit("screenPower", { test: 1, screen: "on" });
        await settle();
        expect(last()).toBe("Marche : écran allumé");
        expect(tiles()[2]).toEqual(["Marche", "appuyé ✓ · 2 fois"]);
    });

    it("counts Back instead of going back while the test runs, and gives it back after", async () => {
        await mountCards();
        expect(isBackBlocked()).toBe(false);
        await click(toggle());
        expect(isBackBlocked()).toBe(true);
        expect(backButton.listeners).toHaveLength(1);
        backButton.listeners[0]();
        await settle();
        expect(tiles()[3]).toEqual(["Retour", "appuyé ✓ · 1 fois"]);
        expect(last()).toBe("Retour : appuyé, 1 fois");
        await click(toggle());
        expect(isBackBlocked()).toBe(false);
        expect(backButton.listeners).toHaveLength(0);
        expect(mock.hw.stopKeyTest).toHaveBeenCalledTimes(1);
        expect(mock.live("keyPress")).toBe(0);
        expect(mock.live("screenPower")).toBe(0);
        // The counts stay to be read after the test
        expect(tiles()[3]).toEqual(["Retour", "appuyé ✓ · 1 fois"]);
    });

    it("resets the counts with the test going on, and a new start begins at zero", async () => {
        await mountCards();
        await click(toggle());
        await key(1082, null, "down");
        await key(25, "volume_down", "down");
        expect(reset().disabled).toBe(false);
        await click(reset());
        expect(tiles()).toHaveLength(4);
        expect(tiles()[1]).toEqual(["Volume −", "pas encore appuyé"]);
        expect(last()).toBe("");
        expect(mock.hw.stopKeyTest).not.toHaveBeenCalled();
        await key(24, "volume_up", "down");
        await click(toggle());
        // A stopped test hears no up: the key no longer reads as down
        expect(tile("volume_up").classList.contains("devres__key--down")).toBe(false);
        mock.hw.startKeyTest.mockResolvedValueOnce({ test: 2 });
        await click(toggle());
        expect(tiles()[0]).toEqual(["Volume +", "pas encore appuyé"]);
        await key(24, "volume_up", "down", 0, 2);
        expect(tiles()[0]).toEqual(["Volume +", "enfoncé"]);
    });

    it("keeps the test through the app's pause, which the power key causes", async () => {
        await mountCards();
        await click(toggle());
        parent.state.active = false;
        await settle();
        expect(mock.hw.stopKeyTest).not.toHaveBeenCalled();
        mock.emit("screenPower", { test: 1, screen: "off" });
        parent.state.active = true;
        await settle();
        expect(mock.hw.startKeyTest).toHaveBeenCalledTimes(1);
        expect(toggle().textContent!.trim()).toBe("Arrêter le test");
        expect(tiles()[2][1]).toBe("appuyé ✓ · 1 fois");
    });

    it("stops the test when the section closes", async () => {
        await mountCards();
        await click(toggle());
        parent.state.shown = false;
        await settle();
        expect(mock.hw.stopKeyTest).toHaveBeenCalledTimes(1);
        expect(mock.live("keyPress")).toBe(0);
        expect(isBackBlocked()).toBe(false);
        expect(backButton.listeners).toHaveLength(0);
    });

    it("says why the test ended by itself, and a start that fails", async () => {
        await mountCards();
        await click(toggle());
        mock.emit("keyTestEnded", { test: 1, reason: "time_limit" });
        await settle();
        expect(host.querySelector(".devres__key-failure")!.textContent!.trim()).toBe("Test arrêté après 10 minutes.");
        expect(toggle().textContent!.trim()).toBe("Démarrer le test");
        expect(isBackBlocked()).toBe(false);

        mock.hw.startKeyTest.mockRejectedValueOnce({ code: "unavailable" });
        await click(toggle());
        expect(host.querySelector(".devres__key-failure")!.textContent!.trim()).toBe(t("resources.buttons.failed.unavailable"));
        expect(toggle().textContent!.trim()).toBe("Démarrer le test");
        expect(mock.live("keyPress")).toBe(0);
        expect(isBackBlocked()).toBe(false);
    });

    it("keeps its targets and texts accessible", async () => {
        await mountCards();
        const test = host.querySelector<HTMLElement>(".devres__key-test")!;
        expect(test.getAttribute("aria-labelledby")).toBe("devres-key-test-title");
        expect(toggle().getAttribute("aria-describedby")).toBe("devres-key-test-note");
        expect(host.querySelector("#devres-key-test-note")!.textContent).toContain("10 minutes");
        expect(host.querySelector(".devres__keys")!.getAttribute("aria-label")).toBe("Boutons à tester");
        expect(test.textContent).toContain(t("resources.buttons.power_note"));
        expect(test.textContent).toContain(t("resources.buttons.back_note"));
    });
});
