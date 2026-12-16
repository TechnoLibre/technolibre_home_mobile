import { App } from "@capacitor/app";
import type { PluginListenerHandle } from "@capacitor/core";
import { onMounted, onWillUnmount, useState, xml } from "@odoo/owl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { t } from "../../../i18n";
import { HeadingComponent } from "../../heading/heading_component";
import { Compass, CompassAccuracy, CompassHeadingEvent } from "../../../plugins/compassPlugin";
import { prefersStill } from "../gestures_guide/gestures_guide_component";

/** Lit segments of the 4-segment meter for each accuracy. */
const LEVELS: Record<CompassAccuracy, 0 | 1 | 2 | 3 | 4> = {
    unknown: 0,
    unreliable: 1,
    low: 2,
    medium: 3,
    high: 4,
};

/** The four segments of the meter, by the level that lights each. */
const SEGMENTS = [1, 2, 3, 4] as const;

/** Milliseconds on the screen below « high » before the hint to pivot the phone shows. */
export const HINT_DELAY_MS = 15_000;

/**
 * Figure 8 lying on its side, `width` x `height`, centred on `centre`:
 * the Lissajous curve x = cx + 0.45 width sin θ, y = cy - 0.4 height sin 2θ,
 * drawn from the centre up through the right loop, clockwise round it,
 * then up through the left loop, the other way round. Each of the
 * `segments` arcs is a cubic Bézier whose control points lie on the
 * curve's tangents at its ends (a third of the step times the
 * derivative), so the direction turns without a break at the joins: the
 * hand riding it as an offset-path turns smoothly with it. The path ends
 * on its start without a closing segment, which would have no length and
 * so no direction.
 */
export function figureEight(
    width = 200,
    height = 100,
    centre: [number, number] = [width / 2, height / 2],
    segments = 24,
): string {
    const [cx, cy] = centre;
    const a = 0.45 * width;
    const b = 0.4 * height;
    const step = (2 * Math.PI) / segments;
    const at = (t: number) => [cx + a * Math.sin(t), cy - b * Math.sin(2 * t)];
    const slope = (t: number) => [a * Math.cos(t), -2 * b * Math.cos(2 * t)];
    const n = (v: number) => String(Math.round(v * 100) / 100);
    const pt = ([x, y]: number[]) => `${n(x)} ${n(y)}`;
    const parts = [`M${pt(at(0))}`];
    for (let i = 0; i < segments; i++) {
        const t0 = i * step;
        const t1 = t0 + step;
        const [p0, p1, d0, d1] = [at(t0), at(t1), slope(t0), slope(t1)];
        const c0 = [p0[0] + (d0[0] * step) / 3, p0[1] + (d0[1] * step) / 3];
        const c1 = [p1[0] - (d1[0] * step) / 3, p1[1] - (d1[1] * step) / 3];
        parts.push(`C${pt(c0)} ${pt(c1)} ${pt(i === segments - 1 ? at(0) : p1)}`);
    }
    return parts.join(" ");
}

/** The 8 drawn on the stage, in the figure's 200 x 100 viewBox. */
const FIGURE_EIGHT = figureEight();

/**
 * The stage's width when the hand rides the 8 as an offset-path, in px:
 * the guide's widest. The stylesheet falls back on the two lanes when the
 * stage is narrower, where this rail would leave the drawn 8.
 */
export const RAIL_WIDTH = 320;

/**
 * The 8 the hand rides, as the `--mc-rail` offset-path of the holder: the
 * drawn 8 at the stage's RAIL_WIDTH x RAIL_WIDTH / 2. An offset-path's
 * coordinates start at the holder's own top-left corner, and the holder's
 * centre (24, 30) lies on the stage's centre: the rail is centred there,
 * and the offset-anchor, the holder's centre too, rides it.
 */
export const RAIL = `--mc-rail: path('${figureEight(RAIL_WIDTH, RAIL_WIDTH / 2, [24, 30])}')`;

/** Tops of the four fingers, index first: each is 7 units tall, the little finger ends at 49. */
const FINGERS = [21, 28, 35, 42] as const;

