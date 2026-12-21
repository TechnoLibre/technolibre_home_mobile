import { Component, xml } from "@odoo/owl";

import { OPTIONS_ICONS } from "../optionsIcons";
import { GUIDE_ICONS } from "../guides/guide_icons";
import type { SectionId } from "./resources_view";

/**
 * The stroke icon of each section of Options › Ressources, on the 24×24
 * grid of OPTIONS_ICONS: each value is the `d` of one `<path>`. A section
 * the guides also check takes the guide's icon, so the two pages draw a
 * part the same way.
 */
export const RESOURCE_ICONS: Readonly<Record<SectionId, string>> = {
    system: OPTIONS_ICONS.chart,
    chip: OPTIONS_ICONS.cpu,
    storage: OPTIONS_ICONS.database,
    battery: GUIDE_ICONS.battery,
    // A USB-C port: a rounded slot and its tongue
    usb: "M5 9h14a3 3 0 0 1 0 6H5a3 3 0 0 1 0-6zM8 12h8",
    // A screen on its stand
    display: "M3 4h18v12H3zM8 20h8M12 16v4",
    audio: GUIDE_ICONS.audio,
    buttons: GUIDE_ICONS.vibrator,
    cameras: OPTIONS_ICONS.camera,
    sensors: GUIDE_ICONS.sensors,
    others: OPTIONS_ICONS.deck,
    // Three Wi-Fi arcs above a dot
    networks: "M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01",
    gps: OPTIONS_ICONS.where,
};

/**
 * One icon of RESOURCE_ICONS, hidden from assistive technologies: the
 * section title beside it carries the name. Props: `name`, a SectionId;
 * an unknown name draws nothing. Its colour is `currentColor`.
 */
export class ResourceIconComponent extends Component {
    static template = xml`
    <svg class="devres__icon" viewBox="0 0 24 24" width="22" height="22" fill="none"
         stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
         aria-hidden="true" focusable="false"><path t-att-d="path"/></svg>
  `;

    get path(): string {
        return RESOURCE_ICONS[this.props.name as SectionId] ?? "";
    }
}
