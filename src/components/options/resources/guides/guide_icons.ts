import { Component, xml } from "@odoo/owl";

import { OPTIONS_ICONS } from "../../optionsIcons";

/**
 * The stroke icons of the hardware guides, on the 24×24 grid of
 * OPTIONS_ICONS: each value is the `d` of one `<path>`. The checks of the
 * repair guide take the icon named by their id; the rest name the phone
 * card, the bootloader's lock states and a link out of the app.
 */
export const GUIDE_ICONS = {
    // The checks of « Diagnostiquer avant d'ouvrir », by RepairCheck id
    battery: "M3 7h15v10H3zM18 10h3v4h-3M6 10v4M9 10v4",
    charge: "M13 2L4 14h7l-1 8 9-12h-7z",
    torch: OPTIONS_ICONS.torch,
    // The phone, then two pairs of waves on its sides
    vibrator: "M8 3h8v18H8zM4 8v8M20 8v8M1 10v4M23 10v4",
    cameras: OPTIONS_ICONS.camera,
    // A speaker, then two sound waves
    audio: "M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12",
    // A dial and its needle
    sensors: "M4 18a8 8 0 1 1 16 0M12 18l4-6M2 18h20",
    // A phone and a fingertip on its screen
    screen: "M6 2h10v20H6zM11 18h.01M14 9l5 5-3 3",
    // The rest of the page
    phone: OPTIONS_ICONS.phone,
    locked: "M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4M12 15v2",
    unlocked: OPTIONS_ICONS.unlock,
    // A circled question mark, for a lock state the app cannot tell
    unknown: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7M12 17h.01",
    // A box with an arrow leaving it by its top right corner
    external: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
} as const;

export type GuideIconName = keyof typeof GUIDE_ICONS;

/**
 * One icon of GUIDE_ICONS, hidden from assistive technologies: the text
 * beside it carries the meaning. Props: `name`, a GuideIconName; an
 * unknown name draws nothing. Its colour is `currentColor` and its size
 * 1.25em, so it follows the text size of the guide.
 */
export class GuideIconComponent extends Component {
    static template = xml`
    <svg class="guide__icon" viewBox="0 0 24 24" fill="none"
         stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
         aria-hidden="true" focusable="false"><path t-att-d="path"/></svg>
  `;

    get path(): string {
        return GUIDE_ICONS[this.props.name as GuideIconName] ?? "";
    }
}
