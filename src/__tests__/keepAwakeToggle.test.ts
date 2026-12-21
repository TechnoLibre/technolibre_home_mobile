import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// vitest.config.ts aliases @capacitor/core to src/__mocks__, whose
// registerPlugin resolves each method against __setPluginMock.
import { __setPluginMock, __clearPluginMocks } from "../__mocks__/@capacitor/core";
import { KEEP_AWAKE_STORAGE_KEY } from "../services/keepAwakePreference";
import { OptionsKeepAwakeComponent } from "../components/options/keep_awake/options_keep_awake_component";

/** localStorage does not exist in the node environment; i18n reads it. */
function stubStorage(initial: Record<string, string> = {}): Map<string, string> {
    const store = new Map(Object.entries({ app_lang: "en", ...initial }));
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
    });
    return store;
}

function panel(): any {
    return new (OptionsKeepAwakeComponent as any)();
}

describe("Options › Sleep › prevent sleep", () => {
    beforeEach(() => {
        __clearPluginMocks();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("stores and shows the state the plugin answers", async () => {
        const store = stubStorage();
        const setEnabled = vi.fn(async () => ({ enabled: true }));
        __setPluginMock("KeepAwakePlugin", { setEnabled });
        const c = panel();
        const box = { checked: true };

        await c.onToggle({ target: box });

        expect(setEnabled).toHaveBeenCalledWith({ enabled: true });
        expect(box.checked).toBe(true);
        expect(c.state.enabled).toBe(true);
        expect(store.get(KEEP_AWAKE_STORAGE_KEY)).toBe("true");
    });

    it("a refused change puts the box back", async () => {
        const store = stubStorage();
        __setPluginMock("KeepAwakePlugin", {
            setEnabled: vi.fn(async () => ({ enabled: false })),
        });
        const c = panel();
        const box = { checked: true };

        await c.onToggle({ target: box });

        expect(box.checked).toBe(false);
        expect(c.state.enabled).toBe(false);
        expect(store.get(KEEP_AWAKE_STORAGE_KEY)).toBe("false");
    });

    it("a rejected call puts the box back and shows the error", async () => {
        stubStorage();
        __setPluginMock("KeepAwakePlugin", {
            setEnabled: vi.fn(async () => { throw new Error("no_activity"); }),
        });
        const c = panel();
        expect(c.state.enabled).toBe(false);
        const box = { checked: true };

        await c.onToggle({ target: box });

        expect(box.checked).toBe(false);
        expect(c.state.enabled).toBe(false);
        expect(c.state.error).toBe("no_activity");
    });

    it("mounting shows the stored choice without calling the plugin", () => {
        stubStorage({ [KEEP_AWAKE_STORAGE_KEY]: "true" });
        const setEnabled = vi.fn(async (o: { enabled: boolean }) => o);
        __setPluginMock("KeepAwakePlugin", { setEnabled });
        const c = panel();

        c.showStored();

        expect(c.state.enabled).toBe(true);
        expect(setEnabled).not.toHaveBeenCalled();
    });
});
