import {Component} from "@odoo/owl";
import {routeRedirects, routes} from "./routes";

export interface GetComponentResult {
	component: Component | undefined;
}

export class SimpleRouter {
	public getComponent(route: string): GetComponentResult {
		const nonWildcardRoutes = routes.filter((route) => route.pathname !== "*");

		for (let savedRoute of nonWildcardRoutes) {
			const routeMatchResult = this.doRoutesMatch(route, savedRoute.pathname);

			if (routeMatchResult) {
				return {component: savedRoute.component};
			}
		}

		const wildcard = routes.filter((route) => route.pathname === "*")?.[0];
		return {component: wildcard?.component};
	}

	/**
	 * The address that replaces `route` when its path is an earlier one
	 * (routeRedirects), with `route`'s query and hash kept; null for any
	 * other path. Trailing and doubled slashes do not count.
	 */
	public redirectOf(route: string): string | null {
		const path = "/" + this.splitRoute(route).join("/");
		const target = routeRedirects[path];
		if (target === undefined) return null;
		const rest = route.slice(route.search(/[?#]|$/));
		return target + rest;
	}

	public splitRoute(route: string): string[] {
		// garde uniquement la partie chemin, sans query ni hash
		const pathOnly = route.split(/[?#]/)[0] || "";
		return pathOnly
			.replace(/(^\/+|\/+$)/g, "")
			.split("/")
			.filter(Boolean);
	}

	public doRoutesMatch(incomingRoute: string, routeToMatch: string): boolean {
		const splitIncomingRoute = this.splitRoute(incomingRoute);
		const splitRouteToMatch = this.splitRoute(routeToMatch);

		if (splitIncomingRoute.length != splitRouteToMatch.length && !this.hasWildcardSegment(splitRouteToMatch)) {
			return false;
		}

		for (let i = 0; i < splitIncomingRoute.length; i++) {
			if (this.isParamSegment(splitRouteToMatch[i])) {
				continue;
			}
			if (this.isWildcardSegment(splitRouteToMatch[i])) {
				return true;
			}
			if (splitIncomingRoute[i] !== splitRouteToMatch[i]) {
				return false;
			}
		}

		return true;
	}

	public getRouteParams(incomingRoute: string, routeWithParams?: string): Map<string, string> {
		const paramRoute = routeWithParams || this.getMatchingRoute(incomingRoute);
		const routeParams: Map<string, string> = new Map();

		if (!paramRoute) {
			return routeParams;
		}

		const splitIncomingRoute = this.splitRoute(incomingRoute);
		const splitParamRoute = this.splitRoute(paramRoute);

		const numIterations = Math.min(splitIncomingRoute.length, splitParamRoute.length);

		for (let i = 0; i < numIterations; i++) {
			if (this.isParamSegment(splitParamRoute[i])) {
				const key = splitParamRoute[i].slice(1); // ex: ':url' → 'url'
				const rawValue = splitIncomingRoute[i];
				const decodedValue = safeDecodeURIComponent(rawValue);
				routeParams.set(key, decodedValue);
			}
		}

		return routeParams;
	}

	getMatchingRoute(route: string): string | undefined {
		const nonWildcardRoutes = routes.filter((route) => route.pathname !== "*");

		for (let savedRoute of nonWildcardRoutes) {
			if (this.doRoutesMatch(route, savedRoute.pathname)) {
				return savedRoute.pathname;
			}
		}

		const wildcard = routes.filter((route) => route.pathname === "*")?.[0];
		return wildcard?.pathname;
	}

	private isParamSegment(segment: string): boolean {
		return segment?.[0] === ":";
	}

	private isWildcardSegment(segment: string): boolean {
		return segment === "*";
	}

	private hasWildcardSegment(splitRoute: string[]): boolean {
		return splitRoute.filter((segment) => segment === "*").length > 0;
	}
}

function safeDecodeURIComponent(value: string): string {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}
