import { xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";

/** The four letters of the dial with their place in the 100 x 100 box. */
const DIAL_LETTERS = [
    { c: "N", x: 50, y: 17 },
    { c: "E", x: 85, y: 54 },
    { c: "S", x: 50, y: 91 },
    { c: "W", x: 15, y: 54 },
] as const;

/**
 * Compass rose drawn in SVG on a 100 x 100 box: a fixed dial, north up,
 * whose letters N, E, S, W come from `map.cardinal.*`, and a needle turned
 * by `deg` around the centre (`needleTransform`). Without a heading the
 * needle is not drawn. `weak` adds an amber dot at the top right, titled
 * `map.measures.weak`; the rose then names itself by that text, and is
 * hidden from screen readers otherwise, since the degrees beside it say
 * the heading.
 */
export class CompassRoseComponent extends EnhancedComponent {
    static template = xml`
      <svg class="compass-rose" t-att-class="{'compass-rose--large': props.large}"
           viewBox="0 0 100 100"
           t-att-role="props.weak ? 'img' : undefined"
           t-att-aria-label="props.weak ? t('map.measures.weak') : undefined"
           t-att-aria-hidden="props.weak ? undefined : 'true'">
        <circle class="compass-rose__dial" cx="50" cy="50" r="46"/>
        <text t-foreach="letters" t-as="letter" t-key="letter.c"
              class="compass-rose__letter"
              t-att-class="{'compass-rose__letter--north': letter.c === 'N'}"
              t-att-x="letter.x" t-att-y="letter.y"
              text-anchor="middle" dominant-baseline="middle"
              t-esc="t('map.cardinal.' + letter.c)"/>
        <g t-if="hasNeedle()" class="compass-rose__needle" t-att-transform="needleTransform()">
          <polygon class="compass-rose__tip" points="50,27 57,50 43,50"/>
          <polygon class="compass-rose__tail" points="50,73 57,50 43,50"/>
          <circle class="compass-rose__hub" cx="50" cy="50" r="4"/>
        </g>
        <circle t-if="props.weak" class="compass-rose__weak" cx="86" cy="14" r="9">
          <title t-esc="t('map.measures.weak')"/>
        </circle>
      </svg>
    `;

    static props = {
        /** Heading in degrees as displayed; null or absent hides the needle. */
        deg: { optional: true },
        /** The dashboard's big rose instead of the banner's small one. */
        large: { type: Boolean, optional: true },
        /** The compass gives the heading at a low accuracy: an amber dot says so. */
        weak: { type: Boolean, optional: true },
    };

    readonly letters = DIAL_LETTERS;

    hasNeedle(): boolean {
        return typeof this.props.deg === "number";
    }

    /** SVG rotation of the needle about the centre; "" without a heading. */
    needleTransform(): string {
        return this.hasNeedle() ? `rotate(${this.props.deg} 50 50)` : "";
    }
}
