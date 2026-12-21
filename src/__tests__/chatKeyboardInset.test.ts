// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { __emitKeyboard, __keyboardListeners, __resetKeyboard } from "../__mocks__/@capacitor/keyboard";
import { Capacitor } from "@capacitor/core";
import {
    IME_OVERLAP_EVENT, IME_OVERLAP_PROPERTY, KEYBOARD_INSET_VAR, KeyboardInset, coveredInset, overlapOf,
} from "../components/chat/chatKeyboardInset";

const flush = () => new Promise((r) => setTimeout(r, 0));

/**
 * A thread root whose bottom sits `gap` px above the bottom of a viewport
 * `height` px tall; `overlap` is the value MainActivity sent (null: none),
 * `sendOverlap` sends a new one.
 */
function host(opts: { height?: number; gap?: number; atBottom?: boolean; overlap?: number | null } = {}) {
    const height = opts.height ?? 800;
    const gap = opts.gap ?? 56;
    let overlap = opts.overlap ?? null;
    const heard = new Set<() => void>();
    const root = document.createElement("div");
    root.getBoundingClientRect = () => ({ bottom: height - gap } as DOMRect);
    const h = {
        root: () => root,
        atBottom: vi.fn(() => opts.atBottom ?? true),
        toBottom: vi.fn(),
    };
    const inset = new KeyboardInset(h, {
        native: () => true,
        viewportHeight: () => height,
        overlap: () => overlap,
        onOverlap: (f) => {
            heard.add(f);
            return () => heard.delete(f);
        },
    });
    const sendOverlap = (v: number) => {
        overlap = v;
        for (const f of heard) f();
    };
    return { root, h, inset, sendOverlap, heard, value: () => root.style.getPropertyValue(KEYBOARD_INSET_VAR) };
}

beforeEach(() => __resetKeyboard());

describe("coveredInset", () => {
    it("is the keyboard's height less what lies below the root", () => {
        expect(coveredInset(300, 800, 744)).toBe(244);
        expect(coveredInset(300, 800, 800)).toBe(300);
    });

    it("is never negative: a keyboard shorter than the band below covers nothing", () => {
        expect(coveredInset(40, 800, 744)).toBe(0);
        expect(coveredInset(0, 800, 800)).toBe(0);
    });
});

describe("KeyboardInset", () => {
    it("pads the root by the height the keyboard covers, and takes it back when it closes", async () => {
        const { inset, value } = host({ gap: 56 });
        inset.start();
        await flush();
        __emitKeyboard("keyboardWillShow", { keyboardHeight: 320 });
        expect(value()).toBe("264px");
        __emitKeyboard("keyboardDidShow", { keyboardHeight: 336 });
        expect(value()).toBe("280px");
        __emitKeyboard("keyboardWillHide");
        expect(value()).toBe("");
        __emitKeyboard("keyboardDidHide");
        expect(value()).toBe("");
    });

    it("keeps the last message in view when the list showed its bottom as the keyboard opened", async () => {
        const { inset, h } = host({ atBottom: true });
        inset.start();
        await flush();
        __emitKeyboard("keyboardWillShow", { keyboardHeight: 300 });
        // Read once, before the list shrinks: the later event does not ask again
        h.atBottom.mockReturnValue(false);
        __emitKeyboard("keyboardDidShow", { keyboardHeight: 300 });
        expect(h.atBottom).toHaveBeenCalledTimes(1);
        expect(h.toBottom).toHaveBeenCalledTimes(2);
    });

    it("leaves a list read higher up where it is", async () => {
        const { inset, h } = host({ atBottom: false });
        inset.start();
        await flush();
        __emitKeyboard("keyboardWillShow", { keyboardHeight: 300 });
        __emitKeyboard("keyboardDidShow", { keyboardHeight: 300 });
        expect(h.toBottom).not.toHaveBeenCalled();
    });

    it("reads the bottom again at the next opening", async () => {
        const { inset, h } = host({ atBottom: false });
        inset.start();
        await flush();
        __emitKeyboard("keyboardDidShow", { keyboardHeight: 300 });
        __emitKeyboard("keyboardDidHide");
        h.atBottom.mockReturnValue(true);
        __emitKeyboard("keyboardDidShow", { keyboardHeight: 300 });
        expect(h.toBottom).toHaveBeenCalledTimes(1);
    });

    it("removes its listeners and its padding on dispose", async () => {
        const { inset, value } = host();
        inset.start();
        await flush();
        expect(__keyboardListeners()).toBe(4);
        __emitKeyboard("keyboardDidShow", { keyboardHeight: 300 });
        inset.dispose();
        await flush();
        expect(__keyboardListeners()).toBe(0);
        expect(value()).toBe("");
    });

    it("removes listeners whose registration answers after dispose", async () => {
        const { inset } = host();
        inset.start();
        inset.dispose();
        await flush();
        expect(__keyboardListeners()).toBe(0);
    });

    it("an event after dispose changes nothing", async () => {
        const { inset, value, h } = host();
        inset.start();
        await flush();
        // A listener the plugin still calls while its removal answers
        inset.dispose();
        __emitKeyboard("keyboardDidShow", { keyboardHeight: 300 });
        expect(value()).toBe("");
        expect(h.toBottom).not.toHaveBeenCalled();
    });

    it("does nothing off a native platform", async () => {
        const root = document.createElement("div");
        const onOverlap = vi.fn(() => () => {});
        const inset = new KeyboardInset(
            { root: () => root, atBottom: () => true, toBottom: vi.fn() },
            { native: () => false, viewportHeight: () => 800, overlap: () => null, onOverlap },
        );
        inset.start();
        await flush();
        expect(__keyboardListeners()).toBe(0);
        expect(onOverlap).not.toHaveBeenCalled();
        inset.dispose();
    });
});

