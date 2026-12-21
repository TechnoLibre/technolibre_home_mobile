import type { EventBus } from "@odoo/owl";
import { Events } from "../constants/events";
import type { StartPage } from "../models/homePrefs";

/** The address of each start page, a route of routes.ts. */
export const START_PAGE_ROUTES: Readonly<Record<StartPage, string>> = {
	home: "/",
	notes: "/notes",
	chat: "/chat",
	calendar: "/activities",
	map: "/map",
	services: "/applications",
};

/** The start page shown and not yet left, typed into or navigated from; null otherwise. */
let launchPath: string | null = null;

/**
 * Puts the app on `page` before its first render, when it is loaded at
 * the bare "/" (no query, no hash): the current history entry takes the
 * page's address, its state kept, so the router draws that page first
 * and Back from it leaves the app as it does from the home page. An app
 * loaded at any other address, and the home page, change nothing.
 *
 * A link, a share or a notification tap that opens the app navigates
 * after this call, over the start page. Until the first navigation,
 * Back or input, the start page stands for the screen the app was
 * launched on (launchPathOf). Returns the address put in force, or null.
 */
export function openOnStartPage(page: StartPage, eventBus: Pick<EventBus, "addEventListener" | "removeEventListener">, win: Window = window): string | null {
	const route = START_PAGE_ROUTES[page];
	const { pathname, search, hash } = win.location;
	if (route === undefined || route === "/" || pathname !== "/" || search !== "" || hash !== "") return null;
	win.history.replaceState(win.history.state, "", route);
	launchPath = route;
	const leave = () => {
		launchPath = null;
		eventBus.removeEventListener(Events.ROUTER_NAVIGATION, leave);
		win.removeEventListener("popstate", leave);
		win.document.removeEventListener("input", leave, true);
	};
	eventBus.addEventListener(Events.ROUTER_NAVIGATION, leave);
	win.addEventListener("popstate", leave);
	win.document.addEventListener("input", leave, true);
	return route;
}

/**
 * The path a handler of what launched the app compares (the received
 * card's opensReceivedFrom): "/" while `pathname` is the start page the
 * app opened on, untouched, which holds nothing the user typed;
 * `pathname` otherwise.
 */
export function launchPathOf(pathname: string): string {
	return launchPath !== null && pathname === launchPath ? "/" : pathname;
}

/** Forgets the start page the app opened on: launchPathOf gives every path back unchanged. */
export function resetLaunchScreen(): void {
	launchPath = null;
}
