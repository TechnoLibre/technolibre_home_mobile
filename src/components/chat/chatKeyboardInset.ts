import { Capacitor } from "@capacitor/core";
import { Keyboard, type KeyboardInfo } from "@capacitor/keyboard";
import type { PluginListenerHandle } from "@capacitor/core";

/** CSS variable set on the thread's root: the height of its bottom the keyboard covers. */
export const KEYBOARD_INSET_VAR = "--chat-keyboard-inset";

/** Window event MainActivity dispatches with the keyboard's overlap on the WebView: detail {overlap: CSS px}. */
export const IME_OVERLAP_EVENT = "erplibre:imeoverlap";

/** Window property where MainActivity keeps the last overlap it sent; absent until it sends one. */
export const IME_OVERLAP_PROPERTY = "erplibreImeOverlap";

/**
 * The height, in CSS px, of an element's bottom that a keyboard covers:
 * the keyboard rises `rise` from the viewport's bottom, and the band
 * between the element's bottom and the viewport's bottom (a navbar below
 * the screen) takes that much of it first. Never negative.
 */
export function coveredInset(rise: number, viewportHeight: number, rootBottom: number): number {
    const below = Math.max(0, viewportHeight - rootBottom);
    return Math.max(0, Math.round(rise - below));
}

/** The overlap a value read from IME_OVERLAP_PROPERTY or an event's detail holds; null when it holds none. */
export function overlapOf(value: unknown): number | null {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** The screen a KeyboardInset keeps above the keyboard. */
export interface KeyboardInsetHost {
    /** The element padded at its bottom; null while it is not rendered. */
    root(): HTMLElement | null;
    /** Whether the message list shows its last message now. */
    atBottom(): boolean;
    /** Scrolls the message list to its last message once the layout followed. */
    toBottom(): void;
    /** The CSS variable set on the root; KEYBOARD_INSET_VAR when absent. */
    insetVar?: string;
    /** Called after each padding of the root, once toBottom ran. */
    afterApply?(): void;
}

export interface KeyboardInsetDeps {
    native: () => boolean;
    viewportHeight: () => number;
    /** The last overlap MainActivity sent, null while it sent none. */
    overlap: () => number | null;
    /** Calls `heard` at each overlap MainActivity sends; the function returned stops it. */
    onOverlap: (heard: () => void) => () => void;
}

const deviceDeps: KeyboardInsetDeps = {
    native: () => Capacitor.isNativePlatform(),
    viewportHeight: () => window.innerHeight,
    overlap: () => overlapOf((window as unknown as Record<string, unknown>)[IME_OVERLAP_PROPERTY]),
    onOverlap: (heard) => {
        window.addEventListener(IME_OVERLAP_EVENT, heard);
        return () => window.removeEventListener(IME_OVERLAP_EVENT, heard);
    },
};

/**
 * Keeps a screen's bottom above the soft keyboard, on a native platform.
 *
 * The app shows the keyboard as an overlay: the activity uses
 * adjustNothing and the WebView is neither moved nor shrunk for it. The
 * viewport keeps its height and the keyboard covers its bottom, so
 * nothing in the page moves by itself. This class follows the keyboard
 * plugin's events instead: at each show it sets the host's insetVar
 * (KEYBOARD_INSET_VAR by default) on the host's root to the height the
 * keyboard covers of it (coveredInset, measured at that event), and
 * removes it at each hide. A root padded by
 * the variable keeps its own bottom content above the keyboard and leaves
 * the rest of the app as it is.
 *
 * How far the keyboard rises over the viewport comes from MainActivity's
 * overlap (IME_OVERLAP_EVENT, IME_OVERLAP_PROPERTY): the IME's top against
 * the WebView's bottom, exact whatever lies between the WebView and the
 * screen's bottom. The plugin's keyboardHeight counts from the screen's
 * bottom, the navigation bar included, and serves only while no overlap
 * is known for the keyboard shown (apply). An overlap heard while the
 * keyboard shows (an emoji panel, a suggestion strip) sets the variable
 * again.
 *
 * At the first show of an opening it reads whether the list shows its
 * last message (before the padding shrinks it); when it did, every show
 * event and overlap of that opening scrolls it back there. Off a native
 * platform start() adds no listener. dispose() removes the listeners,
 * those whose registration answers later included, and the variable.
 */
export class KeyboardInset {
    private handles: Promise<PluginListenerHandle>[] = [];
    private stopOverlap: (() => void) | null = null;
    private disposed = false;
    /** Whether the list showed its bottom when the keyboard began to open; null while it is closed. */
    private stick: boolean | null = null;
    /** The plugin's keyboardHeight at the last show event of this opening. */
    private keyboardHeight = 0;

    constructor(private host: KeyboardInsetHost, private deps: KeyboardInsetDeps = deviceDeps) {}

    start(): void {
        if (this.disposed || !this.deps.native()) return;
        const show = (info: KeyboardInfo) => this.show(info.keyboardHeight);
        const hide = () => this.hide();
        this.handles = [
            Keyboard.addListener("keyboardWillShow", show),
            Keyboard.addListener("keyboardDidShow", show),
            Keyboard.addListener("keyboardWillHide", hide),
            Keyboard.addListener("keyboardDidHide", hide),
        ];
        this.stopOverlap = this.deps.onOverlap(() => this.overlapChanged());
    }

    dispose(): void {
        this.disposed = true;
        for (const handle of this.handles) {
            handle.then((h) => h.remove()).catch(() => {});
        }
        this.handles = [];
        this.stopOverlap?.();
        this.stopOverlap = null;
        this.host.root()?.style.removeProperty(this.insetVar());
        this.stick = null;
    }

    /** The variable this host's root is padded by. */
    private insetVar(): string {
        return this.host.insetVar ?? KEYBOARD_INSET_VAR;
    }

    private show(keyboardHeight: number): void {
        const root = this.host.root();
        if (this.disposed || !root) return;
        if (this.stick === null) this.stick = this.host.atBottom();
        this.keyboardHeight = keyboardHeight;
        this.apply(root);
    }

    /** An overlap sent while the keyboard shows pads the root again; one sent while it is closed waits for the next show. */
    private overlapChanged(): void {
        const root = this.host.root();
        if (this.disposed || !root || this.stick === null) return;
        this.apply(root);
    }

    /**
     * Sets the variable from the overlap, else the plugin's height, and
     * keeps the last message in view when it was, then calls the host's
     * afterApply. An overlap of 0 while
     * the plugin reports a keyboard is the one sent at the last hide, the
     * new one still to come: the plugin's height serves until it does.
     */
    private apply(root: HTMLElement): void {
        const overlap = this.deps.overlap();
        const rise = overlap !== null && (overlap > 0 || this.keyboardHeight <= 0) ? overlap : this.keyboardHeight;
        const inset = coveredInset(rise, this.deps.viewportHeight(), root.getBoundingClientRect().bottom);
        root.style.setProperty(this.insetVar(), inset + "px");
        if (this.stick) this.host.toBottom();
        this.host.afterApply?.();
    }

    private hide(): void {
        if (this.disposed) return;
        this.host.root()?.style.removeProperty(this.insetVar());
        this.stick = null;
    }
}
