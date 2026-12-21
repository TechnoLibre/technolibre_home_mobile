// @vitest-environment jsdom
// The page the app opens on: put in force at the bare « / » only, before
// the first render, and taken by a received card for the launch screen
// until the first navigation, Back or input.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Events } from "../constants/events";
import { SimpleRouter } from "../js/router";
import { routes } from "../js/routes";
import { launchPathOf, openOnStartPage, resetLaunchScreen, START_PAGE_ROUTES } from "../js/startPage";
import { START_PAGES } from "../models/homePrefs";
import { opensReceivedFrom } from "../services/nfc/received";

let bus: EventTarget;

const at = (url: string) => window.history.replaceState({ kept: 1 }, "", url);
const here = () => window.location.pathname + window.location.search + window.location.hash;

beforeEach(() => {
	bus = new EventTarget();
	resetLaunchScreen();
	at("/");
});

afterEach(() => {
	resetLaunchScreen();
	at("/");
});

describe("start page", () => {
	it("gives each start page a route of its own, the home page « / »", () => {
		const router = new SimpleRouter();
		expect(Object.keys(START_PAGE_ROUTES)).toEqual([...START_PAGES]);
		expect(START_PAGE_ROUTES.home).toBe("/");
		for (const page of START_PAGES) {
			const route = START_PAGE_ROUTES[page];
			expect(router.getMatchingRoute(route)).toBe(route);
			expect(routes.some((r) => r.pathname === route && r.component)).toBe(true);
		}
	});

	it("replaces the bare « / » by the page's address, the history entry and its state kept", () => {
		const length = window.history.length;
		expect(openOnStartPage("notes", bus as any)).toBe("/notes");
		expect(here()).toBe("/notes");
		expect(window.history.length).toBe(length);
		expect(window.history.state).toEqual({ kept: 1 });
	});

	it("leaves the home page, and any address but the bare « / », as they are", () => {
		expect(openOnStartPage("home", bus as any)).toBeNull();
		expect(here()).toBe("/");
		for (const url of ["/chat/inbox", "/intent/text", "/?s=1", "/#top"]) {
			at(url);
			expect(openOnStartPage("map", bus as any)).toBeNull();
			expect(here()).toBe(url);
		}
		expect(launchPathOf("/map")).toBe("/map");
	});

	it("ignores a stored value that names no start page", () => {
		expect(openOnStartPage("inbox" as any, bus as any)).toBeNull();
		expect(here()).toBe("/");
	});

	it("lets a card that launched the app open from the start page, as from the home page", () => {
		openOnStartPage("calendar", bus as any);
		expect(launchPathOf(window.location.pathname)).toBe("/");
		expect(opensReceivedFrom(launchPathOf(window.location.pathname))).toBe(true);
		expect(launchPathOf("/notes")).toBe("/notes");
		expect(opensReceivedFrom(launchPathOf("/notes"))).toBe(false);
	});

	it.each([
		["a navigation", () => bus.dispatchEvent(new Event(Events.ROUTER_NAVIGATION))],
		["Back", () => window.dispatchEvent(new PopStateEvent("popstate"))],
		["an input", () => {
			const field = document.createElement("input");
			document.body.appendChild(field);
			field.dispatchEvent(new Event("input", { bubbles: false }));
			field.remove();
		}],
	])("makes the start page an ordinary screen after %s", (_what, act) => {
		openOnStartPage("chat", bus as any);
		act();
		expect(launchPathOf("/chat")).toBe("/chat");
		expect(opensReceivedFrom(launchPathOf("/chat"))).toBe(false);
	});
});
