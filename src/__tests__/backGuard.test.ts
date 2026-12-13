import { beforeEach, describe, expect, it, vi } from "vitest";

type BackGuard = typeof import("../js/backGuard");

let guard: BackGuard;

/** A fresh module per test: the block count is module state. */
beforeEach(async () => {
    vi.resetModules();
    guard = await import("../js/backGuard");
});

function nav() {
    return { back: vi.fn(), exit: vi.fn() };
}

describe("backGuard", () => {
    it("back goes back when it can, else exits", () => {
        const a = nav();
        guard.androidBack({ canGoBack: true }, a);
        expect(a.back).toHaveBeenCalledTimes(1);
        expect(a.exit).not.toHaveBeenCalled();
        const b = nav();
        guard.androidBack({ canGoBack: false }, b);
        expect(b.exit).toHaveBeenCalledTimes(1);
        expect(b.back).not.toHaveBeenCalled();
    });

    it("blocked back does nothing", () => {
        guard.blockBack();
        expect(guard.isBackBlocked()).toBe(true);
        const n = nav();
        guard.androidBack({ canGoBack: true }, n);
        guard.androidBack({ canGoBack: false }, n);
        expect(n.back).not.toHaveBeenCalled();
        expect(n.exit).not.toHaveBeenCalled();
    });

    it("two blocks need two releases; a release is idempotent", () => {
        expect(guard.isBackBlocked()).toBe(false);
        const releaseA = guard.blockBack();
        const releaseB = guard.blockBack();
        releaseA();
        releaseA();
        expect(guard.isBackBlocked()).toBe(true);
        releaseB();
        expect(guard.isBackBlocked()).toBe(false);
        const n = nav();
        guard.androidBack({ canGoBack: true }, n);
        expect(n.back).toHaveBeenCalledTimes(1);
    });
});
