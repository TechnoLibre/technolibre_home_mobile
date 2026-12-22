// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the card on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));

import { Component, mount, useState, xml } from "@odoo/owl";
import type { Mock } from "vitest";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { ChargerTestComponent } from "../components/options/resources/charger_test_component";
import {
    FAST_FROM_MA,
    HISTORY_KEY,
    HISTORY_MAX,
    MIN_SAMPLES,
    NAME_MAX,
    NEARLY_FULL_PCT,
    SAMPLE_COUNT,
    SAMPLE_MS,
    SLOW_BELOW_MA,
    adviceKey,
    chargerClock,
    cleanName,
    loadChargerHistory,
    measureCharge,
    removeChargerEntry,
    sampleScaled,
    saveChargerEntry,
    signedMa,
    summarizeCharge,
    verdictOf,
} from "../components/options/resources/charger_view";
import type { ChargeEntry, ChargeResult, ChargeSample } from "../components/options/resources/charger_view";
import type { BatteryInfo } from "../plugins/deviceStatsPlugin";
import { t } from "../i18n";
import { makeHardwareMock, usbPort } from "./fixtures/hardwareMock";
import type { HardwareMock } from "./fixtures/hardwareMock";

/** Owl renders on the next animation frame. */
const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => { for (let i = 0; i < 4; i++) await flush(); };

/** A sample of an invented phone charging at 1.2 A from a computer port. */
function s(over: Partial<ChargeSample> = {}): ChargeSample {
    return {
        plugged: "usb",
        status: "charging",
        currentUa: 1_200_000,
        currentAverageUa: 1_100_000,
        currentScaled: false,
        currentAverageScaled: false,
        voltageMv: 4_200,
        ...over,
    };
}

function times(n: number, sample: ChargeSample): ChargeSample[] {
    return Array.from({ length: n }, () => ({ ...sample }));
}

function battery(over: Partial<BatteryInfo> = {}): BatteryInfo {
    return {
        levelPct: 50, charging: true, plugged: "usb", temperatureC: 30, voltageMv: 4_200,
        health: "good", thermal: null, ...over,
    };
}

/** A promise the test settles by hand. */
function gate(): { promise: Promise<void>; open: () => void } {
    let open: () => void = () => undefined;
    const promise = new Promise<void>((r) => { open = r; });
    return { promise, open };
}

const realSleep = chargerClock.sleep;

let mock: HardwareMock;
let stats: { getBattery: Mock };
let keep: { isEnabled: () => Promise<{ enabled: boolean }>; setEnabled: Mock; setBrightness: Mock };
let host: HTMLElement;
let app_: { destroy(): void } | null = null;
let parent: Host;

/** Holds the card the way Port USB does: `active` and its presence change from outside. */
class Host extends Component {
    static template = xml`<div><ChargerTestComponent t-if="state.shown" active="state.active"/></div>`;
    static components = { ChargerTestComponent };
    state: { active: boolean; shown: boolean } = { active: true, shown: true };
    setup() {
        this.state = useState({ active: true, shown: true });
        parent = this;
    }
}

async function mountCard(): Promise<void> {
    const c = await mount(Host, host, { props: {}, env: { eventBus: new EventTarget() } });
    app_ = { destroy: () => c.__owl__.app.destroy() };
    await settle();
}

function card(): HTMLElement {
    const el = host.querySelector<HTMLElement>(".devres__charger");
    if (!el) throw new Error("no charger card");
    return el;
}

function button(name: string): HTMLButtonElement {
    const b = card().querySelector<HTMLButtonElement>(`button[data-charger="${name}"]`);
    if (!b) throw new Error(`no ${name} button`);
    return b;
}

function resultText(): string {
    return card().querySelector<HTMLElement>(".devres__charger-result[role=status]")?.textContent ?? "";
}

function nameInput(): HTMLInputElement {
    const el = card().querySelector<HTMLInputElement>("input#devres-charger-name");
    if (!el) throw new Error("no name field");
    return el;
}

async function click(el: HTMLElement): Promise<void> {
    el.click();
    await settle();
}

async function typeName(value: string): Promise<void> {
    const el = nameInput();
    el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
}