/**
 * The palm under the phone on the front, in the front face's 48 x 60 box:
 * from the fingers' side (x 11) and the thumb's (x 42) at y 28, past the
 * phone's bottom (y 50) down to the wrist (x 14..34 at y 60). Its fill is
 * one closed path; its outline is drawn apart in two pieces, the upper
 * part (FRONT_PALM_LINE) and the heel, from the edge at y 44 round the
 * bottom to the thumb's side (FRONT_PALM_HEEL), which runs under the
 * wrist band's cover (FRONT_COVER) where the band lies behind it, while
 * the upper part stays over it. The heel keeps to the edge (x 11) beside
 * the little finger and bulges out only below it (from y 48.5): standing
 * out past the plane of the fingers across the edge, a bulge beside the
 * finger would cross it once the hand turns.
 */
const FRONT_PALM_LINE = "M41 48 L42 36 C42 32 42 28 39 28 L13 28 C11.5 28 11 29.5 11 31 L11 44";
const FRONT_PALM_HEEL = "M11 44 V48.5 C9 49 7.5 50 7.5 52 C8.5 56 11 60 14 60 L34 60 C37 60 40 55 41 48";
const FRONT_PALM = `${FRONT_PALM_LINE} ${FRONT_PALM_HEEL.replace("M11 44 ", "")} Z`;

/** Where the little finger's knuckle meets the heel: its arc's point at y 47, on the circle of radius 4.4 round (33.33, 45.5). */
const KNUCKLE_END = "37.47 47";

/**
 * Back of the hand, in the back face's 48 x 60 box, seen from behind (the
 * phone's back spans x 11..37, y 2..50). One shape: the wrist at the
 * bottom centre, the base of the thumb bulging past the phone's left edge,
 * the dorsum up to the index, then the four fingers side by side running
 * right to the phone's edge on that side (x 37 here, x 11 in the hand's
 * box), each ending in a shallow knuckle that covers the edge's outline
 * (to x 37.75) without passing it: the side face draws the fingers going
 * round the edge. Below them the heel of the hand runs down that outline
 * too, from under the little finger, and covers the phone's bottom corner
 * whole before it narrows to the wrist: under the little finger nothing
 * of the phone's back shows. BACK_HAND fills it; its outline is drawn
 * apart in two pieces, BACK_HAND_LINE and the heel, BACK_HAND_HEEL, which
 * runs under the wrist band's cover (BACK_COVER) where the band lies
 * behind it, while the knuckles stay over it. The two meet at KNUCKLE_END,
 * on the little finger's knuckle: its arc stops there instead of curling
 * back in under the finger, and the heel's round cap lies on the arc, so
 * that neither end sticks out past the finger drawn round the edge when
 * the cover hides the heel's outline next to it.
 */
const BACK_HAND_LINE =
    "M7.5 46 C6 39 9 32 13 28 C15.5 23.5 18.5 21 23 21 L36 21 " +
    FINGERS.map((y, i) => `A4.4 4.4 0 0 1 ${i === FINGERS.length - 1 ? KNUCKLE_END : `36 ${y + 7}`}`).join(" ");
/** The back of the hand's heel, its outline from the base of the thumb (y 46) down to the wrist and up the phone's edge to the little finger's knuckle. */
const BACK_HAND_HEEL = `M7.5 46 C9 53 15 56 16 60 L32 60 C33 55 37.75 54.5 ${KNUCKLE_END}`;
/** The fill of the back of the hand, one closed path; BACK_HAND_LINE and BACK_HAND_HEEL outline it. */
const BACK_HAND = `M16 60 C15 56 9 53 ${BACK_HAND_LINE.slice(1)} C37.75 54.5 33 55 32 60 Z`;

