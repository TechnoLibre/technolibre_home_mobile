/**
 * The cards of the map gestures guide and their illustrations.
 *
 * Each card names one gesture of the Maps screen: its texts are the i18n
 * keys `map.gestures.<id>.title`, `.how` and, when `effect` is set,
 * `.effect`; `follow` says what the gesture does to follow mode.
 *
 * `gestureArt` draws a card as an inline SVG of a hand seen from its back,
 * the fingers that touch the screen extended with a dot at their tip. Its
 * resting frame is the whole explanation: arrows show where the fingers
 * go, rings show a tap. Every shape carries a `gg-*` class that the guide's
 * stylesheet colours with the theme's variables and animates; nothing in
 * the SVG holds a colour. The hand is drawn twice, a thick outline layer
 * under a fill layer, so overlapping parts read as one silhouette. This
 * module imports nothing, so a script can render the SVGs outside the app.
 */

export type GestureMotion = "slide-v" | "slide-h" | "tap" | "double-tap" | "drag" | "pinch" | "rotate";

/** Follow mode after the gesture: unchanged, turned off, or turned on. */
export type GestureFollow = "keeps" | "leaves" | "starts";

export interface GestureCard {
    /** Unique; names the card's i18n keys. */
    id: string;
    fingers: 1 | 2 | 3;
    motion: GestureMotion;
    follow: GestureFollow;
    /** The card has a second line, `map.gestures.<id>.effect`. */
    effect: boolean;
}

/** The guide's cards, in the order they show: the app's own gestures first, then MapLibre's. */
export const GESTURE_CARDS: readonly GestureCard[] = [
    { id: "tilt", fingers: 3, motion: "slide-v", follow: "keeps", effect: true },
    { id: "profile", fingers: 3, motion: "slide-h", follow: "keeps", effect: true },
    { id: "align", fingers: 2, motion: "tap", follow: "keeps", effect: true },
    { id: "recenter", fingers: 3, motion: "tap", follow: "starts", effect: true },
    { id: "pan", fingers: 1, motion: "drag", follow: "leaves", effect: true },
    { id: "zoom", fingers: 2, motion: "pinch", follow: "leaves", effect: false },
    { id: "rotate", fingers: 2, motion: "rotate", follow: "leaves", effect: true },
    { id: "tilt2", fingers: 2, motion: "slide-v", follow: "leaves", effect: true },
    { id: "double_tap", fingers: 1, motion: "double-tap", follow: "leaves", effect: false },
];

type Finger = "thumb" | "index" | "middle" | "ring" | "pinky";
type Pt = [number, number];

/** The four long fingers in the hand's own frame: centre x, top y and width. Their base is under the palm. */
const LONG: Record<Exclude<Finger, "thumb">, { cx: number; top: number; w: number }> = {
    index: { cx: 45, top: 30, w: 10 },
    middle: { cx: 57, top: 24, w: 10 },
    ring: { cx: 69, top: 28, w: 10 },
    pinky: { cx: 80, top: 40, w: 9 },
};
/** Top of a folded long finger: a knuckle just above the palm. */
const FOLDED_TOP = 54;
const FINGER_BASE = 72;
/** The thumb, folded against the palm or stretched out to the upper left, as a rect turned about `about`. */
const THUMB = {
    folded: { x: 28, y: 70, w: 12, h: 26, deg: -28, about: [34, 84] as Pt },
    extended: { x: 29, y: 52, w: 11, h: 40, deg: -38, about: [34.5, 90] as Pt },
};
const TIP_R = 4.5;
const ARROW_HEAD = 6;

const f = (n: number): string => String(Math.round(n * 10) / 10);

/** `p` turned by `deg` (clockwise on screen) about `c`. */
function turn(p: Pt, c: Pt, deg: number): Pt {
    const a = (deg * Math.PI) / 180;
    const dx = p[0] - c[0];
    const dy = p[1] - c[1];
    return [c[0] + dx * Math.cos(a) - dy * Math.sin(a), c[1] + dx * Math.sin(a) + dy * Math.cos(a)];
}

