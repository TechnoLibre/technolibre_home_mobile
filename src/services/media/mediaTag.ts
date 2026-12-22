/**
 * The action a media tag carries, on an NFC record of external type
 * MEDIA_TAG_TYPE or as the text of a QR code: play/pause, next, previous,
 * volume down or up, or an album named by its root id, its relative path
 * and its name, with the file to start at (null for the first) and whether
 * the rest of the album plays after it ("continue") or that file alone
 * ("single").
 *
 * The text is a JSON object whose keys come in one order and no other:
 * `{"t":"erplibre.media","v":1,"a":"toggle"}` for a control action, and
 * `{"t":"erplibre.media","v":1,"a":"album","r":…,"p":…,"n":…[,"f":…],"m":…}`
 * for an album. A tag is external input, read here and by the Java
 * MediaTag of the player, with two different JSON parsers.
 * parseMediaTag therefore accepts a text only when encodeMediaTag gives it
 * back exactly: duplicate keys, reordered keys, whitespace, Unicode escapes,
 * an escaped slash and `1.0` are refused alike by both readers, whatever
 * each parser makes of them. The shared fixture
 * `src/__tests__/fixtures/mediaTags.json` holds the cases both sides check.
 *
 * Every value is bounded and holds no control character and no lone
 * surrogate. `rootId` is `phone` or `saf-` and 16 lower-case hex.
 * `relPath` is "" or display names joined by `/` with no empty, `.` or
 * `..` segment. The name is not blank (only spaces), the file name has no
 * `/` and is not `.` or `..`. No `relPath`, name or file starts like a
 * hierarchical URI (`scheme://`): the tag names an album of the library,
 * never a location. A colon alone is accepted, folder and file names hold
 * some.
 */
import { PHONE_ROOT_ID } from "./mediaIds";

/** NFC external type of a media record; lower-case, Android compares the dispatch path case by case. */
export const MEDIA_TAG_TYPE = "erplibre.ca:media";
export const MEDIA_TAG_MARK = "erplibre.media";
/** UTF-8 bytes of the whole text. */
export const MEDIA_TAG_MAX_BYTES = 512;
/** UTF-16 units of each value. */
export const MEDIA_TAG_LIMITS = { path: 300, name: 120, file: 255 } as const;

export type MediaControlAction = "toggle" | "next" | "previous" | "volume_down" | "volume_up";
export type MediaTagAction = MediaControlAction | "album";
export type MediaTagMode = "continue" | "single";
export type MediaTag =
    | { action: MediaControlAction }
    | { action: "album"; rootId: string; relPath: string; name: string; file: string | null; mode: MediaTagMode };

type AlbumTag = Extract<MediaTag, { action: "album" }>;

const VERSION = 1;
const CONTROL_ACTIONS: readonly MediaControlAction[] = ["toggle", "next", "previous", "volume_down", "volume_up"];
const CONTROL_KEYS = ["t", "v", "a"];
const ALBUM_KEYS = ["t", "v", "a", "r", "p", "n", "m"];
const ALBUM_KEYS_WITH_FILE = ["t", "v", "a", "r", "p", "n", "f", "m"];
const ROOT_ID = new RegExp(`^(saf-[0-9a-f]{16}|${PHONE_ROOT_ID})$`);
const URI_START = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;
const INVALID = { ok: false, error: "invalid" } as const;

/** s between double quotes, with `\` written `\\` and `"` written `\"` and nothing else escaped. */
function quote(s: string): string {
    return '"' + s.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

/** The canonical text: the keys in their one order, no whitespace, strings through quote. */
export function encodeMediaTag(tag: MediaTag): string {
    let text = `{"t":${quote(MEDIA_TAG_MARK)},"v":${VERSION},"a":${quote(tag.action)}`;
    if (tag.action === "album") {
        text += `,"r":${quote(tag.rootId)},"p":${quote(tag.relPath)},"n":${quote(tag.name)}`;
        if (tag.file !== null) text += `,"f":${quote(tag.file)}`;
        text += `,"m":${quote(tag.mode)}`;
    }
    return text + "}";
}

/**
 * No control character (U+0000 to U+001F, U+007F), no lone surrogate, and
 * no start like `scheme://`. A lone surrogate has no UTF-8 form, so the two
 * readers would count its bytes differently.
 */
function plain(s: string): boolean {
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (c < 0x20 || c === 0x7f) return false;
        if (c >= 0xd800 && c <= 0xdbff) {
            const next = s.charCodeAt(i + 1);
            if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
            i++;
        } else if (c >= 0xdc00 && c <= 0xdfff) {
            return false;
        }
    }
    return !URI_START.test(s);
}