beforeEach(() => {
    chargerClock.sleep = async () => undefined;
    localStorage.clear();
    mock = makeHardwareMock();
    __setPluginMock("HardwarePlugin", mock.hw);
    stats = { getBattery: vi.fn(async () => battery()) };
    __setPluginMock("DeviceStatsPlugin", stats);
    keep = {
        isEnabled: async () => ({ enabled: false }),
        setEnabled: vi.fn(async (o: { enabled: boolean }) => o),
        setBrightness: vi.fn(async () => undefined),
    };
    __setPluginMock("KeepAwakePlugin", keep);
    host = document.createElement("div");
    document.body.appendChild(host);
});

afterEach(() => {
    app_?.destroy();
    app_ = null;
    host.remove();
    __clearPluginMocks();
    vi.restoreAllMocks();
    chargerClock.sleep = realSleep;
    localStorage.clear();
});

describe("charger_view", () => {
    it("names the bounds of the measure", () => {
        expect([SAMPLE_COUNT, SAMPLE_MS, MIN_SAMPLES]).toEqual([30, 1_000, 20]);
        expect([SLOW_BELOW_MA, FAST_FROM_MA, NEARLY_FULL_PCT]).toEqual([500, 1_500, 90]);
        expect([HISTORY_KEY, HISTORY_MAX, NAME_MAX]).toEqual(["resources.charger.history", 10, 40]);
    });

    it("signs the current from the charge status, never from the raw sign", () => {
        expect(signedMa(s({ currentUa: -1_200_000 }))).toBe(1200);
        expect(signedMa(s({ status: "discharging", currentUa: 800_000 }))).toBe(-800);
        expect(signedMa(s({ status: "not_charging" }))).toBeNull();
        expect(signedMa(s({ status: "full" }))).toBeNull();
        expect(signedMa(s({ status: "unknown" }))).toBeNull();
        expect(signedMa(s({ currentUa: null, currentAverageUa: 900_000 }))).toBe(900);
        expect(signedMa(s({ currentUa: 0, currentAverageUa: 900_000 }))).toBe(900);
        expect(signedMa(s({ currentUa: null, currentAverageUa: null }))).toBeNull();
        expect(signedMa(s({ currentUa: 0, currentAverageUa: 0 }))).toBeNull();
    });

    it("says whether the value used was scaled from mA", () => {
        expect(sampleScaled(s({ currentScaled: true }))).toBe(true);
        expect(sampleScaled(s({ currentUa: null, currentAverageScaled: true }))).toBe(true);
        expect(sampleScaled(s({ currentScaled: null }))).toBe(false);
        expect(sampleScaled(s({ status: "full", currentScaled: true }))).toBe(false);
    });

    it("a gauge that reads 0 gives no_current", () => {
        expect(summarizeCharge(times(30, s({ currentUa: 0, currentAverageUa: 0 })), 50))
            .toEqual({ kind: "unknown", reason: "no_current" });
    });

    it("a charge the system paused gives charge_paused, never slow", () => {
        expect(summarizeCharge(times(30, s({ status: "not_charging" })), 50))
            .toEqual({ kind: "unknown", reason: "charge_paused" });
        expect(summarizeCharge([...times(10, s()), s({ status: "not_charging" })], 50))
            .toEqual({ kind: "unknown", reason: "charge_paused" });
    });

    it("a scaled current on USB, or a mix of scaled and unscaled, gives unit_unsure", () => {
        expect(summarizeCharge(times(30, s({ currentUa: 5_000_000, currentScaled: true })), 50))
            .toEqual({ kind: "unknown", reason: "unit_unsure" });
        const mixed = [...times(15, s({ plugged: "ac", currentScaled: true })), ...times(15, s({ plugged: "ac" }))];
        expect(summarizeCharge(mixed, 50)).toEqual({ kind: "unknown", reason: "unit_unsure" });
        // A phone that reports mA keeps its verdict on a wall charger
        const ac = summarizeCharge(times(30, s({ plugged: "ac", currentUa: 1_200_000, currentScaled: true })), 50);
        expect(ac).toMatchObject({ kind: "verdict", verdict: "ok" });
        expect(summarizeCharge(times(30, s()), 50)).toMatchObject({ kind: "verdict" });
    });

    it("gives the verdict by the mean", () => {
        expect(verdictOf(499)).toBe("slow");
        expect(verdictOf(500)).toBe("ok");
        expect(verdictOf(1_499)).toBe("ok");
        expect(verdictOf(1_500)).toBe("fast");
        expect(verdictOf(-300)).toBe("slow");
    });

    it("a phone that reports charging as negative still measures an input", () => {
        expect(summarizeCharge(times(30, s({ currentUa: -1_200_000 })), 50)).toEqual({
            kind: "verdict", verdict: "ok", meanMa: 1200, voltageMv: 4200, plugged: "usb", samples: 30,
        });
    });

    it("no current measure gives unknown no_current, never a verdict", () => {
        expect(summarizeCharge(times(30, s({ currentUa: null, currentAverageUa: null })), 50))
            .toEqual({ kind: "unknown", reason: "no_current" });
    });

    it("gives unknown for every case that cannot conclude, a verdict otherwise", () => {
        const unknown = (samples: ChargeSample[], level: number | null = 50): ChargeResult =>
            summarizeCharge(samples, level);
        expect(unknown([s({ plugged: "none", status: "discharging" }), ...times(29, s())]))
            .toEqual({ kind: "unknown", reason: "not_plugged" });
        const changed = times(30, s());
        changed[9] = s({ plugged: "ac" });
        expect(unknown(changed)).toEqual({ kind: "unknown", reason: "unplugged" });
        expect(unknown(times(30, s()), 90)).toEqual({ kind: "unknown", reason: "nearly_full" });
        expect(unknown(times(30, s()), 89)).toMatchObject({ kind: "verdict" });
        expect(unknown(times(30, s()), null)).toMatchObject({ kind: "verdict" });
        expect(unknown([...times(29, s()), s({ status: "full" })]))
            .toEqual({ kind: "unknown", reason: "nearly_full" });
        expect(unknown([...times(19, s()), ...times(11, s({ status: "unknown" }))]))
            .toEqual({ kind: "unknown", reason: "too_few" });
        expect(unknown([...times(20, s()), ...times(10, s({ status: "unknown" }))]))
            .toMatchObject({ kind: "verdict", samples: 20 });
        const mixed = [...times(15, s({ currentUa: 2_000_000 })), ...times(15, s({ status: "discharging", currentUa: 400_000 }))];
        expect(unknown(mixed)).toMatchObject({ kind: "verdict", verdict: "ok", meanMa: 800 });
        expect(unknown(times(30, s({ plugged: "ac", currentUa: 1_600_000 }))))
            .toMatchObject({ kind: "verdict", verdict: "fast", plugged: "ac" });
        expect(unknown([])).toEqual({ kind: "unknown", reason: "no_current" });
    });

    it("the voltage is the rounded mean of the samples that give one", () => {
        const samples = [...times(10, s({ voltageMv: 4_100 })), ...times(10, s({ voltageMv: 4_201 })), ...times(10, s({ voltageMv: null }))];
        expect(summarizeCharge(samples, 50)).toMatchObject({ voltageMv: 4151 });
        expect(summarizeCharge(times(30, s({ voltageMv: null })), 50)).toMatchObject({ voltageMv: null });
    });

    it("picks the advice by the verdict and the source", () => {
        const v = (verdict: "slow" | "ok" | "fast", plugged: "usb" | "ac" | "wireless") =>
            ({ kind: "verdict" as const, verdict, meanMa: 0, voltageMv: null, plugged, samples: 30 });
        expect(adviceKey(v("slow", "usb"))).toBe("resources.charger.advice.slow_usb");
        expect(adviceKey(v("slow", "ac"))).toBe("resources.charger.advice.slow_other");
        expect(adviceKey(v("slow", "wireless"))).toBe("resources.charger.advice.slow_other");
        expect(adviceKey(v("ok", "usb"))).toBe("resources.charger.advice.ok");
        expect(adviceKey(v("fast", "ac"))).toBe("resources.charger.advice.fast");
    });

    it("keeps the last ten named results, newest first, and skips the damaged", () => {
        const entry = (i: number): ChargeEntry => ({ name: `cable ${i}`, at: 1_000 + i, plugged: "usb", verdict: "ok", meanMa: 900 });
        for (let i = 0; i < 11; i++) saveChargerEntry(entry(i));
        const kept = loadChargerHistory();
        expect(kept).toHaveLength(10);
        expect(kept[0].name).toBe("cable 10");
        expect(kept[9].name).toBe("cable 1");
        expect(removeChargerEntry(1_005).map((e) => e.at)).toEqual([1010, 1009, 1008, 1007, 1006, 1004, 1003, 1002, 1001]);
        expect(loadChargerHistory()).toHaveLength(9);

        localStorage.setItem(HISTORY_KEY, "{");
        expect(loadChargerHistory()).toEqual([]);
        localStorage.setItem(HISTORY_KEY, JSON.stringify({ name: "x" }));
        expect(loadChargerHistory()).toEqual([]);
        localStorage.setItem(HISTORY_KEY, JSON.stringify([
            { at: 1, plugged: "usb", verdict: "ok", meanMa: 900 },
            { name: "a", at: 2, plugged: "usb", verdict: "great", meanMa: 900 },
            null,
            { name: "b", at: 3, plugged: "ac", verdict: "fast", meanMa: 1_800 },
        ]));
        expect(loadChargerHistory()).toEqual([{ name: "b", at: 3, plugged: "ac", verdict: "fast", meanMa: 1_800 }]);
    });

    it("cleans a name: trimmed, inner spaces collapsed, forty characters at most", () => {
        expect(cleanName("  câble   bleu ")).toBe("câble bleu");
        expect(cleanName("a".repeat(41))).toBe("a".repeat(40));
        expect(cleanName("   ")).toBeNull();
    });
});