/**
 * The wrist band's cover on a face, in the holder's px, the hand's box: a
 * bare fill of skin over the band's shape (__cuff, sides at x 16 - 2 (y -
 * 54) / 19 and mirrored about x 24), from `top` down past the heel's
 * bottom (y 60) and its outline, drawn between the face's heel and the
 * rest of it. Turned with the hand, it would leave the band; mc-cover
 * maps it back onto the band at each step of the turn, so that it hides
 * the heel's outline where the band lies behind it and leaves it where
 * the palm stands out past the band. It stops half a stroke (0.75) short
 * of the band's sides, which stay whole, and starts at the band's top:
 * y 49 in front, 47.5 behind, where the nape shows.
 */
function bandCover(top: number): string {
    const side = (y: number) => Math.round((16 - (2 * (y - 54)) / 19 + 0.75) * 100) / 100;
    return `M${side(top)} ${top} H${48 - side(top)} L${48 - side(61)} 61 H${side(61)} Z`;
}
const FRONT_COVER = bandCover(49);
const BACK_COVER = bandCover(47.5);

/**
 * The phone's back, the body's rectangle rounded by 5, in the back face's
 * box (the phone's left edge at x 37). Its top corner on that edge turns
 * by two chords of 45° instead of an arc, the chords of the corner's
 * facets (CORNERS): the facets' rims on the back's side lie on it, and
 * no step parts them where the back and the left edge show together.
 */
const BACK_BODY = "M16 2 H32 L35.54 3.46 L37 7 V45 A5 5 0 0 1 32 50 H16 A5 5 0 0 1 11 45 V7 A5 5 0 0 1 16 2 Z";

/**
 * BACK_BODY inset by half a stroke (0.75), its chords' joins moved along
 * their bisectors: with CAMERA_SHADE and BACK_HAND, the three pieces of
 * the shade (__shade) that darkens the back as the hand dives, so the
 * dive reads as the back tipping away. Each piece darkens fills only:
 * this one stops on the inner edge of the body's outline, and the hand's
 * lies under every outline of the hand, so the outlines keep the --text
 * colour of the forearm's, which runs on into them.
 */
const BACK_SHADE =
    "M16 2.75 H31.85 L34.99 4.01 L36.25 7.15 V45 A4.25 4.25 0 0 1 32 49.25" +
    " H16 A4.25 4.25 0 0 1 11.75 45 V7 A4.25 4.25 0 0 1 16 2.75 Z";

/**
 * The shade's piece over the camera, filled even-odd: the camera's rect
 * inset by half its stroke (0.5), less the lens's ring of stroke (radius
 * 1.75 to 3.25 round its centre), so it darkens the camera's and the
 * lens's fills and none of their outlines.
 */
const CAMERA_SHADE =
    "M17 5.5 H20 A2.5 2.5 0 0 1 22.5 8 V13 A2.5 2.5 0 0 1 20 15.5 H17 A2.5 2.5 0 0 1 14.5 13 V8 A2.5 2.5 0 0 1 17 5.5 Z" +
    " M15.25 10.5 A3.25 3.25 0 1 0 21.75 10.5 A3.25 3.25 0 1 0 15.25 10.5 Z" +
    " M16.75 10.5 A1.75 1.75 0 1 0 20.25 10.5 A1.75 1.75 0 1 0 16.75 10.5 Z";

/** Folds of the back of the hand: a line between each pair of fingers, from the dorsum to the knuckles. */
const BACK_CREASES = FINGERS.slice(1)
    .map((y) => `M28 ${y} H36`)
    .join(" ");

/**
 * The hand gripping the phone, seen from the phone's left edge, in the
 * side face's 16 x 60 box, whose x is the depth: 0 the back of the hand,
 * 6..10 the phone's thickness, 10 the screen, 16 the front. The back of
 * the hand lies behind the phone (x 3.5..6), the thumb on the screen
 * (x 10..15), and the palm below takes the phone's bottom (from y 45)
 * and widens into the wrist: from y 50 down, its sides lie on the wrist
 * band's (__cuff), which carry on the forearm's. Edge-on, the side face
 * stands 13 px nearer than the band, and the holder's perspective of
 * 300 px enlarges it by 4.5 %: the sides are drawn as much closer to the
 * middle (x 8), so that they meet the band's. They run on 8 units past
 * the hand's bottom (y 60), over the forearm, along its sides: the dive
 * about the wrist's hinge (y 60) lifts the profile, 13 px nearer, by
 * 13 sin(dive), about 1 px while the profile shows, and the palm still
 * reaches the forearm. The fingers are not part of it: their own face
 * draws them in front of it, across the edge. Its
 * outline, SIDE_HAND_LINE, leaves the bottom open, where the palm runs on
 * into the wrist; SIDE_HAND closes it for the fill.
 */
