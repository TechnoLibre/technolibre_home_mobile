/** Hex characters a shortened commit hash keeps, enough to stay unique in a repository. */
export const SHORT_HASH_LENGTH = 12;

/**
 * The revision as the repository list shows it: a full commit hash (40 hex
 * characters for SHA-1, 64 for SHA-256) is cut to its first
 * SHORT_HASH_LENGTH characters; a branch, a tag or an already short hash
 * comes back unchanged.
 */
export function shortRevision(revision: string): string {
    return /^([0-9a-f]{40}|[0-9a-f]{64})$/i.test(revision)
        ? revision.slice(0, SHORT_HASH_LENGTH)
        : revision;
}
