import { ManifestProject } from "../../../models/manifestProject";

/**
 * Extracts the Odoo version from a manifest path prefix.
 * "odoo18.0/addons/…" → "18.0"; "mobile/…" → "".
 */
export function odooVersionOfPath(path: string): string {
    const m = path.match(/^odoo(\d+\.\d+)\//);
    return m ? m[1] : "";
}

/**
 * Extracts the first path segment of the GitHub/GitLab URL as the
 * organisation name. "https://github.com/OCA/web.git" → "OCA".
 * Returns "" for malformed URLs.
 */
export function orgFromUrl(url: string): string {
    try {
        const parts = new URL(url).pathname.split("/").filter(Boolean);
        return parts[0] ?? "";
    } catch {
        return "";
    }
}

/**
 * Returns sorted unique Odoo versions present in the project list,
 * newest first. Projects without a version prefix are not counted.
 */
export function allVersions(projects: ManifestProject[]): string[] {
    const vs = new Set<string>();
    for (const p of projects) {
        const v = odooVersionOfPath(p.path);
        if (v) vs.add(v);
    }
    return [...vs].sort((a, b) => {
        const parse = (s: string) => s.split(".").map(Number) as [number, number];
        const [aMaj, aMin] = parse(a);
        const [bMaj, bMin] = parse(b);
        return bMaj !== aMaj ? bMaj - aMaj : (bMin ?? 0) - (aMin ?? 0);
    });
}

/**
 * Returns sorted unique organisations present in the project list.
 */
export function allOrgs(projects: ManifestProject[]): string[] {
    const os = new Set<string>();
    for (const p of projects) {
        const o = orgFromUrl(p.url);
        if (o) os.add(o);
    }
    return [...os].sort((a, b) => a.localeCompare(b));
}

export interface RepoGroup {
    /** Odoo version key, e.g. "18.0", or "" for the "Other" group. */
    key: string;
    projects: ManifestProject[];
}

/**
 * Groups projects by Odoo version (descending), with an "Other" group
 * at the end for projects that have no version prefix.
 */
export function groupByVersion(projects: ManifestProject[]): RepoGroup[] {
    const byVersion = new Map<string, ManifestProject[]>();
    const other: ManifestProject[] = [];

    for (const p of projects) {
        const v = odooVersionOfPath(p.path);
        if (v) {
            if (!byVersion.has(v)) byVersion.set(v, []);
            byVersion.get(v)!.push(p);
        } else {
            other.push(p);
        }
    }

    // Sort versions newest-first.
    const sorted = allVersions(projects);
    const groups: RepoGroup[] = sorted.map((v) => ({
        key: v,
        projects: byVersion.get(v) ?? [],
    }));

    if (other.length > 0) groups.push({ key: "", projects: other });
    return groups;
}