const SIDE_HAND_LINE =
    "M17.23 68 L15.34 50 C15.34 48.5 14.8 48 14.8 47 C14.5 40 14.8 34 14.6 31" +
    " C14.4 29 13.2 28 12 28.2 C10.8 28.4 10 29.5 10 31 V45 H6 V21" +
    " C4.5 21 3.5 22.5 3.5 25 V42 C3.5 46 0.66 46.5 0.66 50 L-1.23 68";
const SIDE_HAND = `${SIDE_HAND_LINE} Z`;

/**
 * The chord of a 45° arc of radius 5, the phone's corner on the outlines'
 * middle line: the length of a corner facet (2 x 5 sin 22.5°).
 */
const CHORD = 3.83;

/**
 * The phone's rounded top left corner, two flat facets, in the facets'
 * CHORD x 4 box (x along the corner, y across the phone's depth), drawn
 * with a margin of 1 so that no outline reaches the SVG's edge. __rim
 * outlines their long sides, so the left edge and the facets run on as
 * one band; the facet next to the top also closes its end there, the
 * band's top. Each facet's rims span its chord exactly, end on end with
 * its neighbour's and the left edge's, so they meet at shared points,
 * where the round caps join them as one bent line; its fill runs a
 * quarter unit past both ends, under its neighbour's, so no hairline of
 * background shows between two fills. The rim on the back's side lies on
 * the back's outline (BACK_BODY), which turns that corner by the same
 * two chords. The lower facet's `end` closes the band across the depth at
 * its upper end, shown only while the upper facet hides (__rim--end).
 * The phone has no top face nor right corners: the top faces up, away
 * from the eye of the holder's perspective (level with the holder's
 * middle, below the top), and the dive only tips it further; the right
 * edge faces away all through the turn, 0 to 180°. Never drawn, they
 * would still be sorted with the faces in 3D, which splits planes and
 * leaves specks where none shows.
 */
const CORNERS = [
    { facet: "corner-left-low", rim: `M0 0 H${CHORD} M0 4 H${CHORD}`, end: `M${CHORD} 0 V4` },
    { facet: "corner-left-high", rim: `M0 0 H${CHORD} V4 H0`, end: "" },
] as const;

/** Lit segments of the meter for `a`: unknown 0, unreliable 1, low 2, medium 3, high 4. */
export function accuracyLevel(a: CompassAccuracy): 0 | 1 | 2 | 3 | 4 {
    return LEVELS[a] ?? 0;
}

interface CompassState {
    /** The magnetometer's calibration, as the last `heading` event gave it. */
    accuracy: CompassAccuracy;
    /** No compass: the device has no sensor, or it refused to start. */
    missing: boolean;
    /** Reduced motion: the hand stands still at the 8's centre, in a ring of arrows round the wrist. */
    still: boolean;
    /** The accuracy stayed below high for `HINT_DELAY_MS` on the screen: the hint to pivot the phone shows. */
    hint: boolean;
}

/**
 * Compass calibration screen (`/map/compass`): the magnetometer's accuracy
 * read live from the Compass plugin, in words and on a 4-segment meter
 * (`accuracyLevel`), a hand gripping a phone that rides a figure 8 top
 * first, its forearm trailing behind, while in each loop the wrist turns
 * it about the forearm (screen towards you, edge-on, back at the loop's
 * far end, then back again) and dives it forward, upright again at the
 * crossing, to show the gesture, the numbered steps and the note on
 * metal; « C'est bon » appears once the accuracy is high. Without a
 * compass only that is said. With reduced motion the 8 is drawn still,
 * the hand face-on at its centre in a ring of arrows round the wrist,
 * whose back half passes behind the hand and front half over it.
 *
 * The 8 alone leaves the sensor unreliable: the phone has to turn on
 * itself while the arm draws it. When the accuracy stays below high for
 * `HINT_DELAY_MS` while the compass runs, a line asks to pivot the phone
 * more; it goes at high. The delay counts only while the compass runs:
 * `stop` clears it, and each start counts it again from zero.
 *
 * The sensor runs only while the screen shows: it starts on mount and
 * when the page becomes visible or the App resumes, and stops when the
 * page is hidden, the App paused or the screen left. `start` checks the
 * page again after each await and undoes what it did when it went hidden,
 * paused or away meanwhile, so the sensor never keeps running behind a
 * screen turned off during its start.
 */
