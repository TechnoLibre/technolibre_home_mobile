import { onMounted, onPatched, onWillUnmount, useRef, useState, xml } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import type * as GeoJSON from "geojson";
import type { GeoJSONSource, Map as MapLibreMap, StyleSpecification } from "maplibre-gl";

import { EnhancedComponent } from "../../../js/enhancedComponent";
import { MapTiles } from "../../../plugins/mapTilesPlugin";
import { type Gesture, type GestureEvent, GestureRecognizer } from "../../../services/map/gestures";
import { ICON_IDS, type IconId } from "../../../services/map/mapProfiles";
import type { MapSource } from "../../../services/map/mapSources";
import { OFFLINE_SCHEME, offlineStyle } from "../../../services/map/mapStyle";
import { createOfflineHandler } from "../../../services/map/offlineProtocol";
import type { Bbox } from "../../../services/map/trackStats";
import { viewBbox } from "../../../services/map/zoneFiles";
import { iconImageId, loadIcon } from "./positionIcons";

type MapLibre = typeof import("maplibre-gl");

export interface MapViewLine {
    id: string;
    geojson: object;
    /** A line still being recorded, drawn in its own colour. */
    live?: boolean;
}

/** What an interactive map shows, sent to `onMove`. */
export interface MapViewFrame {
    bbox: Bbox;
    zoom: number;
    /** Compass direction at the top of the screen, in degrees from true north. */
    bearing: number;
    /** Degrees of tilt, 0 looking straight down. */
    pitch: number;
}

export interface MapViewPosition {
    lat: number;
    lon: number;
    /** Accuracy radius in metres. */
    acc: number;
    /** Degrees clockwise from true north; absent or null when unknown. */
    heading?: number | null;
}

/**
 * How the camera follows the position and which icon marks it. Without
 * one, the view keeps no tilt and north up, and following zooms in to
 * `FOLLOW_ZOOM` when the map is wider, never out.
 */
export interface MapViewCamera {
    icon: IconId;
    /** Tilt while following, 0 to `MAX_PITCH`. */
    pitch: number;
    /** `heading` turns the map so the heading points up while following. */
    align: "north" | "heading";
    /**
     * Zoom set while following, exactly, in or out; null keeps the current
     * zoom. A zoom by the user ends following, so it is never undone.
     */
    followZoom: number | null;
}

/**
 * A multi-finger gesture of the view, sent to `onGesture`. A tilt carries
 * the map's pitch once the move is applied; its `end` closes the drag.
 */
export type MapViewGesture =
    | { kind: "tilt"; phase: "move" | "end"; pitch: number }
    | { kind: "recenter" };

type TouchType = "touchstart" | "touchmove" | "touchend" | "touchcancel";

/** Touch event types the view reads, with the recognizer's name for each. */
const TOUCH_PHASES: Record<TouchType, GestureEvent["type"]> = {
    touchstart: "start",
    touchmove: "move",
    touchend: "end",
    touchcancel: "cancel",
};

const LINE_COLOR = "#2563eb";
const LIVE_COLOR = "#dc2626";
const POSITION_COLOR = "#2563eb";
/** Prefix of every source and layer the view adds on top of a style. */
const OVERLAY_PREFIX = "erplibre-";
const POSITION_SOURCE = "erplibre-position";
const ACCURACY_LAYER = "erplibre-position-accuracy";
const DOT_LAYER = "erplibre-position-dot";
export const ICON_LAYER = "erplibre-position-icon";
/** Zoom the camera reaches when it first centres on the position. */
const FOLLOW_ZOOM = 16;
/** Steepest tilt the map accepts, from the user or a camera profile. */
const MAX_PITCH = 60;
/** Icon of a position with a heading when no camera prop names one. */
const DEFAULT_ICON: IconId = "arrow";
/** Metres per degree of latitude, close enough for an accuracy circle. */
const METRES_PER_DEGREE = 111_320;

/**
 * Templates of every style shown since startup, keyed by rewritten prefix.
 * Keys carry the source id, so styles of several sources coexist; the
 * protocol handler reads this object at each request.
 */
const TEMPLATES: Record<string, string> = {};

/**
 * Camera of the last interactive map, recorded at each move: a map created
 * without a position starts there instead of on the whole world.
 */
let lastCamera: { center: [number, number]; zoom: number } | null = null;

