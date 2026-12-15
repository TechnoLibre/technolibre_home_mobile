/** undefined until read; the name, or null without WebGL. */
let cached: string | null | undefined;

/**
 * The GPU's name as the WebView's WebGL reports it: the unmasked renderer of
 * WEBGL_debug_renderer_info when exposed, else RENDERER; null without
 * WebGL. The chip does not change, so it is read once per process, and the
 * throwaway context is released at once (WebViews cap live contexts).
 */
export function readGpuRenderer(doc: Document = document): string | null {
    if (cached !== undefined) return cached;
    cached = null;
    try {
        const canvas = doc.createElement("canvas");
        const gl = canvas.getContext("webgl") as WebGLRenderingContext | null;
        if (!gl) return cached;
        const info = gl.getExtension("WEBGL_debug_renderer_info");
        const name: unknown = info
            ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL)
            : gl.getParameter(gl.RENDERER);
        gl.getExtension("WEBGL_lose_context")?.loseContext();
        if (typeof name === "string" && name.trim()) cached = name.trim();
    } catch {
        // no canvas or WebGL refused: the name stays unknown
    }
    return cached;
}

/** Forgets the read name; tests only. */
export function resetGpuRendererCache(): void {
    cached = undefined;
}