function validPath(p: string): boolean {
    if (p.length > MEDIA_TAG_LIMITS.path || !plain(p)) return false;
    return p === "" || p.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/** Not only U+0020: once control characters are refused, the one blank Java's trim removes. */
function validName(n: string): boolean {
    return n.length > 0 && n.length <= MEDIA_TAG_LIMITS.name && plain(n) && !/^ +$/.test(n);
}

function validFile(f: string): boolean {
    return f.length > 0 && f.length <= MEDIA_TAG_LIMITS.file && plain(f) && !f.includes("/")
        && f !== "." && f !== "..";
}

function isControl(action: unknown): action is MediaControlAction {
    return CONTROL_ACTIONS.some((a) => a === action);
}

function validAlbum(tag: AlbumTag): boolean {
    return typeof tag.rootId === "string" && ROOT_ID.test(tag.rootId)
        && typeof tag.relPath === "string" && validPath(tag.relPath)
        && typeof tag.name === "string" && validName(tag.name)
        && (tag.file === null || (typeof tag.file === "string" && validFile(tag.file)))
        && (tag.mode === "continue" || tag.mode === "single");
}

/** Whether every value of tag follows the rules of the module comment; its encoded size is not checked. */
export function validMediaTag(tag: MediaTag): boolean {
    return tag.action === "album" ? validAlbum(tag) : isControl(tag.action);
}

function sameKeys(o: object, keys: readonly string[]): boolean {
    const own = Object.keys(o);
    return own.length === keys.length && own.every((key, i) => key === keys[i]);
}

function field(o: Record<string, unknown>, key: string): string | null {
    const value = o[key];
    return typeof value === "string" ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The tag the text carries. The UTF-8 size comes first, then the JSON, the
 * exact key set of the action, the typed values and their rules, and last
 * the canonical form: encodeMediaTag must give the text back.
 */
export function parseMediaTag(text: string): { ok: true; tag: MediaTag } | { ok: false; error: "invalid" } {
    if (new TextEncoder().encode(text).length > MEDIA_TAG_MAX_BYTES) return INVALID;
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        return INVALID;
    }
    if (!isRecord(parsed) || parsed.t !== MEDIA_TAG_MARK || parsed.v !== VERSION) return INVALID;
    let tag: MediaTag;
    if (parsed.a === "album") {
        const withFile = Object.prototype.hasOwnProperty.call(parsed, "f");
        if (!sameKeys(parsed, withFile ? ALBUM_KEYS_WITH_FILE : ALBUM_KEYS)) return INVALID;
        const rootId = field(parsed, "r");
        const relPath = field(parsed, "p");
        const name = field(parsed, "n");
        const file = withFile ? field(parsed, "f") : null;
        const mode = parsed.m;
        if (rootId === null || relPath === null || name === null || (withFile && file === null)) return INVALID;
        if (mode !== "continue" && mode !== "single") return INVALID;
        tag = { action: "album", rootId, relPath, name, file, mode };
    } else if (isControl(parsed.a)) {
        if (!sameKeys(parsed, CONTROL_KEYS)) return INVALID;
        tag = { action: parsed.a };
    } else {
        return INVALID;
    }
    if (!validMediaTag(tag) || encodeMediaTag(tag) !== text) return INVALID;
    return { ok: true, tag };
}

/**
 * s cut to MEDIA_TAG_LIMITS.name UTF-16 units, one less when the cut would
 * split a surrogate pair; the Java MediaTag.cutName cuts the same way. The
 * writer puts the cut album name in "n", and the album resolver compares
 * library names through it.
 */
export function cutMediaName(s: string): string {
    const max = MEDIA_TAG_LIMITS.name;
    if (s.length <= max) return s;
    const high = s.charCodeAt(max - 1);
    const low = s.charCodeAt(max);
    const splitsPair = high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff;
    return s.slice(0, splitsPair ? max - 1 : max);
}