/** Icons decoded so far, shared by every map view of the app. */
const DECODED_ICONS = new Map<IconId, HTMLImageElement>();

/** Resolves true once `erplibre-tiles://` is registered, false without a tile root. */
let protocolReady: Promise<boolean> | null = null;

/** Registers the offline protocol once for the whole app. */
function ensureProtocol(lib: MapLibre): Promise<boolean> {
    if (!protocolReady) {
        protocolReady = MapTiles.getRoot().then(
            ({ path }) => {
                lib.addProtocol(
                    OFFLINE_SCHEME,
                    createOfflineHandler({
                        root: path,
                        toUrl: (p) => Capacitor.convertFileSrc(p),
                        fetchFn: (input, init) => fetch(input, init),
                        templates: TEMPLATES,
                    }),
                );
                return true;
            },
            () => false,
        );
    }
    return protocolReady;
}

function hasWebgl(): boolean {
    try {
        const canvas = document.createElement("canvas");
        return !!(canvas.getContext("webgl2") || canvas.getContext("webgl"));
    } catch {
        return false;
    }
}

/** What MapLibre sends with an `error` event, as far as the view reads it. */
export interface MapErrorEvent {
    error?: unknown;
    /** Set when one tile failed to load. */
    tile?: unknown;
    /** Set when the error comes from a source of the style. */
    sourceId?: string;
}

/**
 * True when an `error` event leaves the map unable to draw, so the view
 * shows a message instead of an empty frame:
 * - an error before the current style's `style.load`: the style itself
 *   could not be fetched, parsed or validated, and nothing is drawn;
 * - an error of a style source outside any tile: the source's TileJSON
 *   failed, so that source draws nothing at all.
 * A single tile is never fatal: the offline protocol answers 404 for a
 * tile neither stored nor reachable, and the tiles around it still draw.
 * The view's own GeoJSON sources (`erplibre-` prefix), sprites and glyphs
 * fail after the style is shown and only leave out part of the drawing.
 */
export function isFatalMapError(e: MapErrorEvent, styleShown: boolean): boolean {
    if (e.tile) return false;
    if (!styleShown) return true;
    return !!e.sourceId && !e.sourceId.startsWith(OVERLAY_PREFIX);
}

/** Text of an error for the frame's detail line. */
function errorText(err: unknown): string {
    if (err instanceof Error) return err.message;
    return err === undefined || err === null ? "" : String(err);
}

/**
 * Copy of `style` where every tile source without an attribution carries
 * the MapSource's one, so the attribution control always shows it.
 */
function withAttribution(style: any, attribution: string): object {
    const sources: Record<string, any> = {};
    for (const [name, src] of Object.entries<any>(style.sources ?? {})) {
        sources[name] = src && Array.isArray(src.tiles) && !src.attribution ? { ...src, attribution } : src;
    }
    return { ...style, sources };
}

/** Closed ring of `steps` points at `metres` around a position. */
function accuracyRing(p: MapViewPosition, steps = 48): number[][] {
    const dLat = p.acc / METRES_PER_DEGREE;
    const dLon = dLat / Math.max(Math.cos((p.lat * Math.PI) / 180), 0.01);
    const ring: number[][] = [];
    for (let i = 0; i <= steps; i++) {
        const a = (2 * Math.PI * i) / steps;
        ring.push([p.lon + dLon * Math.cos(a), p.lat + dLat * Math.sin(a)]);
    }
    return ring;
}

/**
 * GeoJSON of a position: the accuracy polygon and a Point. The Point carries
 * `icon` (an image id) and `heading` only when the heading is a number; the
 * dot layer draws a Point without `heading`, the icon layer one with it.
 */
export function positionData(p: MapViewPosition | null, icon: IconId): GeoJSON.FeatureCollection {
    if (!p) return { type: "FeatureCollection", features: [] };
    const props = typeof p.heading === "number" ? { icon: iconImageId(icon), heading: p.heading } : {};
    return {
        type: "FeatureCollection",
        features: [
            {
                type: "Feature",
                properties: {},
                geometry: { type: "Polygon", coordinates: [accuracyRing(p)] },
            },
            { type: "Feature", properties: props, geometry: { type: "Point", coordinates: [p.lon, p.lat] } },
        ],
    };
}