export class MapCompassComponent extends EnhancedComponent {
    static components = { HeadingComponent };

    static template = xml`
      <div class="map-compass-component">
        <HeadingComponent title="t('map.compass.title')" breadcrumbs="breadcrumbs"/>
        <p t-if="state.missing" class="map-compass-component__missing" t-esc="t('map.compass.missing')"/>
        <t t-else="">
          <div class="map-compass-component__accuracy">
            <p class="map-compass-component__level" t-esc="t('map.compass.accuracy_' + state.accuracy)"/>
            <div class="map-compass-component__meter"
                 t-att-class="'map-compass-component__meter--' + level()" aria-hidden="true">
              <span t-foreach="segments" t-as="n" t-key="n" class="map-compass-component__segment"
                    t-att-class="{'map-compass-component__segment--on': n &lt;= level()}"/>
            </div>
          </div>
          <div class="map-compass-component__guide" aria-hidden="true"
               t-att-class="{'map-compass-component__guide--still': state.still}">
            <svg class="map-compass-component__figure" viewBox="0 0 200 100">
              <path class="map-compass-component__path" t-att-d="figure"/>
              <path t-if="state.still" class="map-compass-component__arrow map-compass-component__arrow--back"
                    d="M124 66 A24 7 0 0 0 76 66"/>
            </svg>
            <div class="map-compass-component__lane-x">
              <div class="map-compass-component__lane-y">
                <div class="map-compass-component__holder" t-att-style="state.still ? undefined : rail"
                     t-att-class="{'map-compass-component__holder--moving': !state.still}">
                  <svg class="map-compass-component__forearm" viewBox="0 0 22 30">
                    <path class="map-compass-component__skin" d="M3 0 H19 L21 19 H1 Z"/>
                    <rect class="map-compass-component__sleeve" x="0" y="17" width="22" height="13" rx="3"/>
                  </svg>
                  <div class="map-compass-component__wrist map-compass-component__wrist--band">
                    <svg class="map-compass-component__cuff" viewBox="14 46.5 20 14.5"
                         t-att-class="{'map-compass-component__cuff--moving': !state.still}">
                      <path class="map-compass-component__skin map-compass-component__skin--bare" d="M16.53 49 H31.47 L32.63 60 H15.37 Z"/>
                      <path class="map-compass-component__line" d="M16.53 49 L15.37 60 M31.47 49 L32.63 60"/>
                      <g class="map-compass-component__nape">
                        <path class="map-compass-component__skin map-compass-component__skin--bare" d="M16.68 47.5 H31.32 L31.5 49.5 H16.5 Z"/>
                        <path class="map-compass-component__line" d="M16.68 47.5 L16.53 49 M31.32 47.5 L31.47 49"/>
                      </g>
                    </svg>
                  </div>
                  <div class="map-compass-component__wrist">
                    <div class="map-compass-component__hand"
                         t-att-class="{'map-compass-component__hand--moving': !state.still}">
                      <svg class="map-compass-component__face map-compass-component__face--front" viewBox="0 0 48 60">
                        <path class="map-compass-component__skin map-compass-component__skin--bare" t-att-d="frontPalm"/>
                        <path class="map-compass-component__line map-compass-component__heel" t-att-d="frontPalmHeel"/>
                        <path class="map-compass-component__skin map-compass-component__skin--bare map-compass-component__cover map-compass-component__cover--front"
                              t-att-d="frontCover"/>
                        <path class="map-compass-component__line" t-att-d="frontPalmLine"/>
                        <rect class="map-compass-component__body" x="11" y="2" width="26" height="48" rx="5"/>
                        <rect class="map-compass-component__screen" x="14" y="7" width="20" height="36" rx="2"/>
                        <rect t-foreach="fingers" t-as="y" t-key="y" class="map-compass-component__skin map-compass-component__front-finger"
                              x="4" t-att-y="y" width="11" height="7" rx="3.5"/>
                        <path class="map-compass-component__thumb-line" d="M40 47 L32 31"/>
                        <path class="map-compass-component__thumb" d="M40 47 L32 31"/>
                      </svg>
                      <svg class="map-compass-component__face map-compass-component__face--back" viewBox="0 0 48 60">
                        <defs>
                          <clipPath id="map-compass-component-cover-back" clipPathUnits="userSpaceOnUse">
                            <rect x="0" y="0" width="38.5" height="62"/>
                          </clipPath>
                          <linearGradient id="map-compass-component-wrist-fade" gradientUnits="userSpaceOnUse"
                                          x1="0" y1="47.5" x2="0" y2="60">
                            <stop offset="0" stop-color="#000000"/>
                            <stop offset="1" stop-color="#000000" stop-opacity="0"/>
                          </linearGradient>
                        </defs>
                        <path class="map-compass-component__body map-compass-component__body--back" t-att-d="backBody"/>
                        <path class="map-compass-component__shade" t-att-d="backShade"/>
                        <rect class="map-compass-component__camera" x="14" y="5" width="9" height="11" rx="3"/>
                        <circle class="map-compass-component__lens" cx="18.5" cy="10.5" r="2.5"/>
                        <path class="map-compass-component__shade" fill-rule="evenodd" t-att-d="cameraShade"/>
                        <path class="map-compass-component__skin map-compass-component__skin--bare" t-att-d="backHand"/>
                        <path class="map-compass-component__shade map-compass-component__shade--wrist" t-att-d="backHand"/>
                        <path class="map-compass-component__line map-compass-component__heel" t-att-d="backHandHeel"/>
                        <g class="map-compass-component__cover-clip" clip-path="url(#map-compass-component-cover-back)">
                          <g class="map-compass-component__cover map-compass-component__cover--back">
                            <path class="map-compass-component__skin map-compass-component__skin--bare" t-att-d="backCover"/>
                            <path class="map-compass-component__shade map-compass-component__shade--wrist" t-att-d="backCover"/>
                          </g>
                        </g>
                        <path class="map-compass-component__line" t-att-d="backHandLine"/>
                        <path class="map-compass-component__crease" t-att-d="backCreases"/>
                      </svg>
                      <svg class="map-compass-component__face map-compass-component__face--side" viewBox="0 0 16 60">
                        <rect class="map-compass-component__body map-compass-component__body--edge map-compass-component__body--bare"
                              x="6.5" y="6.5" width="3" height="42"/>
                        <path class="map-compass-component__rim" d="M6 7 V45.5 M10 21 V7"/>
                        <rect class="map-compass-component__button" x="7.2" y="10" width="1.6" height="7" rx="0.8"/>
                        <g class="map-compass-component__profile">
                          <path class="map-compass-component__skin map-compass-component__skin--bare" t-att-d="sideHand"/>
                          <path class="map-compass-component__line" t-att-d="sideHandLine"/>
                        </g>
                      </svg>
                      <svg class="map-compass-component__face map-compass-component__face--fingers" viewBox="0 0 16 60">
                        <rect t-foreach="fingers" t-as="y" t-key="y" class="map-compass-component__skin map-compass-component__side-finger"
                              x="4" t-att-y="y" width="8" height="7" rx="3.5"/>
                      </svg>
                      <svg t-foreach="corners" t-as="corner" t-key="corner.facet" t-att-viewBox="facetBox"
                           t-att-class="'map-compass-component__face map-compass-component__face--' + corner.facet">
                        <rect class="map-compass-component__body map-compass-component__body--edge map-compass-component__body--bare"
                              x="-0.25" y="0" t-att-width="chord + 0.5" height="4"/>
                        <path class="map-compass-component__rim" t-att-d="corner.rim"/>
                        <path t-if="corner.end" class="map-compass-component__rim map-compass-component__rim--end" t-att-d="corner.end"/>
                      </svg>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <svg t-if="state.still" class="map-compass-component__figure map-compass-component__arrows"
                 viewBox="0 0 200 100">
              <path class="map-compass-component__arrow" d="M76 66 A24 7 0 0 0 124 66"/>
              <path class="map-compass-component__arrowhead" d="M127 63 L125 72 L118 66 Z"/>
            </svg>
          </div>
          <ol class="map-compass-component__steps">
            <li t-esc="t('map.compass.step_hold')"/>
            <li t-esc="t('map.compass.step_draw')"/>
            <li t-esc="t('map.compass.step_until', { level: t('map.compass.accuracy_high') })"/>
          </ol>
          <p t-if="state.hint" class="map-compass-component__hint" role="status" t-esc="t('map.compass.hint')"/>
          <p class="map-compass-component__text" t-esc="t('map.compass.away')"/>
          <p t-if="done()" class="map-compass-component__done" role="status" t-esc="t('map.compass.done')"/>
        </t>
      </div>
    `;

