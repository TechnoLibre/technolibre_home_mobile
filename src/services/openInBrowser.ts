import { CardActions, cardActionsAvailable } from "../plugins/cardActionsPlugin";

/** What openInBrowser reaches the platform through; tests pass their own. */
export interface OpenDeps {
	/** Whether the native CardActions plugin exists (Android). */
	native: () => boolean;
	/** Hands the URL to the system's view intent, rejects when no app opens it. */
	openUrl: (url: string) => Promise<void>;
	/** Opens the URL in a new browsing context. */
	windowOpen: (url: string) => void;
}

const PLATFORM: OpenDeps = {
	native: cardActionsAvailable,
	openUrl: (url) => CardActions.openUrl({ url }),
	windowOpen: (url) => {
		window.open(url, "_blank", "noopener");
	},
};

/**
 * Opens an http(s) URL in the system browser, never in the app's WebView.
 *
 * On Android the URL goes to CardActions.openUrl, a browsable ACTION_VIEW
 * intent: the promise rejects when no app takes it ("no_app") or the scheme
 * is refused ("bad_scheme"). Elsewhere it opens a new browsing context
 * without access to this page (noopener), which reports no failure. The
 * caller passes a URL already checked by browserUrl.
 */
export async function openInBrowser(url: string, deps: OpenDeps = PLATFORM): Promise<void> {
	if (deps.native()) {
		await deps.openUrl(url);
		return;
	}
	deps.windowOpen(url);
}