/** [[west, south], [east, north]] of every coordinate of the lines, or null. */
function linesBounds(lines: MapViewLine[]): [[number, number], [number, number]] | null {
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    const visit = (c: any): void => {
        if (typeof c[0] === "number") {
            w = Math.min(w, c[0]); e = Math.max(e, c[0]);
            s = Math.min(s, c[1]); n = Math.max(n, c[1]);
        } else {
            for (const x of c) visit(x);
        }
    };
    const walk = (g: any): void => {
        if (!g) return;
        if (g.type === "FeatureCollection") g.features.forEach(walk);
        else if (g.type === "Feature") walk(g.geometry);
        else if (g.type === "GeometryCollection") g.geometries.forEach(walk);
        else if (Array.isArray(g.coordinates)) visit(g.coordinates);
    };
    lines.forEach((l) => walk(l.geojson));
    return w <= e ? [[w, s], [e, n]] : null;
}

/**
 * MapLibre map of one source, with track lines and the current position.
 *
 * MapLibre is imported on first mount. A source that allows downloads has
 * its style rewritten to `erplibre-tiles://`, so stored tiles are read
 * before the network. Lines and the position are GeoJSON sources re-added
 * after each style load; a position with a heading shows as the `camera`
 * icon turned to it, else as a dot. With `follow`, the camera tracks the
 * position with the `camera` tilt and bearing; a drag, or a rotate, tilt or
 * zoom started by the user, calls `onUserPan`. Each increment of
 * `northRequest` turns the map north. Without `follow`, the camera fits the
 * lines whenever the set of line ids changes. An interactive map reports
 * its frame to `onMove` once loaded and after each move. A failure that
 * leaves the map unable to draw (see `isFatalMapError`), or a failure to
 * create it, is shown over the frame; the next `style.load` clears it.
 * With `onGesture`, the view reads multi-finger gestures before MapLibre
 * does (see `onTouch`) and tilts the map itself during a 3-finger drag.
 */
export class MapViewComponent extends EnhancedComponent {
    static template = xml`
        <div class="map-view-component" t-ref="root">
            <p t-if="state.noWebgl" class="map-view__no-webgl" t-esc="t('map.no_webgl')"/>
            <t t-else="">
                <div class="map-view__map" t-ref="map"/>
                <div t-if="state.error !== null" class="map-view__error" role="alert">
                    <p class="map-view__error-title" t-esc="t('map.view_error')"/>
                    <p t-if="state.error" class="map-view__error-detail" t-esc="state.error"/>
                </div>
            </t>
        </div>
    `;

    rootRef = useRef("root");
    mapRef = useRef("map");
    private map: MapLibreMap | null = null;
    private destroyed = false;
    private offline = false;
    private shownStyle: object | null = null;
    /** False between a style change and its `style.load`. */
    private overlaysReady = false;
    private shownLines = new Map<string, { geojson: object; live: boolean }>();
    private shownPosition: MapViewPosition | null | undefined = undefined;
    private shownIcon: IconId | null = null;
    private followedAt = "";
    /** Last `northRequest` seen; undefined until the first sync. */
    private seenNorthRequest: number | undefined = undefined;
    /** True while a north request overrides a heading-aligned follow. */
    private northLocked = false;
    private seenAlign: MapViewCamera["align"] | undefined = undefined;
    private fittedIds = "";
    private recognizer = new GestureRecognizer();
    /** Most fingers down at once in the current touch session. */
    private touchFingers = 0;
    /** MapLibre was cancelled and gets no touch of this session any more. */
    private touchHeld = false;
    /** True while the view's own touchcancel is being dispatched. */
    private cancelling = false;
    /** Element the touch listeners sit on; null when none are. */
    private gestureEl: HTMLElement | null = null;
    readonly onTouch = (e: TouchEvent): void => this.touch(e);

    setup() {
        // `error`: null while the map draws, else the failure's text.
        this.state = useState({ noWebgl: !hasWebgl(), error: null as string | null });
        for (const id of ICON_IDS) {
            loadIcon(id).then((img) => DECODED_ICONS.set(id, img), () => {});
        }
        onMounted(() => {
            if (!this.state.noWebgl) void this.start();
        });
        onPatched(() => this.sync());
        onWillUnmount(() => {
            this.destroyed = true;
            this.detachGestures();
            this.map?.remove();
            this.map = null;
        });
    }

