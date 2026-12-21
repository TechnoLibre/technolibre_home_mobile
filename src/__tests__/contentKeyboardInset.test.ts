// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { __emitKeyboard, __resetKeyboard } from "../__mocks__/@capacitor/keyboard";
import { KEYBOARD_INSET_VAR, KeyboardInset } from "../components/chat/chatKeyboardInset";
import {
    CONTENT_INSET_VAR, OWN_INSET_SELECTOR, clearContentInset, contentInsetHost, isTextField, revealFocused, watchFocus,
} from "../components/content/contentKeyboardInset";
import { SRC, declsOf, sheet } from "./themeSheets";

const flush = () => new Promise((r) => setTimeout(r, 0));

/**
 * The page shell: its bottom 56 px above the bottom of an 800 px viewport
 * (the navbar), MainActivity's overlap 300 px. Attached to the document so
 * that its fields can take the focus.
 */
function shell() {
    const root = document.createElement("div");
    root.getBoundingClientRect = () => ({ bottom: 800 - 56 } as DOMRect);
    document.body.appendChild(root);
    const inset = new KeyboardInset(contentInsetHost(() => root), {
        native: () => true,
        viewportHeight: () => 800,
        overlap: () => 300,
        onOverlap: () => () => {},
    });
    return { root, inset, value: () => root.style.getPropertyValue(CONTENT_INSET_VAR) };
}

let disposers: (() => void)[] = [];

beforeEach(() => __resetKeyboard());
afterEach(() => {
    for (const d of disposers) d();
    disposers = [];
    document.body.innerHTML = "";
});

