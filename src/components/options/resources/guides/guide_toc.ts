import { prefersStill } from "../../../../utils/reducedMotion";

/** One entry of a guide's « Sur cette page »: the id of a section's h2 and its title. */
export interface TocEntry {
    id: string;
    label: string;
}

/**
 * Brings the section headed by the element `id="<id>"` to the top of the
 * guide's scrolling column (the heading itself when it has no enclosing
 * section), smoothly unless reduced motion is asked (prefersStill). The
 * heading then takes the focus without a second scroll, so a screen reader
 * reads where the page went; it gets a tabindex of -1 unless it has one.
 * An id that names no element does nothing.
 */
export function scrollToHeading(id: string): void {
    const heading = document.getElementById(id);
    if (!heading) return;
    const target = heading.closest("section") ?? heading;
    target.scrollIntoView({ block: "start", behavior: prefersStill() ? "auto" : "smooth" });
    if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
}
