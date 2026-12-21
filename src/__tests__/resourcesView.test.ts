import { describe, it, expect, beforeEach } from "vitest";
import {
    DEFAULT_OPEN,
    SECTION_IDS,
    OPEN_SECTIONS_KEY,
    loadOpenSections,
    saveOpenSections,
    fmtSensorValues,
    gnssFailure,
    isLocationServicesOff,
    signalBars,
} from "../components/options/resources/resources_view";
import { readGpuRenderer, resetGpuRendererCache } from "../components/options/resources/gpu_renderer";

/** localStorage reduced to what the helpers use. */
function memoryStorage(initial: Record<string, string> = {}) {
    const store = new Map(Object.entries(initial));
    return {
        store,
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
    };
}

describe("open sections preference", () => {
    it("opens the cheap sections and keeps sensors and GPS closed by default", () => {
        expect(loadOpenSections(memoryStorage())).toEqual(DEFAULT_OPEN);
        expect(DEFAULT_OPEN.sensors).toBe(false);
        expect(DEFAULT_OPEN.gps).toBe(false);
        expect(DEFAULT_OPEN.system).toBe(true);
    });

    it("ends with Matériel, closed by default", () => {
        expect(SECTION_IDS[SECTION_IDS.length - 1]).toBe("hardware");
        expect(DEFAULT_OPEN.hardware).toBe(false);
    });

    it("remembers each section on its own", () => {
        const storage = memoryStorage();
        saveOpenSections({ ...DEFAULT_OPEN, sensors: true, battery: false }, storage);
        const back = loadOpenSections(storage);
        expect(back.sensors).toBe(true);
        expect(back.battery).toBe(false);
        expect(back.gps).toBe(false);
    });

    it("ignores a damaged or partial value, section by section", () => {
        expect(loadOpenSections(memoryStorage({ [OPEN_SECTIONS_KEY]: "{oops" }))).toEqual(DEFAULT_OPEN);
        const partial = loadOpenSections(
            memoryStorage({ [OPEN_SECTIONS_KEY]: JSON.stringify({ gps: true, system: "yes", other: true }) }),
        );
        expect(partial).toEqual({ ...DEFAULT_OPEN, gps: true });
        expect(Object.keys(partial).sort()).toEqual([...SECTION_IDS].sort());
    });

    it("a storage that throws gives the defaults and saving does not throw", () => {
        const broken = {
            getItem: () => { throw new Error("no storage"); },
            setItem: () => { throw new Error("no storage"); },
        };
        expect(loadOpenSections(broken)).toEqual(DEFAULT_OPEN);
        expect(() => saveOpenSections(DEFAULT_OPEN, broken)).not.toThrow();
    });
});

describe("sensor values", () => {
    it("joins the values with their unit, two decimals at most", () => {
        expect(fmtSensorValues([0.1234, -9.81, 3], "m/s²")).toBe("0.12 · -9.81 · 3 m/s²");
        expect(fmtSensorValues([1013.25], "hPa")).toBe("1013.25 hPa");
        expect(fmtSensorValues([1], "")).toBe("1");
    });

    it("shows a non-finite reading as a dash", () => {
        expect(fmtSensorValues([null, 2], "µT")).toBe("— · 2 µT");
        expect(fmtSensorValues([], "lx")).toBe("—");
    });
});

describe("signal bars", () => {
    it("lights as many of the four bars as the level", () => {
        expect(signalBars(0)).toEqual([false, false, false, false]);
        expect(signalBars(3)).toEqual([true, true, true, false]);
        expect(signalBars(4)).toEqual([true, true, true, true]);
        expect(signalBars(9)).toEqual([true, true, true, true]);
        expect(signalBars(null)).toEqual([false, false, false, false]);
    });
});

describe("GNSS start failure", () => {
    it("maps each rejection to what the GPS section shows", () => {
        expect(gnssFailure(new Error("no_location_permission"))).toBe("permission");
        expect(gnssFailure(new Error("location_disabled"))).toBe("location_disabled");
        expect(gnssFailure(new Error("no_gnss"))).toBe("unavailable");
        expect(gnssFailure("whatever")).toBe("unavailable");
        expect(gnssFailure({ message: "no_location_permission" })).toBe("permission");
    });
});

describe("location services off", () => {
    it("recognises the Geolocation error by its code or its message", () => {
        expect(isLocationServicesOff({ code: "OS-PLUG-GLOC-0007", message: "x" })).toBe(true);
        expect(isLocationServicesOff(new Error("Location services are not enabled."))).toBe(true);
        expect(isLocationServicesOff(new Error("User denied location permission"))).toBe(false);
        expect(isLocationServicesOff("Location services are not enabled.")).toBe(false);
        expect(isLocationServicesOff(null)).toBe(false);
    });
});

describe("GPU renderer name", () => {
    beforeEach(() => resetGpuRendererCache());

    /** A document whose canvas gives `gl`. */
    function docWith(gl: unknown) {
        const getContext = (kind: string) => (kind === "webgl" ? gl : null);
        return { createElement: () => ({ getContext }) } as unknown as Document;
    }

    it("reads the unmasked renderer and releases the context", () => {
        let lost = 0;
        const gl = {
            RENDERER: 7937,
            getExtension: (name: string) =>
                name === "WEBGL_debug_renderer_info"
                    ? { UNMASKED_RENDERER_WEBGL: 37446 }
                    : name === "WEBGL_lose_context" ? { loseContext: () => { lost++; } } : null,
            getParameter: (p: number) => (p === 37446 ? " Adreno (TM) 640 " : "WebKit WebGL"),
        };
        expect(readGpuRenderer(docWith(gl))).toBe("Adreno (TM) 640");
        expect(lost).toBe(1);
    });

    it("falls back to RENDERER without the debug extension", () => {
        const gl = { RENDERER: 7937, getExtension: () => null, getParameter: () => "Mali-G78" };
        expect(readGpuRenderer(docWith(gl))).toBe("Mali-G78");
    });

    it("is null without WebGL, and is read only once", () => {
        let created = 0;
        const doc = { createElement: () => { created++; return { getContext: () => null }; } } as unknown as Document;
        expect(readGpuRenderer(doc)).toBeNull();
        expect(readGpuRenderer(doc)).toBeNull();
        expect(created).toBe(1);
    });

    it("is null when WebGL throws", () => {
        const doc = { createElement: () => { throw new Error("no canvas"); } } as unknown as Document;
        expect(readGpuRenderer(doc)).toBeNull();
    });
});