/** The fingers that touch the screen for a card: thumb and index for a pinch or a turn. */
function touching(card: GestureCard): Finger[] {
    if (card.motion === "pinch" || card.motion === "rotate") return ["thumb", "index"];
    return (["index", "middle", "ring"] as Finger[]).slice(0, card.fingers);
}

/** A filled triangle at `to`, pointing away from `from`. */
function head(from: Pt, to: Pt): string {
    const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const ux = (to[0] - from[0]) / len;
    const uy = (to[1] - from[1]) / len;
    const bx = to[0] - ux * ARROW_HEAD;
    const by = to[1] - uy * ARROW_HEAD;
    const half = ARROW_HEAD * 0.7;
    const pts = [to, [bx - uy * half, by + ux * half], [bx + uy * half, by - ux * half]];
    return `<path class="gg-arrow-head" d="M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join("L")}Z"/>`;
}

/** A straight arrow from `a` to `b`, with a head at `b`, and at `a` too when `both`. */
function arrow(a: Pt, b: Pt, both = true): string {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ux = (b[0] - a[0]) / len;
    const uy = (b[1] - a[1]) / len;
    const inset = ARROW_HEAD - 1;
    const s: Pt = both ? [a[0] + ux * inset, a[1] + uy * inset] : a;
    const e: Pt = [b[0] - ux * inset, b[1] - uy * inset];
    return (
        `<path class="gg-arrow" d="M${f(s[0])} ${f(s[1])}L${f(e[0])} ${f(e[1])}"/>`
        + head(a, b)
        + (both ? head(b, a) : "")
    );
}

/** An arc of radius `r` about `c` from angle `from` to `to` (degrees, clockwise from east), a head at each end. */
function arcArrow(c: Pt, r: number, from: number, to: number): string {
    const at = (deg: number): Pt => [c[0] + r * Math.cos((deg * Math.PI) / 180), c[1] + r * Math.sin((deg * Math.PI) / 180)];
    // Each head points along the arc's tangent: its base sits a few degrees inside the arc.
    const step = (ARROW_HEAD / r) * (180 / Math.PI);
    const a = at(from);
    const b = at(to);
    const s = at(from + step * 0.8);
    const e = at(to - step * 0.8);
    const large = Math.abs(to - from) > 180 ? 1 : 0;
    return (
        `<path class="gg-arrow" d="M${f(s[0])} ${f(s[1])}A${r} ${r} 0 ${large} 1 ${f(e[0])} ${f(e[1])}"/>`
        + head(at(from + step), a)
        + head(at(to - step), b)
    );
}

/** The hand's shapes for one layer: each part wrapped in a group that names it, so it can move alone. */
function handShapes(ext: Finger[]): string {
    const thumb = ext.includes("thumb") ? THUMB.extended : THUMB.folded;
    const parts = [
        `<rect x="38" y="60" width="50" height="80" rx="16"/>`,
        `<g class="gg-part-thumb"><rect x="${thumb.x}" y="${thumb.y}" width="${thumb.w}" height="${thumb.h}" `
            + `rx="${thumb.w / 2}" transform="rotate(${thumb.deg} ${thumb.about[0]} ${thumb.about[1]})"/></g>`,
    ];
    for (const [name, g] of Object.entries(LONG) as [Finger, (typeof LONG)["index"]][]) {
        const top = ext.includes(name) ? g.top : FOLDED_TOP;
        parts.push(
            `<g class="gg-part-${name}"><rect x="${f(g.cx - g.w / 2)}" y="${top}" width="${g.w}" `
                + `height="${FINGER_BASE - top}" rx="${g.w / 2}"/></g>`,
        );
    }
    return parts.join("");
}

/** Where each extended finger touches the screen, in the hand's frame. */
function tipOf(finger: Finger): Pt {
    if (finger === "thumb") {
        const t = THUMB.extended;
        return turn([t.x + t.w / 2, t.y + t.w / 2 + 1], t.about, t.deg);
    }
    const g = LONG[finger];
    return [g.cx, g.top + TIP_R + 1];
}

