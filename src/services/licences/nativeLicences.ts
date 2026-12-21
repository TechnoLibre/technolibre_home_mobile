/**
 * The libraries the Android app carries besides its web bundle, as
 * scripts/native-licences.mjs lists them from the build in
 * src/assets/licenses/native-android.json, and the licence texts to show
 * them with.
 */
import nativeAndroid from "../../assets/licenses/native-android.json";

export type NativeOrigin = "maven" | "capacitor" | "native-code";

export interface NativeNotice {
    /** "group:artifact" for Maven, the npm package for a Capacitor plugin, the project name for C++ code. */
    name: string;
    version: string;
    /** SPDX identifier or expression, "LicenseRef-Google-Terms" or "LicenseRef-Undeclared". */
    license: string;
    /** Source repository or project page; null when the package names none. */
    url: string | null;
    origin: NativeOrigin;
    /** The component's own LICENSE text, when the script read one from disk. */
    text?: string;
}

export interface NativeLicenceGroup {
    license: string;
    notices: NativeNotice[];
}

export const NATIVE_NOTICES: NativeNotice[] = nativeAndroid as NativeNotice[];

/**
 * Notices grouped by their exact `license` string: SPDX groups in ascending
 * order, then the LicenseRef-* groups, each group's notices by name.
 */
export function groupByLicence(notices: NativeNotice[]): NativeLicenceGroup[] {
    const byLicence = new Map<string, NativeNotice[]>();
    for (const n of notices) {
        const list = byLicence.get(n.license) ?? [];
        list.push(n);
        byLicence.set(n.license, list);
    }
    const isRef = (license: string) => license.startsWith("LicenseRef-");
    return [...byLicence.keys()]
        .sort((a, b) => Number(isRef(a)) - Number(isRef(b)) || a.localeCompare(b))
        .map((license) => ({
            license,
            notices: byLicence.get(license)!.slice().sort((a, b) => a.name.localeCompare(b.name)),
        }));
}

/**
 * Compares two versions part by part, numerically, from the left: a leading
 * "v" and what follows the digits of a part ("-android", "-beta1") are
 * ignored, a missing part counts as 0. Negative when a < b.
 */
export function compareVersions(a: string, b: string): number {
    const parts = (v: string) => v.trim().replace(/^v/i, "").split(".").map((p) => parseInt(p, 10) || 0);
    const pa = parts(a);
    const pb = parts(b);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const d = (pa[i] ?? 0) - (pb[i] ?? 0);
        if (d !== 0) return d;
    }
    return 0;
}

/**
 * The SPDX texts of src/assets/licenses/, by file name without ".txt"; a
 * file named after an expression has its spaces replaced by "-". The
 * per-package notices (`*.LICENSE.txt`) of the web libraries are left out.
 */
const SPDX_TEXTS: Record<string, string> = Object.fromEntries(
    Object.entries(import.meta.glob("../../assets/licenses/*.txt", { query: "?raw", import: "default", eager: true }) as Record<string, string>)
        .map(([path, text]) => [path.replace(/^.*\//, "").replace(/\.txt$/, ""), text] as const)
        .filter(([id]) => !id.endsWith(".LICENSE")),
);

/**
 * The family text of a licence string: the file named after it when there is
 * one (an expression such as "Apache-2.0 WITH LLVM-exception" has its own),
 * otherwise the texts of the identifiers it combines, joined by a blank
 * line. Empty for a LicenseRef-* or an identifier with no text.
 */
export function familyTextOf(license: string): string {
    const own = SPDX_TEXTS[license.trim().replace(/\s+/g, "-")];
    if (own) return own;
    const ids = license.split(/[()\s]+/).filter((id) => id && !/^(AND|OR|WITH)$/.test(id));
    return [...new Set(ids)].map((id) => SPDX_TEXTS[id]).filter(Boolean).join("\n\n");
}

/** Exact `license` string of NATIVE_NOTICES → its family text, for every licence that has one. */
export const LICENCE_FAMILY_TEXTS: Record<string, string> = Object.fromEntries(
    [...new Set(NATIVE_NOTICES.map((n) => n.license))]
        .map((license) => [license, familyTextOf(license)] as const)
        .filter(([, text]) => text.length > 0),
);
