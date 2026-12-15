import { describe, expect, it, vi } from "vitest";
import { Events } from "../constants/events";
import { MapSettingsComponent } from "../components/map/settings/map_settings_component";
import { applyPatch, BUILTIN_PROFILES, cleanPatch } from "../services/map/mapProfiles";

/** A store holding overrides in memory, with the real merge and clean rules. */
function fakeStore(prefs: { upload?: boolean; simplifyM?: number } = {}) {
    const overrides: Record<string, any> = {};
    let north = "true";
    let active = "walk";
    let upload = prefs.upload ?? true;
    let simplifyM = prefs.simplifyM ?? 5;
    return {
        overrides,
        listProfiles: vi.fn(async () =>
            BUILTIN_PROFILES.map((b) => applyPatch(b, overrides[b.id] ?? {}))),
        saveProfileOverride: vi.fn(async (id: string, patch: any) => {
            overrides[id] = { ...(overrides[id] ?? {}), ...cleanPatch(patch) };
        }),
        resetProfile: vi.fn(async (id: string) => { delete overrides[id]; }),
        getActiveProfileId: vi.fn(async () => active),
        setActiveProfileId: vi.fn(async (id: string) => { active = id; }),
        getNorth: vi.fn(async () => north),
        setNorth: vi.fn(async (n: string) => { north = n; }),
        getTrackUploadEnabled: vi.fn(async () => upload),
        setTrackUploadEnabled: vi.fn(async (on: boolean) => { upload = on; }),
        getTrackSimplifyM: vi.fn(async () => simplifyM),
        setTrackSimplifyM: vi.fn(async (m: number) => { simplifyM = m; }),
    };
}

async function make(
    prefs: { upload?: boolean; simplifyM?: number } = {},
    servers: () => Promise<Set<string>> = async () => new Set(),
) {
    const store = fakeStore(prefs);
    const c = new (MapSettingsComponent as any)();
    c.env = {
        mapStore: store,
        databaseService: { getLiveSyncConfigIds: servers },
        eventBus: { trigger: vi.fn() },
    };
    c.state = {
        profiles: [], activeId: "walk", north: "true", form: null, error: "",
        hasServer: false, trackUpload: true, simplifyM: 5,
    };
    await c.load();
    return { c, store };
}

const input = (value: string) => ({ target: { value } });

describe("MapSettingsComponent", () => {
    it("saves only the changed fields", async () => {
        const { c, store } = await make();
        c.onEdit("car");
        c.onField("pitch", input("45"));
        await c.onSave();
        expect(store.saveProfileOverride).toHaveBeenCalledTimes(1);
        expect(store.saveProfileOverride).toHaveBeenCalledWith("car", { pitch: 45 });
        expect(c.state.form).toBeNull();
        expect(c.state.profiles.find((p: any) => p.id === "car").pitch).toBe(45);
    });

    it("refuses a pitch over 60", async () => {
        const { c, store } = await make();
        c.onEdit("car");
        c.onField("pitch", input("61"));
        await c.onSave();
        expect(c.state.error).toBe("L'inclinaison va de 0 à 60°");
        expect(store.saveProfileOverride).not.toHaveBeenCalled();
        expect(c.state.form).not.toBeNull();
    });

    it("refuses a follow zoom out of 2 to 20 and accepts an empty one as null", async () => {
        const { c, store } = await make();
        c.onEdit("walk");
        c.onField("followZoom", input("21"));
        await c.onSave();
        expect(c.state.error).toBe("Le zoom va de 2 à 20");
        expect(store.saveProfileOverride).not.toHaveBeenCalled();
        c.onField("followZoom", input(""));
        await c.onSave();
        expect(store.saveProfileOverride).toHaveBeenCalledWith("walk", { followZoom: null });
    });

    it("opens the compass calibration", async () => {
        const { c } = await make();
        c.onCalibrate();
        expect(c.env.eventBus.trigger).toHaveBeenCalledWith(Events.ROUTER_NAVIGATION, { url: "/map/compass" });
    });

    it("resets a profile", async () => {
        const { c, store } = await make();
        c.onEdit("car");
        c.onField("pitch", input("45"));
        await c.onSave();
        expect(c.isOverridden(c.state.profiles.find((p: any) => p.id === "car"))).toBe(true);
        await c.onReset("car");
        expect(store.resetProfile).toHaveBeenCalledWith("car");
        expect(c.isOverridden(c.state.profiles.find((p: any) => p.id === "car"))).toBe(false);
    });

    it("stores magnetic north", async () => {
        const { c, store } = await make();
        await c.onNorth("magnetic");
        expect(store.setNorth).toHaveBeenCalledWith("magnetic");
        expect(c.state.north).toBe("magnetic");
    });

    it("reads the Odoo settings only as stored", async () => {
        const { c } = await make({ upload: false, simplifyM: 15 }, async () => new Set(["cfg1"]));
        expect({ hasServer: c.state.hasServer, trackUpload: c.state.trackUpload, simplifyM: c.state.simplifyM })
            .toEqual({ hasServer: true, trackUpload: false, simplifyM: 15 });
    });

    it("hides the Odoo settings when the servers cannot be read", async () => {
        const { c } = await make({}, async () => { throw new Error("db closed"); });
        expect(c.state.hasServer).toBe(false);
        expect(c.state.profiles.length).toBe(3);
    });

    it("stores the switch and the tolerance in the state", async () => {
        const { c, store } = await make({}, async () => new Set(["cfg1"]));
        await c.onTrackUpload(false);
        await c.onSimplify(50);
        expect(store.setTrackUploadEnabled).toHaveBeenCalledWith(false);
        expect(store.setTrackSimplifyM).toHaveBeenCalledWith(50);
        expect({ trackUpload: c.state.trackUpload, simplifyM: c.state.simplifyM })
            .toEqual({ trackUpload: false, simplifyM: 50 });
    });

    it("activates a profile", async () => {
        const { c, store } = await make();
        await c.onActivate("bike");
        expect(store.setActiveProfileId).toHaveBeenCalledWith("bike");
        expect(c.state.activeId).toBe("bike");
    });
});