describe("measureCharge", () => {
    it("reads thirty times with a pause between two reads", async () => {
        const read = vi.fn(async () => s());
        const sleep = vi.fn(async () => undefined);
        chargerClock.sleep = sleep;
        const done: number[] = [];
        const samples = await measureCharge(read, { onSample: (n) => done.push(n), cancelled: () => false });
        expect(samples).toHaveLength(30);
        expect(read).toHaveBeenCalledTimes(30);
        expect(done).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
        expect(sleep).toHaveBeenCalledTimes(29);
        expect(sleep).toHaveBeenCalledWith(SAMPLE_MS);
    });

    it("a cancel gives null and reads no more", async () => {
        const read = vi.fn(async () => s());
        const samples = await measureCharge(read, { onSample: () => undefined, cancelled: () => read.mock.calls.length >= 5 });
        expect(samples).toBeNull();
        expect(read).toHaveBeenCalledTimes(5);
    });

    it("stops at the first sample that already decides an unknown", async () => {
        const run = async (at: number, over: Partial<ChargeSample>) => {
            let n = 0;
            const read = vi.fn(async () => (++n === at ? s(over) : s()));
            const samples = await measureCharge(read, { onSample: () => undefined, cancelled: () => false });
            return { samples, reads: read.mock.calls.length };
        };
        expect(await run(4, { plugged: "ac" })).toMatchObject({ reads: 4 });
        expect((await run(4, { plugged: "ac" })).samples).toHaveLength(4);
        expect((await run(3, { status: "full" })).samples).toHaveLength(3);
        expect((await run(2, { status: "not_charging" })).samples).toHaveLength(2);

        const sleep = vi.fn(async () => undefined);
        chargerClock.sleep = sleep;
        const first = await run(1, { plugged: "none", status: "discharging" });
        expect(first.samples).toHaveLength(1);
        expect(first.reads).toBe(1);
        expect(sleep).not.toHaveBeenCalled();
    });
});