describe("content keyboard inset", () => {
    it("pads the content root by what the keyboard covers above the navbar", async () => {
        const { root, inset } = shell();
        inset.start();
        disposers.push(() => inset.dispose());
        await flush();
        // overlap 300, viewport 800, root bottom 744
        __emitKeyboard("keyboardDidShow", { keyboardHeight: 336 });
        expect(root.style.getPropertyValue(CONTENT_INSET_VAR)).toBe("244px");
        expect(root.style.getPropertyValue(KEYBOARD_INSET_VAR)).toBe("");
        __emitKeyboard("keyboardDidHide");
        expect(root.style.getPropertyValue(CONTENT_INSET_VAR)).toBe("");
    });

    it("scrolls the focused text field into view once padded, never a focused checkbox", async () => {
        const { root, inset } = shell();
        root.innerHTML = '<input type="text" class="t"><input type="checkbox" class="c">';
        const input = root.querySelector(".t") as HTMLInputElement;
        const box = root.querySelector(".c") as HTMLInputElement;
        input.scrollIntoView = vi.fn();
        box.scrollIntoView = vi.fn();
        inset.start();
        disposers.push(() => inset.dispose());
        await flush();
        input.focus();
        __emitKeyboard("keyboardDidShow", { keyboardHeight: 336 });
        expect(input.scrollIntoView).toHaveBeenCalledWith({ block: "center" });
        __emitKeyboard("keyboardDidHide");
        box.focus();
        __emitKeyboard("keyboardDidShow", { keyboardHeight: 336 });
        expect(box.scrollIntoView).not.toHaveBeenCalled();
    });

    it("leaves a screen that keeps its own inset alone", async () => {
        const { root, inset, value } = shell();
        root.innerHTML = '<div data-keyboard-inset="own"></div>';
        expect(root.querySelector(OWN_INSET_SELECTOR)).not.toBeNull();
        inset.start();
        disposers.push(() => inset.dispose());
        await flush();
        __emitKeyboard("keyboardDidShow", { keyboardHeight: 336 });
        expect(value()).toBe("");
    });

    it("a padding left on the shell when a screen with its own inset renders is removed at the next event", async () => {
        // A show between a route's clear and its render pads the old screen; the new one keeps its own inset
        const { root, inset, value } = shell();
        inset.start();
        disposers.push(() => inset.dispose());
        await flush();
        __emitKeyboard("keyboardDidShow", { keyboardHeight: 336 });
        expect(value()).toBe("244px");
        root.innerHTML = '<div data-keyboard-inset="own"></div>';
        __emitKeyboard("keyboardDidHide");
        expect(value()).toBe("");
        // and a later show still leaves the shell unpadded
        __emitKeyboard("keyboardDidShow", { keyboardHeight: 336 });
        expect(value()).toBe("");
    });

    it("dispose removes a padding left under a screen with its own inset", async () => {
        const { root, inset, value } = shell();
        inset.start();
        await flush();
        __emitKeyboard("keyboardDidShow", { keyboardHeight: 336 });
        root.innerHTML = '<div data-keyboard-inset="own"></div>';
        inset.dispose();
        expect(value()).toBe("");
    });

    it("a route change clears the variable", () => {
        const { root, value } = shell();
        root.style.setProperty(CONTENT_INSET_VAR, "244px");
        clearContentInset(root);
        expect(value()).toBe("");
        expect(() => clearContentInset(null)).not.toThrow();
    });

    it("reveals a field focused while the keyboard shows, on the next frame", () => {
        const { root } = shell();
        root.innerHTML = '<input type="search">';
        const input = root.querySelector("input") as HTMLInputElement;
        input.scrollIntoView = vi.fn();
        const frames: (() => void)[] = [];
        const stop = watchFocus(root, (cb) => frames.push(cb));
        disposers.push(stop);
        input.focus();
        frames.length = 0; // a focus while no keyboard shows queues nothing (checked below)
        root.style.setProperty(CONTENT_INSET_VAR, "200px");
        input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
        expect(frames).toHaveLength(1);
        expect(input.scrollIntoView).not.toHaveBeenCalled();
        for (const f of frames.splice(0)) f();
        expect(input.scrollIntoView).toHaveBeenCalledTimes(1);
        root.style.removeProperty(CONTENT_INSET_VAR);
        input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
        expect(frames).toHaveLength(0);
        // Removed: a focus after stop queues nothing either
        stop();
        root.style.setProperty(CONTENT_INSET_VAR, "200px");
        input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
        expect(frames).toHaveLength(0);
    });

    it("revealFocused leaves a field focused outside the root alone", () => {
        const { root } = shell();
        const outside = document.createElement("input");
        outside.scrollIntoView = vi.fn();
        document.body.appendChild(outside);
        outside.focus();
        expect(revealFocused(root)).toBe(false);
        expect(outside.scrollIntoView).not.toHaveBeenCalled();
    });

    it("isTextField takes text, search, number, password, textarea, select and contenteditable; not checkbox, radio, button, submit", () => {
        const el = (html: string) => {
            const d = document.createElement("div");
            d.innerHTML = html;
            return d.firstElementChild;
        };
        for (const type of ["text", "search", "number", "password", "email", "url", "tel", "date"]) {
            expect(isTextField(el(`<input type="${type}">`)), type).toBe(true);
        }
        expect(isTextField(el("<input>"))).toBe(true);
        expect(isTextField(el("<textarea></textarea>"))).toBe(true);
        expect(isTextField(el("<select></select>"))).toBe(true);
        expect(isTextField(el('<div contenteditable="true"></div>'))).toBe(true);
        for (const type of ["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image", "hidden"]) {
            expect(isTextField(el(`<input type="${type}">`)), type).toBe(false);
        }
        expect(isTextField(el("<button></button>"))).toBe(false);
        expect(isTextField(el('<div contenteditable="false"></div>'))).toBe(false);
        expect(isTextField(el("<div></div>"))).toBe(false);
        expect(isTextField(null)).toBe(false);
    });

    it("content stylesheet pads #content-component by the variable", () => {
        expect(declsOf(sheet("components/content/content_component.scss"), "#content-component")["padding-bottom"])
            .toBe("var(--keyboard-inset, 0px)");
    });

    it("content stylesheet narrows the scrollport by the variable, so a field centres above the keyboard", () => {
        // scrollIntoView aligns to the scrollport (padding box less scroll-padding): padding-bottom alone leaves it full height
        expect(declsOf(sheet("components/content/content_component.scss"), "#content-component")["scroll-padding-bottom"])
            .toBe("var(--keyboard-inset, 0px)");
    });

    it("a long page gains the keyboard's height of scroll room after its last field", () => {
        // the padding only moves in-flow boxes: a page overflowing #content needs a box at its end
        expect(declsOf(sheet("components/content/content_component.scss"), "#content-component #content::after"))
            .toMatchObject({ content: '""', display: "block", height: "var(--keyboard-inset, 0px)" });
    });

    it("MainActivity keeps adjustNothing: the page, not Android, makes room", () => {
        const manifest = readFileSync(resolve(SRC, "..", "android/app/src/main/AndroidManifest.xml"), "utf8");
        const activity = (manifest.match(/<activity\b[^>]*>/g) ?? []).find((tag) => /android:name="\.MainActivity"/.test(tag));
        expect(activity).toBeDefined();
        expect(activity).toContain('android:windowSoftInputMode="adjustNothing"');
    });

    it("ContentComponent clears the shell on each navigation, and unmount disposes the inset and the focus watch", () => {
        const src = readFileSync(resolve(SRC, "components/content/content_component.ts"), "utf8");
        const listen = src.slice(src.indexOf("private listenForEvents()"));
        const routed = listen.slice(listen.indexOf("Events.ROUTER_NAVIGATION"), listen.indexOf('"popstate"'));
        const popped = listen.slice(listen.indexOf('"popstate"'));
        for (const body of [routed, popped])
            expect(body).toMatch(/clearContentInset\(this\.contentRoot\.el as HTMLElement \| null\)/);
        const keep = src.slice(src.indexOf("private keepAboveKeyboard()"), src.indexOf("private listenForEvents()"));
        const mounted = keep.slice(keep.indexOf("onMounted("), keep.indexOf("onWillUnmount("));
        expect(mounted).toMatch(/new KeyboardInset\(contentInsetHost\(/);
        expect(mounted).toMatch(/inset\.start\(\)/);
        expect(mounted).toMatch(/stopFocus = watchFocus\(el\)/);
        const unmount = keep.slice(keep.indexOf("onWillUnmount("));
        expect(unmount).toMatch(/inset\?\.dispose\(\)/);
        expect(unmount).toMatch(/stopFocus\?\.\(\)/);
    });

    it("the chat thread keeps its own inset", () => {
        expect(readFileSync(resolve(SRC, "components/chat/chat_thread_component.ts"), "utf8"))
            .toMatch(/<div id="chat-thread" data-keyboard-inset="own"/);
    });
});
