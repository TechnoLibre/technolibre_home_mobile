import { onMounted, onWillUnmount, useEnv } from "@odoo/owl";
import { Events } from "../constants/events";

/** The first control of a row, its header in a collapsible panel. */
const ROW_HEADER = '[role="button"], a[href], button';

/**
 * Wire an Options sub-component to the ways a row is revealed:
 * - the location hash: when the page mounts with `#<sectionId>`;
 * - Events.OPTIONS_REVEAL on the env's bus, whose detail `{ id }` names
 *   the row (a favourite or recent shortcut of the Options page).
 *
 * Either way `autoExpand()` runs (typically opening the panel through its
 * fold, so a second call changes nothing), then, on the second animation
 * frame, the element `id="<sectionId>"` scrolls into view. The first frame
 * lets Owl's scheduler flush the renders that call started, the section
 * closed above among them; a scroll run before that flush lands where the
 * row was before the page shrank. A reveal by event also moves the focus to
 * the row's header, without scrolling again.
 *
 * Call from a component's setup(); without an env bus only the hash works.
 */
export function useFeatureSection(sectionId: string, autoExpand: () => void): void {
    let bus: EventTarget | undefined;
    try {
        bus = useEnv()?.eventBus;
    } catch {
        bus = undefined;
    }

    const reveal = (focus: boolean): void => {
        try { autoExpand(); } catch { /* swallow — scroll still useful */ }
        requestAnimationFrame(() => requestAnimationFrame(() => {
            const el = document.getElementById(sectionId);
            el?.scrollIntoView({ behavior: "smooth", block: "start" });
            if (focus) el?.querySelector<HTMLElement>(ROW_HEADER)?.focus({ preventScroll: true });
        }));
    };

    const onReveal = (ev: Event): void => {
        if ((ev as CustomEvent).detail?.id === sectionId) reveal(true);
    };

    onMounted(() => {
        if (typeof window === "undefined") return;
        bus?.addEventListener(Events.OPTIONS_REVEAL, onReveal);
        const hash = window.location.hash.replace(/^#/, "");
        if (hash === sectionId) reveal(false);
    });

    onWillUnmount(() => {
        bus?.removeEventListener(Events.OPTIONS_REVEAL, onReveal);
    });
}