describe("ChargerTestComponent", () => {
    it("Mesurer reads the port thirty times, then gives the verdict and its advice", async () => {
        const step = gate();
        let sleeps = 0;
        chargerClock.sleep = async () => {
            if (++sleeps === 1) await step.promise;
        };
        await mountCard();
        expect(card().querySelector("[role=progressbar]")).toBeNull();
        await click(button("measure"));
        // Running: the button waits, the progress says the second
        expect(button("measure").disabled).toBe(true);
        expect(button("measure").getAttribute("aria-busy")).toBe("true");
        const bar = card().querySelector<HTMLElement>("[role=progressbar]");
        expect(bar?.getAttribute("aria-valuemin")).toBe("0");
        expect(bar?.getAttribute("aria-valuemax")).toBe("30");
        expect(bar?.getAttribute("aria-valuenow")).toBe("1");
        expect(bar?.textContent).toContain(t("resources.charger.progress", { s: 1 }));
        step.open();
        await settle();
        expect(mock.hw.getUsbPort).toHaveBeenCalledTimes(30);
        expect(stats.getBattery).toHaveBeenCalledTimes(1);
        const text = resultText();
        expect(text).toContain(t("resources.charger.verdict.ok"));
        expect(text).toContain("1200 mA");
        expect(text).toContain(t("resources.charger.advice.ok"));
        expect(text).toContain(t("resources.usb.source.usb"));
        expect(button("measure").disabled).toBe(false);
        expect(button("measure").getAttribute("aria-busy")).toBe("false");
    });

    it("not plugged: says so after one read", async () => {
        mock.hw.getUsbPort.mockImplementation(async () => usbPort({ plugged: "none", status: "discharging" }));
        await mountCard();
        await click(button("measure"));
        expect(resultText()).toContain(t("resources.charger.unknown.title"));
        expect(resultText()).toContain(t("resources.charger.unknown.not_plugged"));
        expect(mock.hw.getUsbPort).toHaveBeenCalledTimes(1);
    });

    it("a failed read says the port is unavailable", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        mock.hw.getUsbPort.mockRejectedValue(new Error("read_failed"));
        await mountCard();
        await click(button("measure"));
        expect(resultText()).toContain(t("resources.unavailable"));
        expect(button("measure").disabled).toBe(false);
    });

    it("the screen stays on during the measure, its brightness untouched", async () => {
        await mountCard();
        await click(button("measure"));
        expect(keep.setEnabled.mock.calls.map((c) => c[0])).toEqual([{ enabled: true }, { enabled: false }]);
        expect(keep.setBrightness).not.toHaveBeenCalled();
    });

    it("the page going inactive interrupts the measure", async () => {
        const step = gate();
        chargerClock.sleep = () => step.promise;
        await mountCard();
        await click(button("measure"));
        expect(mock.hw.getUsbPort).toHaveBeenCalledTimes(1);
        parent.state.active = false;
        await settle();
        expect(resultText()).toContain(t("resources.charger.unknown.interrupted"));
        step.open();
        await settle();
        expect(mock.hw.getUsbPort).toHaveBeenCalledTimes(1);
        expect(resultText()).toContain(t("resources.charger.unknown.interrupted"));
        expect(keep.setEnabled.mock.calls.map((c) => c[0])).toEqual([{ enabled: true }, { enabled: false }]);
    });

    it("Arrêter interrupts the measure", async () => {
        const step = gate();
        chargerClock.sleep = () => step.promise;
        await mountCard();
        await click(button("measure"));
        await click(button("stop"));
        expect(resultText()).toContain(t("resources.charger.unknown.interrupted"));
        expect(card().querySelector("[data-charger=stop]")).toBeNull();
        step.open();
        await settle();
        expect(mock.hw.getUsbPort).toHaveBeenCalledTimes(1);
    });

    it("the card's removal stops the measure and gives the screen back", async () => {
        const step = gate();
        chargerClock.sleep = () => step.promise;
        await mountCard();
        await click(button("measure"));
        parent.state.shown = false;
        await settle();
        step.open();
        await settle();
        expect(mock.hw.getUsbPort).toHaveBeenCalledTimes(1);
        expect(keep.setEnabled.mock.calls.map((c) => c[0])).toEqual([{ enabled: true }, { enabled: false }]);
    });

    it("a named result is kept and listed; delete removes it", async () => {
        await mountCard();
        expect(card().textContent).toContain(t("resources.charger.history_empty"));
        await click(button("measure"));
        await typeName("câble bleu");
        await click(button("save"));
        expect(loadChargerHistory()).toEqual([
            expect.objectContaining({ name: "câble bleu", verdict: "ok", meanMa: 1200, plugged: "usb" }),
        ]);
        const items = card().querySelectorAll<HTMLElement>("ul.devres__charger-history > li[data-at]");
        expect(items).toHaveLength(1);
        expect(items[0].textContent).toContain("câble bleu");
        const del = items[0].querySelector<HTMLButtonElement>("button[data-delete]");
        expect(del?.getAttribute("aria-label")).toContain("câble bleu");
        if (!del) throw new Error("no delete button");
        await click(del);
        expect(card().querySelectorAll("ul.devres__charger-history > li")).toHaveLength(0);
        expect(card().textContent).toContain(t("resources.charger.history_empty"));
        expect(loadChargerHistory()).toEqual([]);
    });

    it("an unknown result offers no name and no save", async () => {
        mock.hw.getUsbPort.mockImplementation(async () => usbPort({ currentUa: null, currentAverageUa: null }));
        await mountCard();
        await click(button("measure"));
        expect(resultText()).toContain(t("resources.charger.unknown.no_current"));
        expect(card().querySelector("input#devres-charger-name")).toBeNull();
        expect(card().querySelector("[data-charger=save]")).toBeNull();
    });

    it("save stays disabled while the name is empty", async () => {
        await mountCard();
        await click(button("measure"));
        expect(nameInput().getAttribute("maxlength")).toBe("40");
        expect(button("save").disabled).toBe(true);
        await typeName("   ");
        expect(button("save").disabled).toBe(true);
        await typeName("câble rouge");
        expect(button("save").disabled).toBe(false);
    });
});
