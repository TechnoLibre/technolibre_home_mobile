/**
 * Pure helpers of the hardware guides: the addresses their buttons hand to
 * openInBrowser, and what an open failure shows. A device name enters an
 * address only through encodeURIComponent; without one, the site's front
 * page stands in for the search.
 */

/** iFixit's front page: the repair guide's link when the phone gives no name. */
export const IFIXIT_HOME = "https://www.ifixit.com/";

/**
 * iFixit's search for `query` (the phone's maker and model), or its front
 * page when the query is null or blank. The search page answers for any
 * text, a model iFixit has no guide for included.
 */
export function ifixitSearchUrl(query: string | null): string {
    const q = query?.trim() ?? "";
    return q === "" ? IFIXIT_HOME : `https://www.ifixit.com/Search?query=${encodeURIComponent(q)}`;
}

/** Why a link did not open: no app takes it, or any other rejection. */
export type LinkFailure = "no_app" | "failed";

/** The failure of an openInBrowser rejection: "no_app" for CardActions' code of that name, "failed" otherwise. */
export function linkFailure(e: unknown): LinkFailure {
    return (e as { code?: unknown } | null)?.code === "no_app" ? "no_app" : "failed";
}
