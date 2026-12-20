import { onMounted, onWillUnmount, useEnv } from "@odoo/owl";
import { Events } from "../../../constants/events";

/**
 * What a fold needs from its section: whether it is open, and how to open or
 * close it. `setOpen` runs the section's own side effects with the flag
 * (start or stop a polling, read a count again).
 */
export interface FoldHost {
	isOpen(): boolean;
	setOpen(open: boolean): void;
}

/** The controls of one expandable Options row, wired by useOptionsFold. */
export interface OptionsFold {
	/** Opens a closed section as open() does; closes an open one, without announcing or scrolling. */
	toggle(): void;
	/** Opens the section, closes every other one, and unless `scroll` is false scrolls its header to the top. */
	open(scroll?: boolean): void;
	/** Closes the section when open. */
	close(): void;
	/** The header's keydown: Enter and Space toggle; Space no longer scrolls the page. */
	onKey(ev: KeyboardEvent): void;
}

/**
 * One rule for every expandable row of the Options page: one section open at
 * a time. Opening announces Events.OPTIONS_FOLD_OPENED `{ id }` on the env's
 * bus; every other mounted section hearing it closes if open, and an already
 * closed one is left alone. The header of the section just opened scrolls to
 * the top on the second animation frame: the first lets Owl's scheduler
 * flush both renders, the section opening and the one closing above it,
 * after which the header's place is final.
 *
 * `open(false)` is for useFeatureSection, whose reveal scrolls by itself.
 * Without an env bus (tests, a section outside a component) the section
 * still opens and closes, alone; without requestAnimationFrame (outside a
 * browser) it opens without scrolling. Call from a component's setup().
 */
export function useOptionsFold(id: string, host: FoldHost): OptionsFold {
	let bus: EventTarget | undefined;
	try {
		bus = useEnv()?.eventBus;
	} catch {
		bus = undefined;
	}

	const onOpened = (ev: Event): void => {
		if ((ev as CustomEvent).detail?.id !== id && host.isOpen()) host.setOpen(false);
	};
	onMounted(() => bus?.addEventListener(Events.OPTIONS_FOLD_OPENED, onOpened));
	onWillUnmount(() => bus?.removeEventListener(Events.OPTIONS_FOLD_OPENED, onOpened));

	const fold: OptionsFold = {
		open(scroll = true) {
			if (!host.isOpen()) host.setOpen(true);
			bus?.dispatchEvent(new CustomEvent(Events.OPTIONS_FOLD_OPENED, { detail: { id } }));
			// No frame to wait for outside a browser (a unit test): nothing scrolls.
			if (!scroll || typeof requestAnimationFrame === "undefined") return;
			requestAnimationFrame(() => requestAnimationFrame(() => {
				document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
			}));
		},
		close() {
			if (host.isOpen()) host.setOpen(false);
		},
		toggle() {
			if (host.isOpen()) fold.close();
			else fold.open();
		},
		onKey(ev: KeyboardEvent) {
			if (ev.key !== "Enter" && ev.key !== " ") return;
			ev.preventDefault();
			fold.toggle();
		},
	};
	return fold;
}

/**
 * Replaces the current history entry with `/options#<rowId>`, keeping its
 * state: called before leaving the Options page for a reading page, so that
 * Back lands on the page with that row open and in view (useFeatureSection
 * reads the hash on mount).
 */
export function returnToOptionsAt(rowId: string): void {
	history.replaceState(history.state, "", "/options#" + rowId);
}
