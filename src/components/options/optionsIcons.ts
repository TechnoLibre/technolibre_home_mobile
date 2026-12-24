import { Component, xml } from "@odoo/owl";

/**
 * The stroke icons of the Options page, drawn on a 24×24 grid: each value is
 * the `d` of one `<path>` that OptionsIconComponent strokes in the current
 * text colour, without fill. A row of the registry names its icon here; no
 * two rows share one.
 */
export const OPTIONS_ICONS = {
	// Rows
	// A house: its roof, its walls, its door
	home: "M3 11l9-8 9 8M5 9v12h14V9M10 21v-6h4v6",
	nfc: "M6 8a6 6 0 0 1 0 8M10 6a9 9 0 0 1 0 12M14 4a12 12 0 0 1 0 16",
	// Two phones side by side, an arrow from one to the other above them
	transfer: "M2 10h7v11H2zM15 10h7v11h-7zM5 18h1M18 18h1M6 6h12M15 3l3 3-3 3",
	qr: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2z",
	mic: "M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3",
	translate: "M4 5h8M8 3v2M6 5c0 4 3 7 6 8M10 5c-1 4-4 7-6 8M13 20l4-9 4 9M14.5 17h5",
	flow: "M5 6h6v4H5zM13 14h6v4h-6zM8 10v4h8",
	code: "M8 7l-5 5 5 5M16 7l5 5-5 5",
	deck: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
	camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
	torch: "M8 2h8v5l-2 3v12h-4V10L8 7zM8 7h8M12 14v2",
	// Two eighth notes joined by their beam
	music: "M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
	sync: "M4 12a8 8 0 0 1 14-5l2 2M20 12a8 8 0 0 1-14 5l-2-2M20 4v5h-5M4 20v-5h5",
	where: "M12 21s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12zM12 11.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
	server: "M4 5h16v6H4zM4 13h16v6H4zM8 8h.01M8 16h.01",
	sms: "M4 5h16v11H9l-5 4zM8 9h8M8 12h5",
	chat: "M4 5h16v11H8l-4 4zM9 10h.01M12 10h.01M15 10h.01",
	bell: "M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0",
	clock: "M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 9v4l3 2M5 3L2 6M19 3l3 3",
	globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
	chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
	lines: "M4 6h16M4 12h10M4 18h13",
	sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M1 12h2M21 12h2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4",
	fingerprint: "M7 11a5 5 0 0 1 10 0v2a9 9 0 0 1-2 6M12 11v3a7 7 0 0 1-3 6M4 9a8 8 0 0 1 16 0",
	shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
	// The same shield with a check mark inside (the security page)
	security: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5",
	phone: "M7 2h10v20H7zM12 18h.01",
	cpu: "M7 7h10v10H7zM10 10h4v4h-4zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4",
	// A screwdriver: its handle, then its shaft down to the tip
	repair: "M14 4l6 6-3 3-6-6zM14 10L4 20",
	// A power symbol: the stroke, then the open ring around it (starting a system)
	power: "M12 3v8M7.1 6.3a7.5 7.5 0 1 0 9.8 0",
	sparkle: "M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M18 6l-2.5 2.5M8.5 15.5L6 18",
	list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
	license: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h6M9 17h6",
	history: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2",
	trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
	database: "M12 8c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3zM4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
	wrench: "M14 4a5 5 0 0 0-3.5 7.2L4 17.7 6.3 20l6.5-6.5A5 5 0 0 0 20 10l-3 1-2-2 1-3z",
	unlock: "M5 11h14v10H5zM8 11V7a4 4 0 0 1 7.5-2M12 15v2",
	// The call probe's row, in a CALL_SPIKE=1 build only
	probe: "M2 12h4l3-8 6 16 3-8h4",
	// Controls of the page
	search: "M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM20 20l-4-4",
	clear: "M6 6l12 12M18 6L6 18",
	sort: "M7 4v16M4 17l3 3 3-3M17 20V4M14 7l3-3 3 3",
	grip: "M5 8h14M5 12h14M5 16h14",
	star: "M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z",
	// Controls of a row: the chevron of an expandable row (turned up when
	// open), the › of a row opening a page, the ⓘ of a help, a stepper's − and +
	chevron: "M6 9l6 6 6-6",
	next: "M9 6l6 6-6 6",
	info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01",
	minus: "M5 12h14",
	plus: "M12 5v14M5 12h14",
} as const;

export type OptionsIconName = keyof typeof OPTIONS_ICONS;

/**
 * One icon of OPTIONS_ICONS, hidden from assistive technologies: the control
 * or row holding it carries the name. Props: `name`, an OptionsIconName.
 * Its colour is `currentColor`; the class `options-icon` lets the page's
 * stylesheet size and colour it, and fill it (the pinned star).
 */
export class OptionsIconComponent extends Component {
	static template = xml`
    <svg class="options-icon" viewBox="0 0 24 24" width="22" height="22" fill="none"
         stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
         aria-hidden="true" focusable="false"><path t-att-d="path"/></svg>
  `;

	get path(): string {
		return OPTIONS_ICONS[this.props.name as OptionsIconName] ?? "";
	}
}
