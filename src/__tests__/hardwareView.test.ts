import { describe, it, expect } from "vitest";
import {
    FREE_OS_GUIDE_ROUTE,
    REPAIR_GUIDE_ROUTE,
    TORCH_ROUTE,
    audioDirection,
    fmtApertures,
    fmtFocals,
    fmtFov,
    fmtMegapixels,
    fmtSampleRates,
    VIBRATE_MODES,
    hasDepthSensor,
    isPressKey,
    vibrateMode,
} from "../components/options/resources/hardware_view";
import { PRESENCE_KEYS } from "../plugins/hardwarePlugin";
import type { AudioDevice, CameraInfo } from "../plugins/hardwarePlugin";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";

function camera(over: Partial<CameraInfo> = {}): CameraInfo {
    return {
        id: "0", facing: "back", megapixels: 12.2, focalLengthsMm: [4.38], apertures: [1.8],
        horizontalFovDeg: 65, flash: true, ois: true, level: "full", capabilities: [],
        physicalIds: [], previewable: true, ...over,
    };
}

function audio(input: boolean, output: boolean): AudioDevice {
    return {
        id: 1, kind: "wired", type: 3, productName: "Test", input, output,
        channelCounts: [], sampleRates: [],
    };
}

describe("hardware section formatters", () => {
    it("routes the torch page and the two guides", () => {
        expect(TORCH_ROUTE).toBe("/options/torch");
        expect(REPAIR_GUIDE_ROUTE).toBe("/options/resources/hardware/repair");
        expect(FREE_OS_GUIDE_ROUTE).toBe("/options/resources/hardware/free-os");
    });

    it("writes megapixels with one decimal", () => {
        expect(fmtMegapixels(12.19)).toBe("12.2 MP");
        expect(fmtMegapixels(null)).toBeNull();
    });

    it("joins the focal lengths, two decimals at most", () => {
        expect(fmtFocals([4.459])).toBe("4.46 mm");
        expect(fmtFocals([4.38, 6])).toBe("4.38 mm · 6 mm");
        expect(fmtFocals([])).toBeNull();
    });

    it("writes the apertures as f-numbers", () => {
        expect(fmtApertures([1.8])).toBe("f/1.8");
        expect(fmtApertures([1.8, 2.4])).toBe("f/1.8 · f/2.4");
        expect(fmtApertures([])).toBeNull();
    });

    it("rounds the field of view to the degree", () => {
        expect(fmtFov(65.04)).toBe("65°");
        expect(fmtFov(null)).toBeNull();
    });

    it("finds a depth sensor only through the depth capability", () => {
        expect(hasDepthSensor([camera(), camera({ id: "1", capabilities: ["raw"] })])).toBe(false);
        expect(hasDepthSensor([camera(), camera({ id: "2", capabilities: ["depth"], previewable: false })])).toBe(true);
        expect(hasDepthSensor([])).toBe(false);
    });

    it("reads the audio direction", () => {
        expect(audioDirection(audio(true, false))).toBe("in");
        expect(audioDirection(audio(false, true))).toBe("out");
        expect(audioDirection(audio(true, true))).toBe("both");
    });

    it("writes the sample rates in kHz", () => {
        expect(fmtSampleRates([44100, 48000])).toBe("44.1 · 48 kHz");
        expect(fmtSampleRates([])).toBeNull();
    });
});

describe("vibrator test modes", () => {
    it("offers hold, pulse and pattern, hold first and by default", () => {
        expect([...VIBRATE_MODES]).toEqual(["hold", "pulse", "pattern"]);
        expect(vibrateMode("pulse")).toBe("pulse");
        expect(vibrateMode("pattern")).toBe("pattern");
        expect(vibrateMode("hold")).toBe("hold");
        expect(vibrateMode("")).toBe("hold");
        expect(vibrateMode("burst")).toBe("hold");
    });

    it("presses on Space and Enter only", () => {
        expect(isPressKey(" ")).toBe(true);
        expect(isPressKey("Enter")).toBe(true);
        expect(isPressKey("a")).toBe(false);
        expect(isPressKey("Tab")).toBe(false);
        expect(isPressKey("Escape")).toBe(false);
    });

    it("labels the modes Maintenir, Impulsion, Motif in French", () => {
        expect(VIBRATE_MODES.map((m) => fr[`resources.hw.vibrator.mode.${m}`])).toEqual(["Maintenir", "Impulsion", "Motif"]);
        expect(VIBRATE_MODES.map((m) => en[`resources.hw.vibrator.mode.${m}`])).toEqual(["Hold", "Pulse", "Pattern"]);
    });
});

describe("hardware section keys built at runtime", () => {
    // These keys are built from a native value, so the literal-call check of
    // i18nKeyUsage cannot see them: each one is listed here instead.
    const dynamic = [
        ...["back", "front", "external", "unknown"].map((f) => `resources.hw.facing.${f}`),
        ...["legacy", "limited", "full", "level_3", "external", "unknown"].map((l) => `resources.hw.level.${l}`),
        ...["raw", "depth", "logical_multi_camera", "motion_tracking", "ultra_high_resolution", "monochrome"]
            .map((c) => `resources.hw.capability.${c}`),
        ...["click", "double_click", "tick", "heavy_click"].map((e) => `resources.hw.effect.${e}`),
        ...["speaker", "earpiece", "builtin_mic", "wired", "bluetooth", "usb", "hdmi", "telephony", "hearing_aid", "other"]
            .map((k) => `resources.hw.audio.kind.${k}`),
        ...["in", "out", "both"].map((d) => `resources.hw.audio.dir.${d}`),
        ...["on", "off", "unavailable"].map((s) => `resources.hw.torch.${s}`),
        ...PRESENCE_KEYS.map((k) => `resources.hw.presence.${k}`),
        ...VIBRATE_MODES.flatMap((m) => [`resources.hw.vibrator.mode.${m}`, `resources.hw.vibrator.mode.${m}.hint`]),
    ];

    it("exist in both dictionaries", () => {
        const missing = dynamic.filter((k) => !(k in fr) || !(k in en));
        expect(missing).toEqual([]);
    });
});
