/**
 * Stable ids of the media library, derived from what names a folder and
 * never from a counter: the same tree URI gives the same root id, the same
 * root and relative path the same album id, across rescans and across a
 * removal followed by adding the folder again.
 *
 * A relative path is the display names from the root joined by `/`, "" for
 * the root itself, with neither a leading nor a trailing `/`.
 */

/** Id of the "all phone media" source (MediaStore); its root URI is "mediastore:external". */
export const PHONE_ROOT_ID = "phone";

const ALBUM_ID = /^[0-9a-f]{24}$/;

/** Lower-case hex SHA-256 of the text's UTF-8 bytes. */
export async function sha256Hex(text: string): Promise<string> {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** "saf-" then the first 16 hex of the SHA-256 of the tree URI as stored. */
export async function rootIdOf(treeUri: string): Promise<string> {
    return "saf-" + (await sha256Hex(treeUri)).slice(0, 16);
}

/** The first 24 hex of the SHA-256 of `rootId + "\n" + relPath`. */
export async function albumIdOf(rootId: string, relPath: string): Promise<string> {
    return (await sha256Hex(rootId + "\n" + relPath)).slice(0, 24);
}

/** True for exactly 24 lower-case hex characters, the only form a cover file name may take. */
export function isAlbumId(id: string): boolean {
    return ALBUM_ID.test(id);
}
