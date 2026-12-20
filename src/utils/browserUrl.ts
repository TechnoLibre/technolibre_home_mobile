/**
 * The address a browser can open for an application's stored URL, or null
 * when none can.
 *
 * The text is trimmed. An `http://` or `https://` URL is kept as typed, in
 * its own case. Any other `scheme://` (ftp, file…) or a `scheme:` not
 * followed by a digit (`javascript:`, `mailto:`) is refused: only a web
 * address may reach the browser. Anything else is a bare host, possibly
 * with a port and a path (`erp.example.com`, `localhost:8069`), and gets
 * `https://` in front. The result must parse with `new URL()`, so a host
 * holding a space or an empty `https://` gives null; so does a blank text.
 */
export function browserUrl(raw: string): string | null {
	const text = raw.trim();
	if (!text) return null;
	let candidate: string;
	if (/^https?:\/\//i.test(text)) {
		candidate = text;
	} else if (/^[a-z][a-z0-9+.-]*:(\/\/|(?!\d))/i.test(text)) {
		return null;
	} else {
		candidate = `https://${text}`;
	}
	try {
		new URL(candidate);
	} catch {
		return null;
	}
	return candidate;
}
