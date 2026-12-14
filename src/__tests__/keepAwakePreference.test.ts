import { afterEach, describe, expect, it, vi } from "vitest";

import {
    KEEP_AWAKE_STORAGE_KEY,
    restoreKeepAwakeAtBoot,
    storedKeepAwake,
} from "../services/keepAwakePreference";

function storage(entries: Record<string, string> = {}): Pick<Storage, "getItem"> {
    return { getItem: (k: string) => entries[k] ?? null };
}

describe("keepAwakePreference", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("reads only \"true\" as on", () => {
        expect(storedKeepAwake(storage({ [KEEP_AWAKE_STORAGE_KEY]: "true" }))).toBe(true);
        expect(storedKeepAwake(storage({ [KEEP_AWAKE_STORAGE_KEY]: "false" }))).toBe(false);
        expect(storedKeepAwake(storage({ [KEEP_AWAKE_STORAGE_KEY]: "yes" }))).toBe(false);
        expect(storedKeepAwake(storage())).toBe(false);
    });

    it("re-applies a stored true at start", async () => {
        const setEnabled = vi.fn(async (o: { enabled: boolean }) => o);
        const r = await restoreKeepAwakeAtBoot(
            { setEnabled },
            storage({ [KEEP_AWAKE_STORAGE_KEY]: "true" }),
        );
        expect(setEnabled).toHaveBeenCalledTimes(1);
        expect(setEnabled).toHaveBeenCalledWith({ enabled: true });
        expect(r).toBe(true);
    });

    it("leaves the flag alone when nothing or false is stored", async () => {
        const setEnabled = vi.fn(async (o: { enabled: boolean }) => o);
        expect(await restoreKeepAwakeAtBoot({ setEnabled }, storage())).toBe(false);
        expect(await restoreKeepAwakeAtBoot(
            { setEnabled },
            storage({ [KEEP_AWAKE_STORAGE_KEY]: "false" }),
        )).toBe(false);
        expect(setEnabled).not.toHaveBeenCalled();
    });

    it("a rejected call is logged, not thrown", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const setEnabled = vi.fn(async () => { throw new Error("no_activity"); });
        const r = await restoreKeepAwakeAtBoot(
            { setEnabled },
            storage({ [KEEP_AWAKE_STORAGE_KEY]: "true" }),
        );
        expect(r).toBe(false);
        expect(warn).toHaveBeenCalledTimes(1);
    });
});
