/**
 * Copies a text to the system clipboard for a reading page's « Copier le
 * texte » button. Resolves "copied" once the clipboard took it, "failed"
 * on any refusal: no Clipboard API (an insecure context, an older WebView),
 * a denied permission, a rejected write. Never throws.
 */
export async function copyText(text: string): Promise<"copied" | "failed"> {
	try {
		await navigator.clipboard.writeText(text);
		return "copied";
	} catch {
		return "failed";
	}
}
