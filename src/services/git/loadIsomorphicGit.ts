/**
 * Loads isomorphic-git on demand, after making sure the global `Buffer` it
 * relies on exists.
 *
 * isomorphic-git hashes, packs and parses git objects through the Node.js
 * `Buffer` global and does not import it. Node and the test runner provide
 * it; the Android WebView does not, so the first `git.add` throws
 * "ReferenceError: Buffer is not defined". The `buffer` package is the
 * browser implementation of the same API.
 *
 * Both imports stay lazy so neither library weighs on startup.
 */
export async function loadIsomorphicGit(): Promise<typeof import("isomorphic-git")> {
    const scope = globalThis as unknown as { Buffer?: unknown };
    if (typeof scope.Buffer === "undefined") {
        scope.Buffer = (await import("buffer")).Buffer;
    }
    return import("isomorphic-git");
}
