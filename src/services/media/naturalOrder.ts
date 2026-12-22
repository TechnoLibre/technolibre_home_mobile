/**
 * The natural order of the media library: « 2 » before « 10 », case and
 * accents folded, no locale. NaturalOrder.java implements the same rules
 * and both read src/__tests__/fixtures/mediaNaturalOrder.json in their
 * tests, so the native player's queue plays the order the album shows.
 *
 * fold: NFD, every U+0300–U+036F combining mark removed, lower-cased.
 * runs: both folded texts split into maximal runs of ASCII digits and of
 * non-digits, compared run by run: two digit runs by value (leading zeros
 * stripped, then the shorter string first, then code-unit order, so a run
 * of any length compares without overflow), a digit run before a text run,
 * two text runs by UTF-16 code units; when every run of the shorter list
 * ties, the one with fewer runs comes first.
 */

const COMBINING_MARKS = /[̀-ͯ]/g;
const RUN = /[0-9]+|[^0-9]+/g;
const DIGITS = /^[0-9]/;

/** Compares two strings by their UTF-16 code units, as `<` does. */
function codeUnits(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

/** Text decomposed, stripped of U+0300–U+036F marks, lower-cased without a locale. */
function fold(s: string): string {
    return s.normalize("NFD").replace(COMBINING_MARKS, "").toLowerCase();
}

/** A digit run without its leading zeros; a run of zeros reads "0". */
function digitValue(run: string): string {
    const stripped = run.replace(/^0+/, "");
    return stripped === "" ? "0" : stripped;
}

function compareRun(x: string, y: string): number {
    const xDigits = DIGITS.test(x);
    const yDigits = DIGITS.test(y);
    if (xDigits && yDigits) {
        const vx = digitValue(x);
        const vy = digitValue(y);
        if (vx.length !== vy.length) return vx.length - vy.length;
        return codeUnits(vx, vy);
    }
    if (xDigits) return -1;
    if (yDigits) return 1;
    return codeUnits(x, y);
}

function runs(a: string, b: string): number {
    const ra = fold(a).match(RUN) ?? [];
    const rb = fold(b).match(RUN) ?? [];
    const shared = Math.min(ra.length, rb.length);
    for (let i = 0; i < shared; i++) {
        const c = compareRun(ra[i], rb[i]);
        if (c !== 0) return c;
    }
    return ra.length - rb.length;
}

/** The file name without its last extension; a name whose only dot leads keeps it. */
function stem(name: string): string {
    const dot = name.lastIndexOf(".");
    return dot > 0 ? name.slice(0, dot) : name;
}

/** Order of texts (album names, relative paths): runs, then the originals' code units. */
export function naturalCompare(a: string, b: string): number {
    return runs(a, b) || codeUnits(a, b);
}

/**
 * Order of file names: their stems by runs (« Track » before « Track 2 »
 * whatever the extensions), then the whole names by runs, then code units.
 */
export function fileOrder(a: string, b: string): number {
    return runs(stem(a), stem(b)) || runs(a, b) || codeUnits(a, b);
}

/** A new array of the items sorted by `compare` on `key`; equal keys keep their input order. */
export function sortedBy<T>(
    items: readonly T[],
    key: (item: T) => string,
    compare: (a: string, b: string) => number,
): T[] {
    return [...items].sort((x, y) => compare(key(x), key(y)));
}