    state!: CompassState;
    readonly segments = SEGMENTS;
    readonly figure = FIGURE_EIGHT;
    readonly rail = RAIL;
    /** Tops of the four fingers wrapped round the phone, index first, in the hand's 48 x 60 box. */
    readonly fingers = FINGERS;
    readonly frontPalm = FRONT_PALM;
    readonly frontPalmLine = FRONT_PALM_LINE;
    readonly frontPalmHeel = FRONT_PALM_HEEL;
    readonly backHand = BACK_HAND;
    readonly backHandLine = BACK_HAND_LINE;
    readonly backHandHeel = BACK_HAND_HEEL;
    readonly backCreases = BACK_CREASES;
    readonly frontCover = FRONT_COVER;
    readonly backCover = BACK_COVER;
    readonly backBody = BACK_BODY;
    readonly backShade = BACK_SHADE;
    readonly cameraShade = CAMERA_SHADE;
    readonly sideHand = SIDE_HAND;
    readonly sideHandLine = SIDE_HAND_LINE;
    readonly corners = CORNERS;
    readonly chord = CHORD;
    /** The facets' viewBox: the chord and the depth, with a margin of 1 all round. */
    readonly facetBox = `-1 -1 ${CHORD + 2} 6`;
    breadcrumbs = [
        { label: t("nav.home"), url: "/" },
        { label: t("map.title"), url: "/map" },
    ];