    /** Creates the map; a rejection (chunk import, WebGL context) is shown in the frame. */
    private start(): Promise<void> {
        return this.createMap().catch((err) => this.fail(err));
    }

    private fail(err: unknown): void {
        if (this.destroyed) return;
        this.state.error = errorText(err);
    }

    /** Shows a fatal `error` event; logs the others for development builds. */
    private onMapError(e: MapErrorEvent): void {
        if (isFatalMapError(e, this.overlaysReady)) this.fail(e.error);
        else console.warn("map:", errorText(e.error));
    }

    private onStyleLoad(map: MapLibreMap): void {
        if (this.state.error !== null) this.state.error = null;
        this.addPositionLayers(map);
        this.addIcons(map);
        this.overlaysReady = true;
        this.sync();
    }

    private async createMap(): Promise<void> {
        const [mod] = await Promise.all([
            import("maplibre-gl"),
            import("maplibre-gl/dist/maplibre-gl.css"),
        ]);
        const lib: MapLibre = (mod as any).default ?? mod;
        this.offline = await ensureProtocol(lib);
        if (this.destroyed || !this.mapRef.el) return;

        const p: MapViewPosition | null = this.props.position;
        const start = p
            ? { center: [p.lon, p.lat] as [number, number], zoom: FOLLOW_ZOOM }
            : lastCamera ?? { center: [0, 0] as [number, number], zoom: 1 };
        const map = new lib.Map({
            container: this.mapRef.el as HTMLElement,
            style: this.styleFor(this.props.style, this.props.source),
            center: start.center,
            zoom: start.zoom,
            interactive: this.props.interactive !== false,
            maxPitch: MAX_PITCH,
            attributionControl: { compact: true },
        });
        this.shownStyle = this.props.style;
        this.listen(map);
        this.map = map;
        if (this.props.onGesture) this.attachGestures(this.mapRef.el as HTMLElement);
    }

    /**
     * Listens to the touches on `el`, the map's container, in the capture
     * phase: MapLibre listens on its canvas container, inside `el`, so the
     * view reads each touch first and can keep it from MapLibre. Not
     * passive, since a withheld touch is also default-prevented.
     */
    private attachGestures(el: HTMLElement): void {
        this.gestureEl = el;
        for (const type of Object.keys(TOUCH_PHASES) as TouchType[]) {
            el.addEventListener(type, this.onTouch, { capture: true, passive: false });
        }
    }

    private detachGestures(): void {
        const el = this.gestureEl;
        this.gestureEl = null;
        if (!el) return;
        for (const type of Object.keys(TOUCH_PHASES) as TouchType[]) {
            el.removeEventListener(type, this.onTouch, { capture: true });
        }
    }

    /**
     * Feeds a touch to the recognizer, decides whether MapLibre gets it, and
     * applies the gesture it completes. A withheld touch is stopped and
     * default-prevented.
     *
     * - One finger: every touch goes through; pan and the double tap that
     *   zooms in stay MapLibre's.
     * - Two fingers: the touchstarts go through, so MapLibre's pinch,
     *   rotate, tilt and 2-finger tap know both fingers. While the
     *   recognizer still claims the session (`claims()`: short, under
     *   10 px, maybe the start of a 3-finger gesture), the moves and the
     *   first finger up are withheld: a wiggle would otherwise pan the map
     *   and end follow. Past that, MapLibre gets the moves and catches up
     *   on the distance it missed. The last finger up always reaches
     *   MapLibre, whose TapZoomHandler zooms out on a 2-finger tap
     *   (`TapRecognizer({ numTouches: 2, numTaps: 1 })`, 500 ms, 30 px),
     *   which fires only on the last finger up and aborts past 30 px, so
     *   the withheld sub-10 px moves and first finger up cannot change its
     *   outcome.
     * - Three fingers or more: from the touch that brings the third finger
     *   on, MapLibre is cancelled once, so a pan or pinch begun by the first
     *   two stops where it is, and every touch up to the last finger up is
     *   withheld.
     *
     * Only the touches whose target lies inside the map element count, the
     * same filter as MapLibre's `HandlerManager._getMapTouches`:
     * `TouchEvent.touches` also lists fingers resting elsewhere on the
     * screen, which would turn a 1-finger tap into a 2-finger one. A finger
     * outside the map sends its touchend to its own target, never here, so
     * the session ends when the last finger on the map lifts.
     */
    private touch(e: TouchEvent): void {
        const map = this.map;
        const el = this.gestureEl;
        // Read by any event type: undefined for one the view does not listen to.
        const type = (TOUCH_PHASES as Partial<Record<string, GestureEvent["type"]>>)[e.type];
        if (!map || !el || !type || this.cancelling) return;
        const touches = Array.from(e.touches)
            .filter((t) => el.contains(t.target as Node))
            .map((t) => ({ id: t.identifier, x: t.clientX, y: t.clientY }));
        if (touches.length > this.touchFingers) this.touchFingers = touches.length;
        const gesture = this.recognizer.push({ type, touches, tMs: e.timeStamp });
        const last = type === "cancel" || (type === "end" && touches.length === 0);

        let withhold: boolean;
        if (this.touchFingers >= 3) {
            if (!this.touchHeld) {
                this.touchHeld = true;
                this.cancelMapTouches(map);
            }
            withhold = true;
        } else {
            withhold = type !== "start" && this.recognizer.claims();
        }
        if (withhold) {
            e.stopPropagation();
            if (e.cancelable) e.preventDefault();
        }
        if (last) {
            this.touchFingers = 0;
            this.touchHeld = false;
        }
        if (gesture) this.applyGesture(map, gesture);
    }

