// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The suite's Owl stub renders nothing: this file mounts the card on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));

import { Component, mount, useState, xml } from "@odoo/owl";
import type { PermissionState } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { PAUSED_RETRY_MS, SpeakerTestComponent } from "../components/options/resources/speaker_test_component";
import {
    LOUD_RATIO,
    SPEAKER_TESTS,
    hasEarpiece,
    heardSummary,
    loudWarning,
    volumeRatio,
} from "../components/options/resources/speaker_view";
import { speakerFailure } from "../plugins/hardwarePlugin";
import type { SoundSettings } from "../plugins/hardwarePlugin";
import { t } from "../i18n";
import { AUDIO, audioDevice, makeHardwareMock, sound } from "./fixtures/hardwareMock";
import type { HardwareMock } from "./fixtures/hardwareMock";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

const SCSS = resolve(dirname(fileURLToPath(import.meta.url)),
    "../components/options/resources/speaker_test_component.scss");

/** A promise the test settles by hand. */
function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
    let done: (v: T) => void = () => undefined;
    const promise = new Promise<T>((r) => { done = r; });
    return { promise, resolve: done };
}

/** Sound settings whose music stream is at `volume` of 0..15. */
function music(volume: number): SoundSettings {
    const s = sound();
    s.streams = s.streams.map((x) => (x.key === "music" ? { ...x, volume } : x));
    return s;
}

let mock: HardwareMock;
let host: HTMLElement;
let app: { destroy(): void } | null = null;
let parent: Host;

/** Holds the card the way Son et micros does: `active` and its presence change from outside. */
class Host extends Component {
    static template = xml`<div><SpeakerTestComponent t-if="state.shown" active="state.active"/></div>`;
    static components = { SpeakerTestComponent };
    state: { active: boolean; shown: boolean } = { active: true, shown: true };
    setup() {
        this.state = useState({ active: true, shown: true });
        parent = this;
    }
}

