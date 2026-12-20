import { xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { OPTIONS_ROWS, OptionsRow } from "../optionsRegistry";
import { OptionsDeveloperComponent, developerTools } from "./options_developer_component";
import { DevModeState, useDevMode } from "./useDevMode";

/**
 * The page of a developer tool, behind developer mode: the tool's page
 * while the mode is on; the developer page while it is off, which then
 * says the mode is off and how to turn it on; nothing until the mode is
 * known. Once the mode is off, a back navigation or a link to a tool so
 * finds no tool. The tool's page is the static `page` of a subclass, one
 * per page (developerGated).
 */
export class DeveloperGateComponent extends EnhancedComponent {
	static template = xml`
    <t t-if="mode.on" t-component="page"/>
    <OptionsDeveloperComponent t-elif="mode.read"/>
  `;

	static components = { OptionsDeveloperComponent };

	/** The tool's page; set by developerGated. */
	static page: any = null;

	mode!: DevModeState;

	get page(): any {
		return (this.constructor as typeof DeveloperGateComponent).page;
	}

	setup() {
		this.mode = useDevMode();
	}
}

/** A route component showing `page` behind developer mode. */
export function developerGated(page: any): typeof DeveloperGateComponent {
	return class extends DeveloperGateComponent {
		static page = page;
	};
}

/**
 * The routes with each developer tool's own route behind developer mode:
 * the url of every route row developerTools lists, and the pages any of
 * them declares, the developer page excluded, get their component wrapped
 * by developerGated. Other routes are returned as they are, in their order.
 */
export function gateDeveloperRoutes<R extends { pathname: string; component: any }>(
	routes: R[],
	rows: OptionsRow[] = OPTIONS_ROWS,
): R[] {
	const gated = new Set(developerTools(rows).flatMap((r) => [...(r.kind === "route" ? [r.url] : []), ...(r.pages ?? [])]));
	return routes.map((route) => (gated.has(route.pathname) ? { ...route, component: developerGated(route.component) } : route));
}