/** Placement of the hand in the 120 × 120 view for each motion: the tips near the middle, room for the arrows. */
const PLACE: Record<GestureMotion, Pt> = {
    "slide-v": [-4, 14],
    "slide-h": [2, 26],
    tap: [2, 22],
    "double-tap": [8, 22],
    drag: [2, 26],
    pinch: [16, 14],
    rotate: [16, 18],
};

/**
 * The SVG of `card`: a screen, the hand, a dot per touching finger and
 * the motion drawn as arrows or tap rings. The class
 * `gestures-guide__art--<motion>` on the SVG lets the stylesheet animate
 * the parts named by `gg-move`, `gg-part-<finger>`, `gg-tip-<finger>` and
 * `gg-ripple`.
 */
export function gestureArt(card: GestureCard): string {
    const ext = touching(card);
    const [dx, dy] = PLACE[card.motion];
    const tips = ext.map((name) => {
        const [x, y] = tipOf(name);
        return { name, at: [x + dx, y + dy] as Pt };
    });
    const xs = tips.map((t) => t.at[0]);
    const ys = tips.map((t) => t.at[1]);
    const left = Math.min(...xs);
    const right = Math.max(...xs);
    const top = Math.min(...ys);
    const mid: Pt = [(left + right) / 2, (top + Math.max(...ys)) / 2];

    const dots = tips
        .map((t) => `<circle class="gg-tip gg-tip-${t.name}" cx="${f(t.at[0])}" cy="${f(t.at[1])}" r="${TIP_R}"/>`)
        .join("");
    // A tap is one ring around every touching tip; a double tap, two rings around its one tip.
    const ring = (rx: number, ry: number, n: number) =>
        `<ellipse class="gg-ripple gg-ripple-${n}" cx="${f(mid[0])}" cy="${f(mid[1])}" rx="${f(rx)}" ry="${f(ry)}"/>`;
    let ripples = "";
    if (card.motion === "tap") ripples = ring((right - left) / 2 + 10, 12, 1);
    if (card.motion === "double-tap") ripples = ring(9, 9, 1) + ring(14, 14, 2);

    let motion = "";
    switch (card.motion) {
        case "slide-v":
            motion = arrow([right + 22, top - 14], [right + 22, top + 24]);
            break;
        case "slide-h":
            motion = arrow([left - 16, top - 14], [right + 16, top - 14]);
            break;
        case "drag": {
            const [x, y] = tips[0].at;
            motion = arrow([x + 12, y + 2], [x + 38, y - 18], false) + arrow([x - 8, y + 10], [x - 26, y + 24], false);
            break;
        }
        case "pinch": {
            const [thumb, index] = tips.map((t) => t.at);
            const len = Math.hypot(index[0] - thumb[0], index[1] - thumb[1]);
            const u: Pt = [(index[0] - thumb[0]) / len, (index[1] - thumb[1]) / len];
            motion = arrow([index[0] + u[0] * 8, index[1] + u[1] * 8], [index[0] + u[0] * 24, index[1] + u[1] * 24])
                + arrow([thumb[0] - u[0] * 8, thumb[1] - u[1] * 8], [thumb[0] - u[0] * 24, thumb[1] - u[1] * 24]);
            break;
        }
        case "rotate":
            motion = arcArrow(mid, 30, 200, 330);
            break;
        case "double-tap": {
            const [x, y] = tips[0].at;
            motion = `<text class="gg-label" x="${f(x + 16)}" y="${f(y - 10)}">2×</text>`;
            break;
        }
    }

    const hand = handShapes(ext);
    const origin = `transform-origin: ${f(mid[0])}px ${f(mid[1])}px`;
    return (
        `<svg class="gestures-guide__svg gestures-guide__art--${card.motion}" viewBox="0 0 120 120" `
        + `aria-hidden="true" focusable="false">`
        + `<rect class="gg-screen" x="2" y="2" width="116" height="116" rx="14"/>`
        + `<g class="gg-motion">${motion}</g>`
        + `<g class="gg-move" style="${origin}">`
        + `<g transform="translate(${dx} ${dy})"><g class="gg-hand-outline">${hand}</g>`
        + `<g class="gg-hand-fill">${hand}</g></g>`
        + ripples
        + dots
        + `</g></svg>`
    );
}