    /**
     * Dispatches a touchcancel without touches on the canvas container,
     * where MapLibre's HandlerManager listens: every touch handler resets
     * (pan, pinch, rotate, tilt, the tap and double-tap recognizers), so
     * nothing it began goes on and no pending tap fires. `touches` is set
     * by hand since MapLibre hands an event to its touch handlers only
     * when it has one. The event passes through this view's capture
     * listener on its way, which `cancelling` makes it skip.
     */
    private cancelMapTouches(map: MapLibreMap): void {
        const cancel = new Event("touchcancel");
        Object.defineProperty(cancel, "touches", { value: [] });
        this.cancelling = true;
        try {
            map.getCanvasContainer().dispatchEvent(cancel);
        } finally {
            this.cancelling = false;
        }
    }

    /**
     * A tilt turns the map's pitch by its delta, within 0 to `MAX_PITCH`,
     * and reports the resulting pitch; `setPitch` sends no `originalEvent`,
     * so follow stays on. Every other gesture goes to `onGesture` as is.
     */
    private applyGesture(map: MapLibreMap, g: NonNullable<Gesture>): void {
        if (g.kind !== "tilt") {
            this.props.onGesture?.(g);
            return;
        }
        const now = map.getPitch();
        const pitch = Math.min(MAX_PITCH, Math.max(0, now + g.deltaDeg));
        if (pitch !== now) map.setPitch(pitch);
        this.props.onGesture?.({ kind: "tilt", phase: g.phase, pitch });
    }

    /**
     * Registers the map's events. `rotatestart`, `pitchstart` and `zoomstart`
     * also fire for `easeTo`, `fitBounds` and `resetNorth`; only an event
     * carrying `originalEvent` comes from the user and ends follow mode.
     */
    private listen(map: MapLibreMap): void {
        const byUser = (e: { originalEvent?: unknown }): void => {
            if (e.originalEvent) this.props.onUserPan?.();
        };
        map.on("error", (e) => this.onMapError(e as MapErrorEvent));
        map.on("style.load", () => this.onStyleLoad(map));
        map.on("dragstart", () => this.props.onUserPan?.());
        map.on("rotatestart", byUser);
        map.on("pitchstart", byUser);
        map.on("zoomstart", byUser);
        map.on("load", () => this.reportFrame(map));
        map.on("moveend", () => this.reportFrame(map));
    }

    /**
     * Writes the rounded pitch and bearing on the root element as
     * `data-pitch` and `data-bearing`; an interactive map also records
     * `lastCamera` and sends its frame to `onMove`.
     */
    private reportFrame(map: MapLibreMap): void {
        if (this.destroyed) return;
        const bearing = map.getBearing();
        const pitch = map.getPitch();
        const root = this.rootRef.el as HTMLElement | null;
        if (root) {
            root.dataset.pitch = String(Math.round(pitch));
            root.dataset.bearing = String(Math.round(bearing));
        }
        if (this.props.interactive === false) return;
        const c = map.getCenter();
        const zoom = map.getZoom();
        lastCamera = { center: [c.lng, c.lat], zoom };
        const b = map.getBounds();
        this.props.onMove?.({
            bbox: viewBbox(b.getWest(), b.getSouth(), b.getEast(), b.getNorth()),
            zoom,
            bearing,
            pitch,
        });
    }

