import { describe, expect, it, vi } from "vitest";
import { MapSettingsComponent } from "../components/map/settings/map_settings_component";
import { applyPatch, BUILTIN_PROFILES, cleanPatch } from "../services/map/mapProfiles";

/** A store holding overrides in memory, with the real merge and clean rules. */
function fakeStore() {
    const overrides: Record<string, any> = {};
    let north = "true";
    let active = "walk";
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
    };
}

async function make() {
    const store = fakeStore();
    const c = new (MapSettingsComponent as any)();
    c.env = { mapStore: store };
    c.state = { profiles: [], activeId: "walk", north: "true", form: null, error: "" };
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

    it("activates a profile", async () => {
        const { c, store } = await make();
        await c.onActivate("bike");
        expect(store.setActiveProfileId).toHaveBeenCalledWith("bike");
        expect(c.state.activeId).toBe("bike");
    });
});
