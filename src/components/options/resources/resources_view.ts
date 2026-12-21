/**
 * Pure helpers of Options › Ressources: the open-sections preference and the
 * formatting of the native measures.
 */

export const SECTION_IDS = ["system", "battery", "networks", "storage", "sensors", "gps", "hardware"] as const;
export type SectionId = typeof SECTION_IDS[number];
export type OpenSections = Record<SectionId, boolean>;

/**
 * Sections open on a first visit: the snapshot ones, read at each refresh.
 * Sensors, GPS and Matériel keep hardware or watches running while open, so
 * they start closed.
 */
export const DEFAULT_OPEN: Readonly<OpenSections> = {
    system: true,
    battery: true,
    networks: true,
    storage: true,
    sensors: false,
    gps: false,
    hardware: false,
};

/** The id of a section's element on the page. */
export function sectionAnchor(id: SectionId): string {
    return `res-${id}`;
}

/**
 * Ids of the page's elements a link `/options/resources#<id>` scrolls to:
 * the repair guide's checks name them. Batterie and Capteurs are sections,
 * power the Alimentation line of Batterie, the others Matériel's cards.
 */
export const RESOURCE_ANCHORS = {
    battery: "res-battery",
    power: "res-battery-power",
    sensors: "res-sensors",
    cameras: "hw-cameras",
    vibrator: "hw-vibrator",
    audio: "hw-audio",
} as const;

export type ResourceAnchor = typeof RESOURCE_ANCHORS[keyof typeof RESOURCE_ANCHORS];

/** Every anchor of RESOURCE_ANCHORS: the hashes the page follows. */
export const RESOURCE_ANCHOR_IDS: readonly ResourceAnchor[] = Object.values(RESOURCE_ANCHORS);

/**
 * By anchor, the element placed while the anchor is missing: the
 * Alimentation line exists only once the battery read has answered with
 * data, so its section stands in while it reads and when it fails.
 */
export const RESOURCE_ANCHOR_FALLBACKS: Readonly<Partial<Record<ResourceAnchor, ResourceAnchor>>> = {
    [RESOURCE_ANCHORS.power]: RESOURCE_ANCHORS.battery,
};

/** localStorage key of the open state, a JSON object by section id. */
export const OPEN_SECTIONS_KEY = "options.resources.open_sections";

type PrefStorage = Pick<Storage, "getItem" | "setItem">;

/** The stored open state, section by section; a missing or damaged entry keeps its default. */
export function loadOpenSections(storage: PrefStorage = localStorage): OpenSections {
    const open: OpenSections = { ...DEFAULT_OPEN };
    try {
        const raw: unknown = JSON.parse(storage.getItem(OPEN_SECTIONS_KEY) ?? "null");
        if (raw && typeof raw === "object") {
            for (const id of SECTION_IDS) {
                const v = (raw as Record<string, unknown>)[id];
                if (typeof v === "boolean") open[id] = v;
            }
        }
    } catch {
        // unreadable storage or JSON: the defaults stand
    }
    return open;
}

/** Stores the open state; a storage that refuses leaves the page as it is. */
export function saveOpenSections(open: OpenSections, storage: PrefStorage = localStorage): void {
    try {
        storage.setItem(OPEN_SECTIONS_KEY, JSON.stringify(open));
    } catch {
        // not remembered, still applied for this visit
    }
}

export function fmtBytes(b: number): string {
    if (b < 1_024)           return b.toFixed(0) + " o";
    if (b < 1_048_576)       return (b / 1_024).toFixed(1) + " Ko";
    if (b < 1_073_741_824)   return (b / 1_048_576).toFixed(1) + " Mo";
    return (b / 1_073_741_824).toFixed(2) + " Go";
}

export function fmtSpeed(b: number): string {
    return fmtBytes(b) + "/s";
}

export function fmtPct(n: number): string {
    return n.toFixed(1) + " %";
}

/** A number with two decimals at most, trailing zeros dropped. */
function short(n: number): string {
    return String(Math.round(n * 100) / 100);
}

/** Sensor values joined by « · », a non-finite one as « — », then the unit. */
export function fmtSensorValues(values: (number | null)[], unit: string): string {
    if (values.length === 0) return "—";
    const text = values.map((v) => (v === null || !Number.isFinite(v) ? "—" : short(v))).join(" · ");
    return unit ? `${text} ${unit}` : text;
}

/** Which of the four signal bars are lit for a level 0-4; none for null. */
export function signalBars(level: number | null): boolean[] {
    const n = level ?? 0;
    return [1, 2, 3, 4].map((bar) => n >= bar);
}

/** What the GPS section shows after `startGnss` rejected with `error`. */
export type GnssFailure = "permission" | "location_disabled" | "unavailable";

export function gnssFailure(error: unknown): GnssFailure {
    const message = error && typeof error === "object" && "message" in error
        ? String((error as { message: unknown }).message)
        : String(error);
    if (message.includes("no_location_permission")) return "permission";
    if (message.includes("location_disabled")) return "location_disabled";
    return "unavailable";
}

/** Code of the Capacitor Geolocation error raised while location is off on the device. */
const GEOLOCATION_DISABLED_CODE = "OS-PLUG-GLOC-0007";

/** True when a Geolocation call failed because location is off on the device. */
export function isLocationServicesOff(error: unknown): boolean {
    if (!error || typeof error !== "object") return false;
    const { code, message } = error as { code?: unknown; message?: unknown };
    return code === GEOLOCATION_DISABLED_CODE
        || (typeof message === "string" && message.includes("Location services are not enabled"));
}