    private styleFor(style: object, source: MapSource): StyleSpecification {
        const attributed = withAttribution(style, source.attribution);
        if (!this.offline || !source.download) return attributed as StyleSpecification;
        const { style: rewritten, templates } = offlineStyle(attributed, source.id);
        Object.assign(TEMPLATES, templates);
        return rewritten as StyleSpecification;
    }

    /**
     * Adds the position source and layers to a freshly loaded style and
     * forgets what was shown on the previous one, so `sync` re-adds lines.
     */
    private addPositionLayers(map: MapLibreMap): void {
        this.shownLines.clear();
        this.shownPosition = undefined;
        map.addSource(POSITION_SOURCE, { type: "geojson", data: positionData(null, DEFAULT_ICON) });
        map.addLayer({
            id: ACCURACY_LAYER,
            type: "fill",
            source: POSITION_SOURCE,
            filter: ["==", ["geometry-type"], "Polygon"],
            paint: { "fill-color": POSITION_COLOR, "fill-opacity": 0.15 },
        });
        map.addLayer({
            id: DOT_LAYER,
            type: "circle",
            source: POSITION_SOURCE,
            filter: ["all", ["==", ["geometry-type"], "Point"], ["!", ["has", "heading"]]],
            paint: {
                "circle-radius": 7,
                "circle-color": POSITION_COLOR,
                "circle-stroke-width": 2,
                "circle-stroke-color": "#ffffff",
            },
        });
        map.addLayer({
            id: ICON_LAYER,
            type: "symbol",
            source: POSITION_SOURCE,
            filter: ["all", ["==", ["geometry-type"], "Point"], ["has", "heading"]],
            layout: {
                "icon-image": ["get", "icon"],
                "icon-rotate": ["get", "heading"],
                "icon-rotation-alignment": "map",
                "icon-pitch-alignment": "map",
                "icon-allow-overlap": true,
                "icon-ignore-placement": true,
                "icon-size": 1,
            },
        });
    }

    /**
     * Adds every position icon to a freshly loaded style: a decoded one at
     * once, the others when their decode resolves, provided `map` is still
     * this view's map with its overlays in place (a later `style.load` adds
     * them otherwise). `hasImage` keeps an image from being added twice.
     */
    private addIcons(map: MapLibreMap): void {
        const add = (id: IconId, img: HTMLImageElement): void => {
            const name = iconImageId(id);
            if (!map.hasImage(name)) map.addImage(name, img, { pixelRatio: 2 });
        };
        for (const id of ICON_IDS) {
            const img = DECODED_ICONS.get(id);
            if (img) {
                add(id, img);
                continue;
            }
            loadIcon(id).then(
                (decoded) => {
                    DECODED_ICONS.set(id, decoded);
                    if (this.map === map && this.overlaysReady) add(id, decoded);
                },
                (err) => console.warn("map icon:", errorText(err)),
            );
        }
    }

    /** Brings the map in line with the current props. */
    private sync(): void {
        const map = this.map;
        if (!map) return;
        if (this.props.style !== this.shownStyle) {
            this.shownStyle = this.props.style;
            this.overlaysReady = false;
            // A full reload, not a diff, so `style.load` fires again.
            map.setStyle(this.styleFor(this.props.style, this.props.source), { diff: false });
            return;
        }
        if (!this.overlaysReady) return;
        this.syncLines(map, this.props.lines);
        this.syncPosition(map, this.props.position);
        this.syncCamera(map);
    }

