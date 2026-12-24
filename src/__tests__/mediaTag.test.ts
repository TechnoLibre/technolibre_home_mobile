import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
    cutMediaName,
    encodeMediaTag,
    MEDIA_TAG_MAX_BYTES,
    type MediaTag,
    parseMediaTag,
    validMediaTag,
} from "../services/media/mediaTag";

// The same fixture is read by the Java MediaTagTest: both sides must accept and refuse the same texts.
interface FixtureTag {
    action: string;
    rootId?: string;
    relPath?: string;
    name?: string;
    file?: string | null;
    mode?: string;
}

interface TagFixture {
    valid: { text: string; tag: FixtureTag }[];
    invalid: { text: string; why: string }[];
}

const FIXTURE: TagFixture = JSON.parse(readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "fixtures", "mediaTags.json"), "utf-8"));

type AlbumTag = Extract<MediaTag, { action: "album" }>;

const bytes = (text: string): number => new TextEncoder().encode(text).length;

/** The fixture's tag as a MediaTag, checked by parsing its own text. */
function fixtureTag(text: string): MediaTag {
    const parsed = parseMediaTag(text);
    if (!parsed.ok) throw new Error("fixture text refused: " + text);
    return parsed.tag;
}

const ALBUM_EXAMPLE = '{"t":"erplibre.media","v":1,"a":"album","r":"saf-0123456789abcdef",'
    + '"p":"Kids/Album A","n":"Album A","m":"continue"}';

describe("media tag format", () => {
    it("every fixture case parses as the fixture says", () => {
        expect(FIXTURE.valid.length).toBeGreaterThanOrEqual(10);
        for (const { text, tag } of FIXTURE.valid) {
            expect(parseMediaTag(text), text).toEqual({ ok: true, tag });
        }
        expect(FIXTURE.invalid.length).toBeGreaterThanOrEqual(30);
        for (const { text, why } of FIXTURE.invalid) {
            expect(parseMediaTag(text), why).toEqual({ ok: false, error: "invalid" });
        }
    });

    it("encoding is canonical and round-trips", () => {
        for (const { text } of FIXTURE.valid) {
            const tag = fixtureTag(text);
            expect(encodeMediaTag(tag)).toBe(text);
            expect(validMediaTag(tag)).toBe(true);
            expect(bytes(text)).toBeLessThanOrEqual(MEDIA_TAG_MAX_BYTES);
        }
    });

    it("the album example fits an NTAG213", () => {
        expect(bytes(ALBUM_EXAMPLE)).toBe(115);
        expect(parseMediaTag(ALBUM_EXAMPLE).ok).toBe(true);
    });

    it("a control tag is 41 bytes", () => {
        const text = encodeMediaTag({ action: "toggle" });
        expect(text).toBe('{"t":"erplibre.media","v":1,"a":"toggle"}');
        expect(bytes(text)).toBe(41);
    });

    it("validMediaTag refuses what parseMediaTag would refuse", () => {
        const album = (name: string, file: string | null = null, relPath = "Kids/Album A"): AlbumTag => (
            { action: "album", rootId: "saf-0123456789abcdef", relPath, name, file, mode: "single" });
        expect(validMediaTag(album("Mozart:Requiem", "Act2:Finale.mp3", "Mozart:Requiem"))).toBe(true);
        expect(validMediaTag(album("content://x"))).toBe(false);
        expect(validMediaTag(album("Album\u0007A"))).toBe(false);
        expect(validMediaTag(album("   "))).toBe(false);
        expect(validMediaTag(album("A", "a/b.mp3"))).toBe(false);
        expect(validMediaTag(album("A", null, "../Music"))).toBe(false);
        expect(validMediaTag({ ...album("A"), rootId: "SAF-0123456789ABCDEF" })).toBe(false);
    });

    it("cutMediaName cuts like Java", () => {
        const emoji = "a" + "\u{1F600}".repeat(60);
        expect(emoji.length).toBe(121);
        expect(cutMediaName(emoji)).toBe("a" + "\u{1F600}".repeat(59));
        expect(cutMediaName(emoji).length).toBe(119);
        expect(cutMediaName("x".repeat(120))).toBe("x".repeat(120));
        expect(cutMediaName("x".repeat(121))).toBe("x".repeat(120));
    });
});
