import { ManifestProject } from "../../../models/manifestProject";

/**
 * Filters manifest projects by a free-text query.
 *
 * Matches when the query appears (case-insensitive) in either the
 * project name or its URL. An empty query returns all projects unchanged.
 * The currently-selected project is never excluded from the result — the
 * caller passes `selectedSlug` so the active chip stays visible even when
 * the query would otherwise hide it.
 *
 * Returns a new array; the input is not mutated.
 */
export function filterRepos(
    projects: ManifestProject[],
    query: string,
    selectedSlug = "",
): ManifestProject[] {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) => {
        if (p.slug === selectedSlug) return true;
        return (
            p.name.toLowerCase().includes(q) ||
            p.url.toLowerCase().includes(q)
        );
    });
}