    private syncLines(map: MapLibreMap, lines: MapViewLine[]): void {
        const wanted = new Set(lines.map((l) => l.id));
        for (const id of [...this.shownLines.keys()]) {
            if (wanted.has(id)) continue;
            map.removeLayer(`erplibre-line-${id}`);
            map.removeSource(`erplibre-line-${id}`);
            this.shownLines.delete(id);
        }
        for (const line of lines) {
            const id = `erplibre-line-${line.id}`;
            const live = !!line.live;
            const color = live ? LIVE_COLOR : LINE_COLOR;
            const shown = this.shownLines.get(line.id);
            if (!shown) {
                map.addSource(id, { type: "geojson", data: line.geojson as GeoJSON.GeoJSON });
                map.addLayer(
                    {
                        id,
                        type: "line",
                        source: id,
                        layout: { "line-join": "round", "line-cap": "round" },
                        paint: { "line-color": color, "line-width": 4 },
                    },
                    ACCURACY_LAYER,
                );
            } else {
                if (shown.geojson !== line.geojson) {
                    (map.getSource(id) as GeoJSONSource).setData(line.geojson as GeoJSON.GeoJSON);
                }
                if (shown.live !== live) map.setPaintProperty(id, "line-color", color);
            }
            this.shownLines.set(line.id, { geojson: line.geojson, live });
        }
    }

    /**
     * Draws `p` with the profile's icon when it or the icon changed, and
     * marks the root `data-position="1"` while a position is drawn (absent
     * otherwise), which the device tests read with `data-pitch`.
     */
    private syncPosition(map: MapLibreMap, p: MapViewPosition | null): void {
        const prev = this.shownPosition;
        const icon: IconId = this.props.camera?.icon ?? DEFAULT_ICON;
        const same =
            icon === this.shownIcon &&
            (prev === p ||
                (!!prev && !!p && prev.lat === p.lat && prev.lon === p.lon && prev.acc === p.acc &&
                    (prev.heading ?? null) === (p.heading ?? null)));
        if (same) return;
        (map.getSource(POSITION_SOURCE) as GeoJSONSource).setData(positionData(p, icon));
        this.shownPosition = p;
        this.shownIcon = icon;
        const root = this.rootRef.el as HTMLElement | null;
        if (root) {
            if (p) root.dataset.position = "1";
            else delete root.dataset.position;
        }
    }

    /**
     * Calls `resetNorth` once per increment of `northRequest` (the first
     * value seen only sets the baseline). While following, the request also
     * holds the camera north until `camera.align` changes or follow ends.
     */
    private syncNorth(map: MapLibreMap): void {
        const align = this.props.camera?.align;
        if (align !== this.seenAlign) {
            this.seenAlign = align;
            this.northLocked = false;
        }
        if (!this.props.follow) this.northLocked = false;
        const request: number = this.props.northRequest ?? 0;
        if (this.seenNorthRequest === undefined) {
            this.seenNorthRequest = request;
            return;
        }
        if (request <= this.seenNorthRequest) return;
        this.seenNorthRequest = request;
        map.resetNorth();
        if (this.props.follow) this.northLocked = true;
    }

    /**
     * With `follow` and a position, eases to each new position, bearing or
     * pitch and counts the current lines as fitted, so leaving follow mode
     * (a user gesture) keeps the camera where it is. The bearing is the
     * heading for a heading-aligned camera that knows it and is not held
     * north, else 0. Otherwise fits the lines when their set of ids differs
     * from the last one fitted or followed; bearing and pitch stay as they are.
     */
    private syncCamera(map: MapLibreMap): void {
        this.syncNorth(map);
        const p: MapViewPosition | null = this.props.position;
        const lines: MapViewLine[] = this.props.lines;
        const ids = lines.map((l) => l.id).join("\n");
        if (this.props.follow && p) {
            this.fittedIds = ids;
            const camera: MapViewCamera | undefined = this.props.camera;
            const turn = camera?.align === "heading" && !this.northLocked && typeof p.heading === "number";
            const bearing = turn ? (p.heading as number) : 0;
            const pitch = camera?.pitch ?? 0;
            const at = `${p.lat},${p.lon},${Math.round(bearing)},${pitch}`;
            if (at === this.followedAt) return;
            this.followedAt = at;
            const zoom = camera
                ? camera.followZoom ?? map.getZoom()
                : Math.max(map.getZoom(), FOLLOW_ZOOM);
            map.easeTo({ center: [p.lon, p.lat], zoom, pitch, bearing });
            return;
        }
        this.followedAt = "";
        if (ids === this.fittedIds) return;
        this.fittedIds = ids;
        const bounds = linesBounds(lines);
        // fitBounds turns the map north unless given a bearing; pitch it keeps.
        if (bounds) map.fitBounds(bounds, { padding: 32, maxZoom: 17, duration: 0, bearing: map.getBearing() });
    }
}
