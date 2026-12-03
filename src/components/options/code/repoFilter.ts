import { ManifestProject } from "../../../models/manifestProject";

/**
 * Filters manifest projects by a free-text query.
 *
 * Matches when the query appears (case-insensitive) in either the
 * project name or its URL. An empty query returns all projects unchanged.
 * The currently-selected project is never excluded from the result — the
 * caller passes `selectedUrl` so the selection stays visible even when the
 * active chip would otherwise be filtered out.
 *
 * Returns a new array; the input is not mutated.
 */
export function filterRepos(
    projects: ManifestProject[],
    query: string,
    selectedUrl = "",
): ManifestProject[] {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) => {
        if (p.url === selectedUrl) return true;
        return (
            p.name.toLowerCase().includes(q) ||
            p.url.toLowerCase().includes(q)
        );
    });
}