describe("overlapOf", () => {
    it("is a finite, non-negative number, else null", () => {
        expect(overlapOf(288)).toBe(288);
        expect(overlapOf(0)).toBe(0);
        expect(overlapOf(undefined)).toBeNull();
        expect(overlapOf(-1)).toBeNull();
        expect(overlapOf(NaN)).toBeNull();
        expect(overlapOf("288")).toBeNull();
    });
});

describe("KeyboardInset with MainActivity's overlap", () => {
    // A 747 px viewport above the navigation bar, the thread ending 92 px above its bottom (an app
    // navbar). The plugin's 336 counts from the screen's bottom, the 48 px navigation bar included;
    // the WebView's bottom is 288 px under the keyboard's top.
    const phone = { height: 747, gap: 92 };

    it("pads by the overlap, not the plugin's height that counts the navigation bar", async () => {
        const { inset, value } = host({ ...phone, overlap: 288 });
        inset.start();
        await flush();
        __emitKeyboard("keyboardWillShow", { keyboardHeight: 336 });
        expect(value()).toBe("196px");
        __emitKeyboard("keyboardDidShow", { keyboardHeight: 336 });
        expect(value()).toBe("196px");
    });

    it("falls back on the plugin's height while no overlap was ever sent", async () => {
        const { inset, value } = host({ ...phone, overlap: null });
        inset.start();
        await flush();
        __emitKeyboard("keyboardDidShow", { keyboardHeight: 336 });
        expect(value()).toBe("244px");
    });

    it("an overlap sent after the show event corrects the padding", async () => {
        const { inset, value, sendOverlap } = host({ ...phone, overlap: null });
        inset.start();
        await flush();
        __emitKeyboard("keyboardWillShow", { keyboardHeight: 336 });
        sendOverlap(288);
        expect(value()).toBe("196px");
    });

    it("the 0 sent at the last hide, the new overlap still to come, gives way to the plugin's height", async () => {
        const { inset, value, sendOverlap } = host({ ...phone, overlap: 0 });
        inset.start();
        await flush();
        __emitKeyboard("keyboardWillShow", { keyboardHeight: 336 });
        expect(value()).toBe("244px");
        sendOverlap(288);
        expect(value()).toBe("196px");
    });

    it("a floating keyboard, reported 0 by both, pads nothing", async () => {
        const { inset, value } = host({ ...phone, overlap: 0 });
        inset.start();
        await flush();
        __emitKeyboard("keyboardDidShow", { keyboardHeight: 0 });
        expect(value()).toBe("0px");
    });

    it("a taller keyboard (emoji panel, suggestion strip) pads again and keeps the last message in view", async () => {
        const { inset, value, sendOverlap, h } = host({ ...phone, overlap: 288, atBottom: true });
        inset.start();
        await flush();
        __emitKeyboard("keyboardDidShow", { keyboardHeight: 336 });
        expect(h.toBottom).toHaveBeenCalledTimes(1);
        sendOverlap(328);
        expect(value()).toBe("236px");
        expect(h.toBottom).toHaveBeenCalledTimes(2);
    });

    it("an overlap sent while the keyboard is closed pads nothing", async () => {
        const { inset, value, sendOverlap, h } = host({ ...phone, overlap: 0 });
        inset.start();
        await flush();
        sendOverlap(288);
        expect(value()).toBe("");
        __emitKeyboard("keyboardDidShow", { keyboardHeight: 336 });
        __emitKeyboard("keyboardDidHide");
        sendOverlap(0);
        expect(value()).toBe("");
        expect(h.toBottom).toHaveBeenCalledTimes(1);
    });

    it("stops hearing the overlap on dispose", async () => {
        const { inset, heard } = host(phone);
        inset.start();
        await flush();
        expect(heard.size).toBe(1);
        inset.dispose();
        expect(heard.size).toBe(0);
    });

    it("on the device, reads the window property and hears the window event", async () => {
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
        vi.stubGlobal("innerHeight", 747);
        const w = window as unknown as Record<string, unknown>;
        const root = document.createElement("div");
        root.getBoundingClientRect = () => ({ bottom: 655 } as DOMRect);
        const inset = new KeyboardInset({ root: () => root, atBottom: () => false, toBottom: vi.fn() });
        try {
            inset.start();
            await flush();
            w[IME_OVERLAP_PROPERTY] = 288;
            __emitKeyboard("keyboardDidShow", { keyboardHeight: 336 });
            expect(root.style.getPropertyValue(KEYBOARD_INSET_VAR)).toBe("196px");
            w[IME_OVERLAP_PROPERTY] = 328;
            window.dispatchEvent(new CustomEvent(IME_OVERLAP_EVENT, { detail: { overlap: 328 } }));
            expect(root.style.getPropertyValue(KEYBOARD_INSET_VAR)).toBe("236px");
            inset.dispose();
            // Heard no more once disposed
            window.dispatchEvent(new CustomEvent(IME_OVERLAP_EVENT, { detail: { overlap: 0 } }));
            expect(root.style.getPropertyValue(KEYBOARD_INSET_VAR)).toBe("");
        } finally {
            delete w[IME_OVERLAP_PROPERTY];
            vi.unstubAllGlobals();
            vi.restoreAllMocks();
        }
    });
});
