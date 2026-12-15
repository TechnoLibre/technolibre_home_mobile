import type { KeyboardInsetHost } from "../chat/chatKeyboardInset";

/**
 * Keeps every page's focused field above the soft keyboard.
 *
 * MainActivity uses adjustNothing: Android neither moves nor shrinks the
 * WebView for the keyboard, which keeps the full height and draws over the
 * page's bottom. Nothing in the page moves by itself; only a container
 * padded at its bottom by the covered height gives its content room above
 * the keyboard. ContentComponent pads #content-component that way: a
 * KeyboardInset built on contentInsetHost sets CONTENT_INSET_VAR on it at
 * each show and removes it at each hide, then brings the focused text
 * field to the middle of what stays visible: the same variable sets the
 * shell's scroll-padding-bottom, which takes the covered strip out of the
 * scrollport that scrollIntoView centres in.
 *
 * A screen that keeps its own inset (the chat thread, which pads its
 * composer by --chat-keyboard-inset) marks an element with
 * OWN_INSET_SELECTOR: while one is inside the shell, the shell is never
 * padded, so the keyboard's height is never counted twice.
 */

/** CSS variable set on #content-component: the height of its bottom the keyboard covers. */
export const CONTENT_INSET_VAR = "--keyboard-inset";

/** An element of a screen that pads itself above the keyboard; the shell then leaves the keyboard to it. */
export const OWN_INSET_SELECTOR = '[data-keyboard-inset="own"]';

/** Input types the keyboard never opens for. */
const NOT_TEXT_INPUTS = new Set([
    "checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image", "hidden",
]);

/**
 * Whether `el` takes typed text: a textarea, a select, an element whose
 * contenteditable is "true", or an input of any type but the ones the
 * keyboard never opens for (an input with no or an unknown type is text).
 */
export function isTextField(el: Element | null): el is HTMLElement {
    if (!el) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === "textarea" || tag === "select") return true;
    if (tag === "input") return !NOT_TEXT_INPUTS.has((el as HTMLInputElement).type.toLowerCase());
    return el.getAttribute("contenteditable") === "true";
}

/**
 * Scrolls the focused element to the middle of its scroll container's
 * scrollport (its padding box less its scroll-padding) when it lies inside
 * `root` and takes typed text; true when it scrolled.
 */
export function revealFocused(root: HTMLElement): boolean {
    const el = document.activeElement;
    if (!el || !root.contains(el) || !isTextField(el)) return false;
    el.scrollIntoView({ block: "center" });
    return true;
}

/**
 * The KeyboardInsetHost of the page shell. `root()` is the shell's element,
 * or null while it holds OWN_INSET_SELECTOR, so that KeyboardInset never
 * pads it then. A padding already on the shell at that point (a show
 * between a route's clearContentInset and the new screen's render pads the
 * old one) is removed by the same call, so every later event, hide or
 * dispose leaves the shell unpadded. There is no message list: atBottom is
 * false and toBottom does nothing. Each padding is followed by
 * revealFocused.
 */
export function contentInsetHost(root: () => HTMLElement | null): KeyboardInsetHost {
    return {
        root: () => {
            const el = root();
            if (el?.querySelector(OWN_INSET_SELECTOR)) {
                clearContentInset(el);
                return null;
            }
            return el;
        },
        atBottom: () => false,
        toBottom: () => {},
        insetVar: CONTENT_INSET_VAR,
        afterApply: () => {
            const el = root();
            if (el) revealFocused(el);
        },
    };
}

/**
 * Reveals a field focused while the keyboard already shows (no show event
 * follows then): on each focusin inside `root` while CONTENT_INSET_VAR is
 * set on it, revealFocused runs on the next `frame`, once the focus moved.
 * Returns the function that removes the listener.
 */
export function watchFocus(
    root: HTMLElement,
    frame: (cb: () => void) => void = (cb) => requestAnimationFrame(cb),
): () => void {
    const onFocusIn = () => {
        if (!root.style.getPropertyValue(CONTENT_INSET_VAR)) return;
        frame(() => revealFocused(root));
    };
    root.addEventListener("focusin", onFocusIn);
    return () => root.removeEventListener("focusin", onFocusIn);
}

/** Removes the shell's padding: a new route starts unpadded, whichever screen it shows. */
export function clearContentInset(root: HTMLElement | null): void {
    root?.style.removeProperty(CONTENT_INSET_VAR);
}
