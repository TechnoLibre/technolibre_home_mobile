/**
 * Pure helpers of Options › Ressources: its families and sections, the
 * open-sections preference and the formatting of the native measures.
 */

import { HARDWARE_PARTS } from "./hardware_view";

/** The collapsible sections, in display order: each family lists a run of them. */
export const SECTION_IDS = [
    "system", "chip", "storage",
    "battery", "usb",
    "display", "audio", "buttons", "cameras", "sensors", "others",
    "networks", "gps",
] as const;
export type SectionId = typeof SECTION_IDS[number];
export type OpenSections = Record<SectionId, boolean>;

/** A family of sections: its heading (resources.family.<id>) and its sections, in order. */
export interface ResourceFamily {
    id: "system" | "energy" | "hardware" | "connectivity";
    sections: readonly SectionId[];
}

export type FamilyId = ResourceFamily["id"];

/** The families of the page, in display order; together they hold SECTION_IDS once each, in its order. */
export const FAMILIES: readonly ResourceFamily[] = [
    { id: "system", sections: ["system", "chip", "storage"] },
    { id: "energy", sections: ["battery", "usb"] },
    { id: "hardware", sections: ["display", "audio", "buttons", "cameras", "sensors", "others"] },
    { id: "connectivity", sections: ["networks", "gps"] },
];

/**
 * Sections open on a first visit: the snapshot ones, read at each refresh.
 * The others read HardwarePlugin, or keep hardware or watches running,
 * while open, so they start closed.
 */
export const DEFAULT_OPEN: Readonly<OpenSections> = {
    system: true,
    chip: false,
    storage: true,
    battery: true,
    usb: false,
    display: false,
    audio: false,
    buttons: false,
    cameras: false,
    sensors: false,
    others: false,
    networks: true,
    gps: false,
};

/** The stored key of the former Matériel section, whose cards the sections of HARDWARE_HEIRS now hold. */
export const LEGACY_HARDWARE_KEY = "hardware";

/** The sections that hold the cards of the former Matériel section: those of HardwarePlugin. */
export const HARDWARE_HEIRS: readonly SectionId[] = HARDWARE_PARTS;

/** The id of a section's element on the page. */
export function sectionAnchor(id: SectionId): string {
    return `res-${id}`;
}

/** The id of a section's fold button: a stable handle for UI tests, whose titles may repeat a family's. */
export function sectionHeadId(id: SectionId): string {
    return `res-${id}-head`;
}

/** The id of a family's heading, which « Sur cette page » scrolls to. */
export function familyAnchor(id: FamilyId): string {
    return `res-family-${id}`;
}

/**
 * Ids of the page's elements a link `/options/resources#<id>` scrolls to:
 * the repair guide's checks name them. Batterie et charge and Capteurs are
 * sections, power the Alimentation line of Batterie et charge; cameras,
 * vibrator and audio are cards of Caméras et lampe, Boutons et vibreur and
 * Son et micros.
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

/**
 * The stored open state, section by section; a missing or damaged entry
 * keeps its default and an unknown key is ignored. A state stored before
 * the families holds LEGACY_HARDWARE_KEY: when it is true the sections of
 * HARDWARE_HEIRS open, and the state is stored again without the key, so
 * the migration runs once.
 */
export function loadOpenSections(storage: PrefStorage = localStorage): OpenSections {
    const open: OpenSections = { ...DEFAULT_OPEN };
    let legacy = false;
    try {
        const raw: unknown = JSON.parse(storage.getItem(OPEN_SECTIONS_KEY) ?? "null");
        if (raw && typeof raw === "object") {
            const stored = raw as Record<string, unknown>;
            for (const id of SECTION_IDS) {
                const v = stored[id];
                if (typeof v === "boolean") open[id] = v;
            }
            legacy = LEGACY_HARDWARE_KEY in stored;
            if (stored[LEGACY_HARDWARE_KEY] === true) {
                for (const id of HARDWARE_HEIRS) open[id] = true;
            }
        }
    } catch {
        // unreadable storage or JSON: the defaults stand
    }
    if (legacy) saveOpenSections(open, storage);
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