    /** Listener of the running compass; null while it is stopped. */
    private handle: PluginListenerHandle | null = null;
    private starting = false;
    /** The sensor answered available; asked once per screen. */
    private available = false;
    private destroyed = false;
    /** Between the App `pause` and `resume` events: nothing starts the compass. */
    private appPaused = false;
    /** The App `pause` and `resume` listeners. */
    private listeners: PluginListenerHandle[] = [];
    private readonly onVisibility = () => this.visibilityChanged();
    /** Counts `HINT_DELAY_MS` towards the hint; null while it does not count. */
    private hintTimer: ReturnType<typeof setTimeout> | null = null;

    setup() {
        this.state = useState<CompassState>({
            accuracy: "unknown",
            missing: false,
            still: prefersStill(),
            hint: false,
        });
        onMounted(() => void this.init());
        onWillUnmount(() => this.teardown());
    }

    level(): 0 | 1 | 2 | 3 | 4 {
        return accuracyLevel(this.state.accuracy);
    }

    /** The calibration is good: the accuracy reached high. */
    done(): boolean {
        return this.state.accuracy === "high";
    }

    /** Follows the page's visibility and the App's pause, then starts the compass. */
    async init(): Promise<void> {
        document.addEventListener("visibilitychange", this.onVisibility);
        await this.listenAppPause();
        await this.start();
    }

