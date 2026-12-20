import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mounted, unmounted, env } = vi.hoisted(() => ({
    // The lifecycle callbacks, run by the test when it chooses.
    mounted: [] as Array<() => void>,
    unmounted: [] as Array<() => void>,
    env: { eventBus: new EventTarget() as EventTarget | undefined, throws: false },
}));

vi.mock("@odoo/owl", () => ({
    onMounted: (cb: () => void) => mounted.push(cb),
    onWillUnmount: (cb: () => void) => unmounted.push(cb),
    useEnv: () => {
        if (env.throws) throw new Error("no component");
        return { eventBus: env.eventBus };
    },
}));

import { returnToOptionsAt, useOptionsFold, type FoldHost } from "../components/options/fold/optionsFold";
import { Events } from "../constants/events";

/** A section's own open flag, with the calls its fold made to set it. */
function makeHost(open = false): FoldHost & { open: boolean; calls: boolean[] } {
    const host = {
        open,
        calls: [] as boolean[],
        isOpen: () => host.open,
        setOpen: (value: boolean) => {
            host.calls.push(value);
            host.open = value;
        },
    };
    return host;
}

/** The animation frames asked for, run one at a time by the test. */
const frames = {
    queue: [] as Array<() => void>,
    runOne(): void {
        const cb = frames.queue.shift();
        cb?.();
    },
};

let scrollIntoView: ReturnType<typeof vi.fn>;
let heard: string[];

const announce = (id: string) =>
    env.eventBus!.dispatchEvent(new CustomEvent(Events.OPTIONS_FOLD_OPENED, { detail: { id } }));

beforeEach(() => {
    mounted.length = 0;
    unmounted.length = 0;
    env.eventBus = new EventTarget();
    env.throws = false;
    frames.queue.length = 0;
    heard = [];
    env.eventBus.addEventListener(Events.OPTIONS_FOLD_OPENED, (ev) => heard.push((ev as CustomEvent).detail.id));
    scrollIntoView = vi.fn();
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
        frames.queue.push(cb);
        return frames.queue.length;
    });
    vi.stubGlobal("document", {
        getElementById: vi.fn((id: string) => (id === "a" ? { scrollIntoView } : null)),
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

/** A fold of section `id` on `host`, mounted. */
function mountFold(id: string, host: FoldHost) {
    const fold = useOptionsFold(id, host);
    mounted.at(-1)?.();
    return fold;
}

describe("useOptionsFold", () => {
    it("open() opens, announces its id and scrolls its header to the top on the second frame", () => {
        const host = makeHost();
        const fold = mountFold("a", host);
        fold.open();
        expect(host.open).toBe(true);
        expect(heard).toEqual(["a"]);
        frames.runOne();
        expect(scrollIntoView).not.toHaveBeenCalled();
        frames.runOne();
        expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    });

    it("closes when another section announces, and never re-sets an already closed one", () => {
        const host = makeHost();
        mountFold("a", host).open();
        announce("b");
        expect(host.calls).toEqual([true, false]);
        expect(host.open).toBe(false);

        const closed = makeHost();
        mountFold("c", closed);
        announce("d");
        expect(closed.calls).toEqual([]);
    });

    it("ignores its own announcement", () => {
        const host = makeHost();
        mountFold("a", host).open();
        announce("a");
        expect(host.calls).toEqual([true]);
        expect(host.open).toBe(true);
    });

    it("toggle() on an open section closes it without announcing or scrolling", () => {
        const host = makeHost(true);
        const fold = mountFold("a", host);
        fold.toggle();
        expect(host.calls).toEqual([false]);
        expect(heard).toEqual([]);
        expect(frames.queue).toHaveLength(0);
        expect(scrollIntoView).not.toHaveBeenCalled();
    });

    it("toggle() on a closed section opens it, as open() does", () => {
        const host = makeHost();
        const fold = mountFold("a", host);
        fold.toggle();
        expect(host.calls).toEqual([true]);
        expect(heard).toEqual(["a"]);
        frames.runOne();
        frames.runOne();
        expect(scrollIntoView).toHaveBeenCalledTimes(1);
    });

    it("open(false) announces but leaves the scroll to useFeatureSection", () => {
        const host = makeHost();
        const fold = mountFold("a", host);
        fold.open(false);
        expect(host.open).toBe(true);
        expect(heard).toEqual(["a"]);
        expect(frames.queue).toHaveLength(0);
    });

    it("close() closes an open section without announcing", () => {
        const host = makeHost(true);
        const fold = mountFold("a", host);
        fold.close();
        fold.close();
        expect(host.calls).toEqual([false]);
        expect(heard).toEqual([]);
    });

    it("onKey toggles on Enter and Space, prevents Space's page scroll, ignores other keys", () => {
        const host = makeHost();
        const fold = mountFold("a", host);
        const key = (k: string) => ({ key: k, preventDefault: vi.fn() }) as unknown as KeyboardEvent & {
            preventDefault: ReturnType<typeof vi.fn>;
        };
        const enter = key("Enter");
        fold.onKey(enter);
        expect(host.open).toBe(true);
        expect(enter.preventDefault).toHaveBeenCalled();
        const space = key(" ");
        fold.onKey(space);
        expect(host.open).toBe(false);
        expect(space.preventDefault).toHaveBeenCalled();
        const tab = key("Tab");
        fold.onKey(tab);
        expect(host.calls).toEqual([true, false]);
        expect(tab.preventDefault).not.toHaveBeenCalled();
    });

    it("stops hearing the others once unmounted", () => {
        const host = makeHost();
        mountFold("a", host).open();
        unmounted.at(-1)!();
        announce("b");
        expect(host.calls).toEqual([true]);
    });

    it("works without an env bus", () => {
        env.throws = true;
        const host = makeHost();
        const fold = mountFold("a", host);
        expect(() => fold.open()).not.toThrow();
        expect(host.open).toBe(true);
        expect(heard).toEqual([]);
    });
});

describe("returnToOptionsAt", () => {
    it("returnToOptionsAt replaces the current entry with /options#<id>", () => {
        const state = { page: 3 };
        const replaceState = vi.fn();
        vi.stubGlobal("history", { state, replaceState });
        returnToOptionsAt("licenses");
        expect(replaceState).toHaveBeenCalledWith(state, "", "/options#licenses");
    });
});