async function mountCard(): Promise<void> {
    const c = await mount(Host, host, { props: {}, env: { eventBus: new EventTarget() } });
    app = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

async function setActive(on: boolean): Promise<void> {
    parent.state.active = on;
    await settle();
}

function card(): HTMLElement {
    const el = host.querySelector<HTMLElement>(".devres__speaker");
    if (!el) throw new Error("no speaker card");
    return el;
}

function testButton(id: string): HTMLButtonElement {
    const b = card().querySelector<HTMLButtonElement>(`button[data-test="${id}"]`);
    if (!b) throw new Error(`no test button ${id}`);
    return b;
}

function testIds(): string[] {
    return [...card().querySelectorAll<HTMLElement>(".devres__speaker-tests [data-test]")]
        .map((b) => b.dataset.test ?? "");
}

function live(): string {
    return card().querySelector<HTMLElement>("p.sr-only[role=status]")?.textContent?.trim() ?? "";
}

function failure(): string | null {
    return card().querySelector<HTMLElement>("p.devres__note[role=status]")?.textContent?.trim() ?? null;
}

function question(): HTMLElement | null {
    return card().querySelector<HTMLElement>(".devres__speaker-question");
}

function permissions(before: PermissionState, after: PermissionState | Promise<PermissionState>): void {
    mock.hw.checkPermissions.mockImplementation(async () => ({ camera: "granted", microphone: before }));
    mock.hw.requestPermissions.mockImplementation(async () => ({ camera: "granted", microphone: await after }));
}

async function click(el: HTMLElement): Promise<void> {
    el.click();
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

describe("speaker_view", () => {
    it("reads a stream's place in its range, min null as 0", () => {
        expect(volumeRatio({ key: "music", volume: 12, min: 0, max: 15, muted: false })).toBeCloseTo(0.8);
        expect(volumeRatio({ key: "music", volume: 12, min: null, max: 15, muted: false })).toBeCloseTo(0.8);
        expect(volumeRatio({ key: "music", volume: null, min: 0, max: 15, muted: false })).toBeNull();
        expect(volumeRatio({ key: "music", volume: 3, min: 5, max: 5, muted: false })).toBeNull();
        expect(volumeRatio(undefined)).toBeNull();
    });

    it("warns above half volume on the stream the sound uses", () => {
        expect(LOUD_RATIO).toBe(0.5);
        expect(loudWarning(music(12), "left")).toEqual({ stream: "music", pct: 80 });
        expect(loudWarning(sound(), "left")).toBeNull();
        expect(loudWarning(sound(), "earpiece")).toEqual({ stream: "voice_call", pct: 75 });
        expect(loudWarning(null, "left")).toBeNull();
    });

    it("finds the earpiece among the outputs only", () => {
        expect(hasEarpiece(AUDIO.devices)).toBe(false);
        expect(hasEarpiece([...AUDIO.devices, audioDevice({ id: 9, kind: "earpiece" })])).toBe(true);
        expect(hasEarpiece([audioDevice({ id: 9, kind: "earpiece", output: false })])).toBe(false);
    });

    it("sums the answers up in the tests' order", () => {
        expect(SPEAKER_TESTS).toEqual(["left", "right", "both", "earpiece", "sweep", "loop"]);
        expect(heardSummary({ left: true, sweep: false, loop: true })).toEqual({
            heard: ["left", "loop"],
            missed: ["sweep"],
        });
    });

    it("reads a native refusal as the card says it", () => {
        expect(speakerFailure({ code: "mic_denied" })).toBe("denied");
        for (const code of ["no_earpiece", "busy", "mic_busy", "paused"]) {
            expect(speakerFailure({ code })).toBe(code);
        }
        expect(speakerFailure({ code: "other" })).toBe("unavailable");
        expect(speakerFailure(null)).toBe("unavailable");
    });
});

describe("SpeakerTestComponent", () => {
    it("shows the six tests, the earpiece only when the phone has one", async () => {
        await mountCard();
        expect(testIds()).toEqual(["left", "right", "both", "sweep", "loop"]);
        for (const id of testIds()) expect(testButton(id).textContent?.trim()).toBe(t(`resources.speaker.test.${id}`));
        app?.destroy();
        app = null;
        mock.hw.listAudioDevices.mockImplementation(async () => ({
            ...AUDIO, devices: [...AUDIO.devices, audioDevice({ id: 9, kind: "earpiece" })],
        }));
        await mountCard();
        expect(testIds()).toEqual(["left", "right", "both", "earpiece", "sweep", "loop"]);
    });

    it("always reminds to lower the volume, and warns at 80 %", async () => {
        await mountCard();
        expect(card().textContent).toContain(t("resources.speaker.reminder"));
        expect(card().textContent).not.toContain(t("resources.speaker.loud", { pct: 47 }));
        app?.destroy();
        app = null;
        mock.hw.getSoundSettings.mockImplementation(async () => music(12));
        await mountCard();
        expect(card().textContent).toContain(t("resources.speaker.reminder"));
        expect(card().textContent).toContain(t("resources.speaker.loud", { pct: 80 }));
    });

    it("a failed read leaves no warning and no earpiece button", async () => {
        mock.hw.getSoundSettings.mockRejectedValue({ code: "read_failed" });
        mock.hw.listAudioDevices.mockRejectedValue({ code: "read_failed" });
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        await mountCard();
        expect(testIds()).toEqual(["left", "right", "both", "sweep", "loop"]);
        expect(card().textContent).toContain(t("resources.speaker.reminder"));
    });

    it("Gauche plays the left sound, then asks whether it was heard", async () => {
        await mountCard();
        await click(testButton("left"));
        expect(mock.hw.playTestSound).toHaveBeenCalledWith({ sound: "left" });
        mock.emit("speakerTest", { run: 1, phase: "playing", reason: null });
        await settle();
        expect(live()).toBe(t("resources.speaker.phase.playing"));
        for (const id of testIds()) expect(testButton(id).disabled, id).toBe(true);
        expect(card().querySelector("button[data-stop]")).not.toBeNull();
        mock.emit("speakerTest", { run: 1, phase: "done", reason: null });
        await settle();
        expect(question()?.textContent).toContain(t("resources.speaker.heard_question"));
        expect(card().querySelector("button[data-stop]")).toBeNull();
        const yes = question()?.querySelector<HTMLButtonElement>("button[data-heard=yes]");
        if (!yes) throw new Error("no yes button");
        await click(yes);
        expect(question()).toBeNull();
        expect(card().querySelector(".devres__speaker-result[data-test=left]")?.textContent)
            .toContain(t("resources.speaker.result.heard"));
        for (const id of testIds()) expect(testButton(id).disabled, id).toBe(false);
    });

    it("Non records the sound as not heard", async () => {
        await mountCard();
        await click(testButton("sweep"));
        expect(mock.hw.playTestSound).toHaveBeenCalledWith({ sound: "sweep" });
        mock.emit("speakerTest", { run: 1, phase: "done", reason: null });
        await settle();
        const no = question()?.querySelector<HTMLButtonElement>("button[data-heard=no]");
        if (!no) throw new Error("no no button");
        await click(no);
        expect(card().querySelector(".devres__speaker-result[data-test=sweep]")?.textContent)
            .toContain(t("resources.speaker.result.missed"));
    });

    it("an event that comes before the start resolves still counts", async () => {
        const start = deferred<{ run: number }>();
        mock.hw.playTestSound.mockImplementation(() => start.promise);
        await mountCard();
        await click(testButton("right"));
        mock.emit("speakerTest", { run: 4, phase: "playing", reason: null });
        start.resolve({ run: 4 });
        await settle();
        expect(live()).toBe(t("resources.speaker.phase.playing"));
    });

    it("an event of an older run is ignored", async () => {
        mock.hw.playTestSound.mockImplementation(async () => ({ run: 2 }));
        await mountCard();
        await click(testButton("left"));
        mock.emit("speakerTest", { run: 1, phase: "done", reason: null });
        await settle();
        expect(question()).toBeNull();
        expect(testButton("left").disabled).toBe(true);
    });

    it("a failed sound says the test stopped", async () => {
        await mountCard();
        await click(testButton("both"));
        mock.emit("speakerTest", { run: 1, phase: "failed", reason: "write_failed" });
        await settle();
        expect(failure()).toBe(t("resources.speaker.fail.failed"));
        expect(question()).toBeNull();
        expect(testButton("both").disabled).toBe(false);
    });

    it("Arrêter stops the test and asks nothing", async () => {
        await mountCard();
        await click(testButton("left"));
        const stop = card().querySelector<HTMLButtonElement>("button[data-stop]");
        if (!stop) throw new Error("no stop button");
        await click(stop);
        expect(mock.hw.stopSpeakerTest).toHaveBeenCalledTimes(1);
        expect(question()).toBeNull();
        expect(testButton("left").disabled).toBe(false);
    });

    it("the loopback asks for the microphone at the touch, never before", async () => {
        permissions("prompt", "granted");
        await mountCard();
        expect(mock.hw.requestPermissions).not.toHaveBeenCalled();
        await click(testButton("loop"));
        expect(mock.hw.requestPermissions).toHaveBeenCalledTimes(1);
        expect(mock.hw.requestPermissions).toHaveBeenCalledWith({ permissions: ["microphone"] });
        expect(mock.hw.startLoopback).toHaveBeenCalledTimes(1);
        mock.emit("speakerTest", { run: 1, phase: "recording", reason: null });
        await settle();
        expect(live()).toBe(t("resources.speaker.phase.recording", { s: 3 }));
        mock.emit("speakerTest", { run: 1, phase: "playing", reason: null });
        await settle();
        expect(live()).toBe(t("resources.speaker.phase.replay"));
    });

    it("a microphone already granted starts the loop without asking", async () => {
        await mountCard();
        await click(testButton("loop"));
        expect(mock.hw.requestPermissions).not.toHaveBeenCalled();
        expect(mock.hw.startLoopback).toHaveBeenCalledTimes(1);
    });

    it("a refused microphone says so and records nothing", async () => {
        permissions("prompt", "denied");
        await mountCard();
        await click(testButton("loop"));
        expect(failure()).toBe(t("resources.speaker.fail.denied"));
        permissions("denied", "denied");
        await click(testButton("loop"));
        expect(failure()).toBe(t("resources.speaker.fail.blocked"));
        expect(mock.hw.startLoopback).not.toHaveBeenCalled();
        expect(testButton("loop").disabled).toBe(false);
    });

    // Review Focus 1: Android's permission dialog pauses the activity
    it("the permission dialog's pause does not cancel the loopback it asks for", async () => {
        const answer = deferred<PermissionState>();
        permissions("prompt", answer.promise);
        await mountCard();
        await click(testButton("loop"));
        await setActive(false);
        await setActive(true);
        answer.resolve("granted");
        await settle();
        expect(mock.hw.startLoopback).toHaveBeenCalledTimes(1);
        expect(mock.hw.stopSpeakerTest).not.toHaveBeenCalled();
    });

    // Review Focus 1: the answer reaches the page before the activity resumes
    it("a grant answered before the resume starts the loopback at the resume", async () => {
        const answer = deferred<PermissionState>();
        permissions("prompt", answer.promise);
        await mountCard();
        await click(testButton("loop"));
        await setActive(false);
        answer.resolve("granted");
        await settle();
        expect(mock.hw.startLoopback).not.toHaveBeenCalled();
        expect(failure()).toBeNull();
        await setActive(true);
        expect(mock.hw.startLoopback).toHaveBeenCalledTimes(1);
        await setActive(false);
        await setActive(true);
        expect(mock.hw.startLoopback).toHaveBeenCalledTimes(1);
    });

    it("a paused refusal right after the grant retries at the next activation", async () => {
        permissions("prompt", "granted");
        mock.hw.startLoopback
            .mockImplementationOnce(async () => { throw { code: "paused" }; })
            .mockImplementation(async () => ({ run: 1 }));
        await mountCard();
        await click(testButton("loop"));
        expect(mock.hw.startLoopback).toHaveBeenCalledTimes(1);
        expect(failure()).toBeNull();
        await setActive(false);
        await setActive(true);
        expect(mock.hw.startLoopback).toHaveBeenCalledTimes(2);
        expect(failure()).toBeNull();
    });

    it("a paused refusal after the grant on a page still active tries once more", async () => {
        permissions("prompt", "granted");
        mock.hw.startLoopback
            .mockImplementationOnce(async () => { throw { code: "paused" }; })
            .mockImplementation(async () => ({ run: 1 }));
        await mountCard();
        await click(testButton("loop"));
        expect(mock.hw.startLoopback).toHaveBeenCalledTimes(1);
        await new Promise((r) => setTimeout(r, PAUSED_RETRY_MS));
        await settle();
        expect(mock.hw.startLoopback).toHaveBeenCalledTimes(2);
        expect(failure()).toBeNull();
        mock.emit("speakerTest", { run: 1, phase: "recording", reason: null });
        await settle();
        expect(live()).toBe(t("resources.speaker.phase.recording", { s: 3 }));
    });

    it("a second paused refusal on a page still active says so and frees the buttons", async () => {
        permissions("prompt", "granted");
        mock.hw.startLoopback.mockImplementation(async () => { throw { code: "paused" }; });
        await mountCard();
        await click(testButton("loop"));
        await new Promise((r) => setTimeout(r, PAUSED_RETRY_MS));
        await settle();
        expect(mock.hw.startLoopback).toHaveBeenCalledTimes(2);
        expect(failure()).toBe(t("resources.speaker.fail.paused"));
        expect(testButton("loop").disabled).toBe(false);
        await new Promise((r) => setTimeout(r, PAUSED_RETRY_MS));
        await settle();
        expect(mock.hw.startLoopback).toHaveBeenCalledTimes(2);
    });

    it("a paused refusal of a start that did not follow a grant says so", async () => {
        mock.hw.startLoopback.mockImplementation(async () => { throw { code: "paused" }; });
        await mountCard();
        await click(testButton("loop"));
        expect(failure()).toBe(t("resources.speaker.fail.paused"));
        await setActive(false);
        await setActive(true);
        expect(mock.hw.startLoopback).toHaveBeenCalledTimes(1);
    });

    it("the page going inactive during a recording stops the test", async () => {
        await mountCard();
        await click(testButton("loop"));
        mock.emit("speakerTest", { run: 1, phase: "recording", reason: null });
        await settle();
        await setActive(false);
        expect(mock.hw.stopSpeakerTest).toHaveBeenCalledTimes(1);
        mock.emit("speakerTest", { run: 1, phase: "done", reason: null });
        await settle();
        expect(question()).toBeNull();
        for (const id of testIds()) expect(testButton(id).disabled, id).toBe(false);
    });

    it("leaving the section stops the test and removes its listener", async () => {
        await mountCard();
        await click(testButton("left"));
        expect(mock.live("speakerTest")).toBe(1);
        parent.state.shown = false;
        await settle();
        expect(mock.hw.stopSpeakerTest).toHaveBeenCalledTimes(1);
        expect(mock.live("speakerTest")).toBe(0);
    });

    it("a busy audio route shows its reason", async () => {
        mock.hw.playTestSound.mockRejectedValue({ code: "busy" });
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        await mountCard();
        await click(testButton("left"));
        expect(failure()).toBe(t("resources.speaker.fail.busy"));
        // The always-present live region says it too: the failure's own region appears already filled
        expect(live()).toBe(t("resources.speaker.fail.busy"));
        expect(testButton("left").disabled).toBe(false);
    });

    it("test buttons are 48 px targets", () => {
        expect(readFileSync(SCSS, "utf-8"))
            .toMatch(/\.devres__test-action\s*\{[^}]*min-height:\s*48px;[^}]*min-width:\s*48px;/);
    });
});