    /** Stops the compass for good and drops every listener. */
    teardown(): void {
        this.destroyed = true;
        document.removeEventListener("visibilitychange", this.onVisibility);
        this.stop();
        for (const l of this.listeners) void l.remove();
        this.listeners = [];
    }

    /**
     * Starts the compass and listens to it, unless it is running, starting,
     * missing, or the page is hidden, paused or gone; the page is checked
     * again after each await, and a page hidden, paused or gone meanwhile
     * removes the listener and stops the sensor. A sensor that is absent or
     * refuses to start sets `missing`.
     */
    async start(): Promise<void> {
        if (this.handle || this.starting || this.state.missing || this.destroyed || this.asleep()) return;
        this.starting = true;
        let handle: PluginListenerHandle | null = null;
        try {
            if (!this.available) {
                const { available } = await Compass.isAvailable();
                if (!available) {
                    this.state.missing = true;
                    return;
                }
                this.available = true;
                if (this.gone()) return;
            }
            handle = await Compass.addListener("heading", (e) => this.onHeading(e));
            if (this.gone()) {
                void handle.remove();
                return;
            }
            await Compass.start();
            if (this.gone()) {
                void handle.remove();
                void Compass.stop().catch(() => undefined);
                return;
            }
            this.handle = handle;
            this.armHint();
        } catch (e) {
            if (handle) void handle.remove();
            console.warn("[map] compass unavailable:", e);
            this.state.missing = true;
        } finally {
            this.starting = false;
        }
    }

    /** Removes the compass listener, stops the sensor and the hint's delay; nothing when it is not running. */
    stop(): void {
        this.disarmHint();
        if (!this.handle) return;
        void this.handle.remove();
        this.handle = null;
        void Compass.stop().catch(() => undefined);
    }

    /**
     * Each write of `accuracy` renders the screen: it is written only when
     * it changes. High drops the hint and its delay; below high, the delay
     * counts again from zero when none counts and the hint is not shown.
     */
    onHeading(e: CompassHeadingEvent): void {
        if (this.state.accuracy !== e.accuracy) this.state.accuracy = e.accuracy;
        if (this.done()) {
            this.disarmHint();
            if (this.state.hint) this.state.hint = false;
        } else {
            this.armHint();
        }
    }

    /** Starts the hint's delay while the compass runs below high, unless it counts already or the hint shows. */
    private armHint(): void {
        if (this.hintTimer || this.state.hint || this.done() || !this.handle) return;
        this.hintTimer = setTimeout(() => {
            this.hintTimer = null;
            this.state.hint = true;
        }, HINT_DELAY_MS);
    }

    private disarmHint(): void {
        if (!this.hintTimer) return;
        clearTimeout(this.hintTimer);
        this.hintTimer = null;
    }

    /** Hidden: the compass stops. Visible again: it starts. */
    visibilityChanged(): void {
        if (document.hidden) this.stop();
        else void this.start();
    }

    /** The compass stops until `appResume`, since `visibilitychange` may not fire when the screen turns off. */
    appPause(): void {
        this.appPaused = true;
        this.stop();
    }

    /** Starts the compass again, unless the page is hidden or gone. */
    appResume(): void {
        this.appPaused = false;
        if (this.destroyed || document.hidden) return;
        void this.start();
    }

    /** The page is hidden or the App paused: the compass stays stopped. */
    private asleep(): boolean {
        return document.hidden || this.appPaused;
    }

    /** The screen went away, or went to sleep, during an await of `start`. */
    private gone(): boolean {
        return this.destroyed || this.asleep();
    }

    /** A platform without the App plugin keeps `visibilitychange` alone. */
    private async listenAppPause(): Promise<void> {
        const keep = (handle: PluginListenerHandle): void => {
            if (this.destroyed) void handle.remove();
            else this.listeners.push(handle);
        };
        try {
            keep(await App.addListener("pause", () => this.appPause()));
            keep(await App.addListener("resume", () => this.appResume()));
        } catch (e) {
            console.warn("[map] app pause unavailable:", e);
        }
    }
}
