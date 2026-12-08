import { Capacitor } from "@capacitor/core";
import { InAppBrowser, OpenWebViewOptions } from "@capgo/inappbrowser";

export class WebViewUtils {
	public static isMobile(): boolean {
		return Capacitor.getPlatform() !== "web";
	}

	public static clearCache(): Promise<any> {
		return InAppBrowser.clearCache();
	}

	/**
	 * Returns a JavaScript snippet that injects a persistent CSS rule to
	 * add bottom padding equal to the system navigation bar height.
	 * Prepend this to any preShowScript so Odoo content is never hidden
	 * behind the Android back/home button bar.
	 */
	public static safeAreaScript(): string {
		return `(function(){
try{
  var ID='__erplibre_safe_inset';
  var CSS='body{padding-bottom:max(env(safe-area-inset-bottom,0px),56px)!important}';
  function inj(){
    if(!document.getElementById(ID)){
      var s=document.createElement('style');
      s.id=ID;s.textContent=CSS;
      (document.head||document.documentElement).appendChild(s);
    }
  }
  inj();
  new MutationObserver(inj).observe(document.documentElement,{childList:true,subtree:true});
}catch(e){}
})();`;
	}

	/**
	 * Opens `url` in a new window. No script goes with it: the window's
	 * first document is the about:blank of the app's origin, which the
	 * navigation replaces, and a page of another origin is not scriptable
	 * from the app.
	 */
	public static async openWebViewDesktop(url: string): Promise<void> {
		window.open(url);
	}

	public static openWebViewMobile(options: OpenWebViewOptions): Promise<any> {
		return InAppBrowser.openWebView(options);
	}

	/**
	 * Opens the in-app browser and runs `pageScript` on each page it
	 * finishes loading whose origin is `pageOrigin`, through executeScript.
	 * On Android the plugin writes the preShowScript to logcat (Log.i) at
	 * every page load, executeScript writes nothing: a script that carries
	 * a secret goes here, and `options.preShowScript` stays free of it.
	 *
	 * The page's origin starts as `options.url`'s and follows each
	 * urlChangeEvent, which the plugin sends before the page's
	 * browserPageLoaded; a url that does not parse counts as another
	 * origin. The script never reaches a page of another origin, so a
	 * secret it carries never enters that page's engine. This filter is
	 * best effort, as a redirect can land between the event and the
	 * evaluation: a script that must not act elsewhere checks
	 * location.origin itself.
	 *
	 * The listeners are registered before openWebView, since its first
	 * browserPageLoaded fires before openWebView resolves with the web
	 * view's id. Until that id is known every event is taken; once it is,
	 * only the events that carry that id: an event without id comes from
	 * a Custom Tab or from a web view opened without one, never from this
	 * web view. All listeners are removed when it closes, or when
	 * openWebView rejects.
	 */
	public static async openWebViewMobileWithPageScript(
		options: OpenWebViewOptions,
		pageScript: string,
		pageOrigin: string,
	): Promise<void> {
		const originOf = (url?: string) => {
			try {
				return new URL(url ?? "").origin;
			} catch {
				return undefined;
			}
		};
		let id: string | undefined;
		let currentOrigin = originOf(options.url);
		const ours = (eventId?: string) => id === undefined || eventId === id;
		const changed = await InAppBrowser.addListener("urlChangeEvent", (event) => {
			if (!ours(event?.id)) return;
			currentOrigin = originOf(event?.url);
		});
		const loaded = await InAppBrowser.addListener("browserPageLoaded", (event) => {
			if (!ours(event?.id) || currentOrigin !== pageOrigin) return;
			const target = event?.id ?? id;
			InAppBrowser.executeScript(target === undefined ? { code: pageScript } : { code: pageScript, id: target })
				.catch(() => {});
		});
		const removeAll = () => {
			void changed.remove();
			void loaded.remove();
			void closed.remove();
		};
		const closed = await InAppBrowser.addListener("closeEvent", (event) => {
			if (!ours(event?.id)) return;
			removeAll();
		});
		try {
			const opened = await InAppBrowser.openWebView(options);
			id = opened?.id;
		} catch (e: unknown) {
			removeAll();
			throw e;
		}
	}
}
