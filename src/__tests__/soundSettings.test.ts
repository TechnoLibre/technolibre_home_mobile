// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the card on the real Owl
vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

import { Component, mount, useState, xml } from "@odoo/owl";
import { __clearPluginMocks, __setPluginMock } from "@capacitor/core";
import { SoundSettingsComponent } from "../components/options/resources/sound_settings_component";
import { fmtVolume, volumeRange } from "../components/options/resources/sound_view";
import { HARDWARE_SECTION_OWNER, SOUND_STREAMS, soundFailure } from "../plugins/hardwarePlugin";
import type { SoundSettings } from "../plugins/hardwarePlugin";
import { t } from "../i18n";
import { makeHardwareMock, sound } from "./fixtures/hardwareMock";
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

/** Holds the card the way Son et micros does: `active` and its presence change from outside. */
class Host extends Component {
    static template = xml`<div><SoundSettingsComponent t-if="state.shown" active="state.active"/></div>`;
    static components = { SoundSettingsComponent };
    state!: { active: boolean; shown: boolean };
    setup() {
        this.state = useState({ active: initialActive, shown: true });
        parent = this as unknown as typeof parent;
    }
}

async function mountCard(active = true, over: Partial<SoundSettings> = {}): Promise<void> {
    initialActive = active;
    mock.hw.getSoundSettings.mockImplementation(async () => sound(over));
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

function slider(key: string): HTMLInputElement {
    return host.querySelector<HTMLInputElement>(`#devres-sound-${key}`)!;
}

/** The level beside a stream's slider: plain text, never a live region TalkBack announces. */
function output(key: string): string {
    const level = slider(key).parentElement!.querySelector(".devres__sound-value")!;
    expect(level.tagName).toBe("SPAN");
    expect(level.hasAttribute("role") || level.hasAttribute("aria-live")).toBe(false);
    return level.textContent!.trim();
}

function ringer(): HTMLSelectElement {
    return host.querySelector<HTMLSelectElement>("#devres-sound-ringer")!;
}

function micBox(): HTMLInputElement {
    return host.querySelector<HTMLInputElement>(".devres__sound-mic input")!;
}

function status(): string | undefined {
    return host.querySelector("[role='status']")?.textContent!.trim();
}

function allowButton(): HTMLButtonElement | null {
    return host.querySelector<HTMLButtonElement>(".devres__sound-allow");
}

function drag(key: string, value: number): void {
    slider(key).value = String(value);
    slider(key).dispatchEvent(new Event("input"));
}

function choose(mode: string): void {
    ringer().value = mode;
    ringer().dispatchEvent(new Event("change"));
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

describe("sound_view and soundFailure", () => {
    it("gives a stream's bounds, 0 below when Android gives none", () => {
        expect(volumeRange({ key: "music", volume: 7, min: 0, max: 15, muted: false })).toEqual({ min: 0, max: 15 });
        expect(volumeRange({ key: "alarm", volume: 6, min: null, max: 7, muted: null })).toEqual({ min: 0, max: 7 });
        expect(volumeRange({ key: "ring", volume: null, min: 0, max: 7, muted: null })).toBeNull();
        expect(volumeRange({ key: "ring", volume: 3, min: 0, max: null, muted: null })).toBeNull();
        expect(volumeRange({ key: "ring", volume: 3, min: 9, max: 7, muted: null })).toBeNull();
        expect(fmtVolume(7, 15)).toBe("7 / 15");
    });

    it("reads a sound write rejection", () => {
        expect(soundFailure({ code: "dnd_denied" })).toBe("dnd");
        expect(soundFailure({ code: "not_applied" })).toBe("not_applied");
        expect(soundFailure({ code: "write_failed" })).toBe("failed");
        expect(soundFailure(new Error("x"))).toBe("failed");
        expect(soundFailure(null)).toBe("failed");
    });

    it("names every stream, ringer mode, filter and failure in both languages", async () => {
        const { translations: fr } = await import("../i18n/fr");
        const { translations: en } = await import("../i18n/en");
        const keys = [
            ...SOUND_STREAMS.map((k) => `resources.sound.stream.${k}`),
            ...["normal", "vibrate", "silent"].map((m) => `resources.sound.ringer.${m}`),
            ...["all", "priority", "alarms", "none"].map((f) => `resources.sound.dnd.${f}`),
            ...["dnd", "not_applied", "volume_not_applied", "failed", "no_settings"].map((f) => `resources.sound.failed.${f}`),
            "resources.sound.read_only",
        ];
        for (const k of keys) {
            expect(fr[k], k).toBeTruthy();
            expect(en[k], k).toBeTruthy();
        }
    });
});

describe("Son et micros › Réglages du son", () => {
    it("shows the modes, a slider per stream and the microphone, and starts the watch while active", async () => {
        await mountCard();
        expect(host.querySelector(".devres__card-title")!.textContent!.trim()).toBe("Réglages du son");
        expect(ringer().value).toBe("normal");
        expect([...ringer().options].map((o) => o.textContent!.trim())).toEqual(["Sonnerie", "Vibreur", "Silencieux"]);
        expect(host.querySelector("label[for='devres-sound-ringer']")!.textContent!.trim()).toBe("Mode de sonnerie");
        expect(rowValue("Ne pas déranger")).toBe("Désactivé");
        expect(allowButton()).toBeNull();
        expect(ringer().hasAttribute("aria-describedby")).toBe(false);
        const labels = [...host.querySelectorAll(".devres__sound-stream label")].map((l) => l.firstChild!.textContent!.trim());
        expect(labels).toEqual([
            "Musique et médias", "Sonnerie", "Alarmes", "Notifications", "Appels", "Système", "Accessibilité",
        ]);
        expect(slider("music").value).toBe("7");
        expect(slider("music").max).toBe("15");
        expect(slider("alarm").min).toBe("1");
        expect(slider("music").disabled).toBe(false);
        expect(slider("music").getAttribute("aria-valuetext")).toBe("7 sur 15");
        expect(output("music")).toBe("7 / 15");
        expect(host.querySelector("output")).toBeNull();
        // Muted says so in words, after the label and to TalkBack; the level beside the slider stays alone
        expect(output("system")).toBe("0 / 7");
        const muted = host.querySelector("label[for='devres-sound-system'] .devres__sound-muted")!;
        expect(muted.textContent!.trim()).toBe("coupé");
        expect(muted.getAttribute("aria-hidden")).toBe("true");
        expect(host.querySelector("label[for='devres-sound-music'] .devres__sound-muted")).toBeNull();
        expect(slider("system").getAttribute("aria-valuetext")).toBe("0 sur 7, coupé");
        expect(micBox().checked).toBe(false);
        expect(host.querySelector(".devres__sound-mic")!.textContent!.trim()).toBe("Couper le micro");
        expect(micBox().getAttribute("aria-describedby")).toBe("devres-sound-mic-note");
        expect(mock.hw.startSoundWatch).toHaveBeenCalledWith(OWNER);
        expect(mock.live("soundSettings")).toBe(1);
    });

    it("follows the soundSettings events", async () => {
        await mountCard();
        const next = sound({ ringerMode: "vibrate", interruptionFilter: "priority", micMuted: true });
        next.streams[0].volume = 12;
        mock.emit("soundSettings", next);
        await settle();
        expect(slider("music").value).toBe("12");
        expect(ringer().value).toBe("vibrate");
        expect(rowValue("Ne pas déranger")).toBe("Prioritaires seulement");
        expect(micBox().checked).toBe(true);
    });

    it("shows only the streams Android gives, and an unread one as Non disponible", async () => {
        const s = sound();
        s.streams = s.streams.filter((x) => x.key !== "accessibility");
        s.streams[0] = { ...s.streams[0], volume: null };
        await mountCard(true, s);
        expect(slider("accessibility")).toBeNull();
        expect(slider("music")).toBeNull();
        expect(rowValue("Musique et médias")).toBe(t("resources.unavailable"));
    });

    it("writes a stream's level, one write at a time, the latest level of each stream winning", async () => {
        await mountCard();
        let release!: () => void;
        mock.hw.setStreamVolume.mockImplementationOnce(() => new Promise<void>((r) => { release = r; }));
        drag("music", 3);
        drag("music", 9);
        drag("ring", 2);
        drag("music", 11);
        await settle();
        expect(mock.hw.setStreamVolume).toHaveBeenCalledTimes(1);
        expect(mock.hw.setStreamVolume).toHaveBeenCalledWith({ stream: "music", value: 3 });
        // An event of an older level while the writes run leaves the slider where the finger is
        mock.emit("soundSettings", sound());
        await settle();
        expect(slider("music").value).toBe("11");
        expect(output("music")).toBe("11 / 15");
        release();
        await settle();
        expect(mock.hw.setStreamVolume.mock.calls.map((c) => c[0])).toEqual([
            { stream: "music", value: 3 },
            { stream: "music", value: 11 },
            { stream: "ring", value: 2 },
        ]);
    });

    it("a volume refused under Do Not Disturb says so, offers the access and goes back to the system's level", async () => {
        await mountCard(true, { interruptionFilter: "none" });
        mock.hw.setStreamVolume.mockRejectedValueOnce({ code: "dnd_denied" });
        mock.hw.getSoundSettings.mockImplementation(async () => sound({ interruptionFilter: "none", dndAccess: false }));
        drag("ring", 0);
        await settle();
        expect(status()).toBe(t("resources.sound.failed.dnd"));
        expect(slider("ring").value).toBe("5");
        expect(allowButton()!.textContent!.trim()).toBe("Autoriser l'accès Ne pas déranger");
        expect(rowValue("Ne pas déranger")).toBe("Silence total");
    });

    it("sets the ringer mode; a silent mode refused puts the select back and offers the access", async () => {
        await mountCard(true, { dndAccess: false });
        expect(host.querySelector("#devres-sound-dnd-note")!.textContent!.trim()).toBe(t("resources.sound.dnd_note"));
        expect(ringer().getAttribute("aria-describedby")).toBe("devres-sound-dnd-note");
        choose("vibrate");
        await settle();
        expect(mock.hw.setRingerMode).toHaveBeenCalledWith({ mode: "vibrate" });
        expect(status()).toBeUndefined();
        mock.hw.setRingerMode.mockRejectedValueOnce({ code: "dnd_denied" });
        mock.hw.getSoundSettings.mockImplementation(async () => sound({ dndAccess: false, ringerMode: "vibrate" }));
        choose("silent");
        await settle();
        expect(mock.hw.setRingerMode).toHaveBeenLastCalledWith({ mode: "silent" });
        expect(status()).toBe(t("resources.sound.failed.dnd"));
        expect(ringer().value).toBe("vibrate");
        allowButton()!.click();
        await settle();
        expect(mock.hw.openDndAccessSettings).toHaveBeenCalledTimes(1);
        expect(status()).toBeUndefined();
    });

    it("a Do Not Disturb screen that does not open says so", async () => {
        await mountCard(true, { dndAccess: false });
        mock.hw.openDndAccessSettings.mockRejectedValueOnce({ code: "no_settings" });
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        allowButton()!.click();
        await settle();
        expect(status()).toBe(t("resources.sound.failed.no_settings"));
    });

    it("mutes the microphone; a mute Android does not apply says so and unticks the box", async () => {
        await mountCard();
        micBox().checked = true;
        micBox().dispatchEvent(new Event("change"));
        await settle();
        expect(mock.hw.setMicrophoneMute).toHaveBeenCalledWith({ muted: true });
        mock.emit("soundSettings", sound({ micMuted: true }));
        await settle();
        mock.hw.setMicrophoneMute.mockRejectedValueOnce({ code: "not_applied" });
        mock.hw.getSoundSettings.mockImplementation(async () => sound({ micMuted: true }));
        micBox().checked = false;
        micBox().dispatchEvent(new Event("change"));
        await settle();
        expect(mock.hw.setMicrophoneMute).toHaveBeenLastCalledWith({ muted: false });
        expect(status()).toBe(t("resources.sound.failed.not_applied"));
        expect(micBox().checked).toBe(true);
    });

    it("a volume Android keeps unchanged says so under its slider and goes back to the system's level", async () => {
        await mountCard();
        mock.hw.setStreamVolume.mockRejectedValueOnce({ code: "not_applied" });
        drag("voice_call", 1);
        await settle();
        const msg = slider("voice_call").closest(".devres__sound-stream")!.querySelector("[role='status']");
        expect(msg!.textContent!.trim()).toBe(t("resources.sound.failed.volume_not_applied"));
        expect(host.querySelectorAll("[role='status']")).toHaveLength(1);
        expect(slider("voice_call").value).toBe(String(sound().streams.find((x) => x.key === "voice_call")!.volume));
    });

    it("shows the accessibility volume disabled, with the reason, since no app may set it", async () => {
        await mountCard();
        const a11y = slider("accessibility");
        expect(a11y.disabled).toBe(true);
        expect(a11y.getAttribute("aria-describedby")).toBe("devres-sound-accessibility-note");
        expect(host.querySelector("#devres-sound-accessibility-note")!.textContent!.trim()).toBe(t("resources.sound.read_only"));
        expect(slider("music").disabled).toBe(false);
        expect(slider("music").hasAttribute("aria-describedby")).toBe(false);
    });

    it("mounted active, reads once: the watch's own read is the first", async () => {
        await mountCard(true);
        expect(mock.hw.getSoundSettings).toHaveBeenCalledTimes(1);
        expect(mock.hw.startSoundWatch).toHaveBeenCalledTimes(1);
    });

    it("a fixed volume disables every slider with the reason", async () => {
        await mountCard(true, { volumeFixed: true });
        expect(host.querySelector("#devres-sound-fixed")!.textContent!.trim()).toBe(t("resources.sound.fixed"));
        for (const key of ["music", "ring", "alarm"]) {
            expect(slider(key).disabled).toBe(true);
            expect(slider(key).getAttribute("aria-describedby")).toBe("devres-sound-fixed");
        }
    });

    it("unread modes show Non disponible; a failed read shows it for the card and starts no watch", async () => {
        await mountCard(true, { ringerMode: null, interruptionFilter: null, micMuted: null });
        expect(ringer()).toBeNull();
        expect(micBox()).toBeNull();
        expect(rowValue("Mode de sonnerie")).toBe(t("resources.unavailable"));
        expect(rowValue("Ne pas déranger")).toBe(t("resources.unavailable"));
        expect(rowValue("Micro coupé")).toBe(t("resources.unavailable"));
        app!.destroy();
        app = null;
        host.replaceChildren();
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        mock.hw.getSoundSettings.mockRejectedValue(new Error("read_failed"));
        mock.hw.startSoundWatch.mockClear();
        const c: any = await mount(Host as any, host, { props: {}, env: { eventBus: new EventTarget() } } as any);
        app = { destroy: () => c.__owl__.app.destroy() };
        await settle();
        expect(host.querySelector(".devres__reading")!.textContent!.trim()).toBe(t("resources.unavailable"));
        expect(mock.hw.startSoundWatch).not.toHaveBeenCalled();
    });

    it("stops the watch when inactive, reads again at the next start, and stops at unmount", async () => {
        await mountCard();
        const reads = mock.hw.getSoundSettings.mock.calls.length;
        parent.state.active = false;
        await settle();
        expect(mock.hw.stopSoundWatch).toHaveBeenCalledWith(OWNER);
        expect(mock.live("soundSettings")).toBe(0);
        mock.hw.getSoundSettings.mockImplementation(async () => sound({ ringerMode: "silent" }));
        parent.state.active = true;
        await settle();
        expect(mock.hw.getSoundSettings.mock.calls.length).toBe(reads + 1);
        expect(ringer().value).toBe("silent");
        expect(mock.live("soundSettings")).toBe(1);
        parent.state.shown = false;
        await settle();
        expect(mock.hw.stopSoundWatch).toHaveBeenCalledTimes(2);
        expect(mock.live("soundSettings")).toBe(0);
    });

    it("mounted inactive, reads once and starts no watch", async () => {
        await mountCard(false);
        expect(mock.hw.getSoundSettings).toHaveBeenCalledTimes(1);
        expect(mock.hw.startSoundWatch).not.toHaveBeenCalled();
        expect(slider("music").value).toBe("7");
    });
});
