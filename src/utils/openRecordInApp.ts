import { Dialog } from "@capacitor/dialog";
import { WebViewUtils } from "./webViewUtils";
import { assertUrlAllowed } from "../services/odoo/httpPolicy";

/** A page of an Odoo server to show in the app's web view, and the login it opens with. */
export interface OdooPageInApp {
	label: string;
	appUrl: string;
	username: string;
	password: string;
	/** The page to open, from the server's root ("/web/login", "/mail/message/42"). */
	path: string;
}

/** A record of an Odoo application to show in the app's web view, and the login it opens with. */
export interface RecordInApp {
	label: string;
	appUrl: string;
	username: string;
	password: string;
	model: string;
	resId: number;
	/** A page of the server to open instead of the record's form ("/mail/message/42"), from its root. */
	path?: string;
}

/** The path of a record's form on an Odoo server, from the server's root. */
export function recordPath(model: string, resId: number): string {
	return `/web#id=${resId}&model=${encodeURIComponent(model)}&view_type=form`;
}

/**
 * The URL of a record's form on an Odoo server, or of its page at `path`
 * (from the server's root). A url without a scheme gets https://.
 */
export function recordUrl(appUrl: string, model: string, resId: number, path?: string): string {
	const baseUrl = /^https?:\/\//i.test(appUrl) ? appUrl : "https://" + appUrl;
	return baseUrl.replace(/\/+$/, "") + (path ?? recordPath(model, resId));
}

/**
 * Returns the script that fills and submits Odoo's login form with
 * `username` and `password`. Its first statement compares the page's
 * location.origin with `origin` and returns on any other origin, before
 * the credentials reach the DOM: a link that leaves the server, or a
 * redirect to a third-party login, gets nothing typed into it. The
 * credentials are JSON string literals, so no character of theirs ends
 * the literal.
 */
export function odooLoginScript(origin: string, username: string, password: string): string {
	return `(async () => {
  if (location.origin !== ${JSON.stringify(origin)}) return;
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  function getElementByXPath(xpath) {
    return document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue || null;
  }
  function waitForXPathWithObserver(xpath, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const found = getElementByXPath(xpath);
      if (found) return resolve(found);
      let settled = false;
      const obs = new MutationObserver(() => {
        const el = getElementByXPath(xpath);
        if (el) { settled = true; obs.disconnect(); resolve(el); }
      });
      obs.observe(document.documentElement, { childList: true, subtree: true });
      setTimeout(() => { if (!settled) { obs.disconnect(); reject(new Error('Timeout: ' + xpath)); } }, timeout);
    });
  }
  function setInputValue(el, value) {
    try {
      const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value');
      if (d && d.set) d.set.call(el, value); else el.value = value;
    } catch { el.value = value; }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const ERR_SEL = '.alert.alert-danger';
  async function hasErrAfter(ms) { await sleep(ms); return !!document.querySelector(ERR_SEL); }
  if (window.__autoLoginSubmitted) return;
  if (await hasErrAfter(400)) return;
  try {
    const SUBMIT = "//button[@type='submit' and (contains(normalize-space(.), 'Log in') or contains(normalize-space(.), 'Se connecter') or contains(normalize-space(.), 'Connexion'))]";
    const [userEl, passEl] = await Promise.all([
      waitForXPathWithObserver("//*[@id='login']"),
      waitForXPathWithObserver("//*[@id='password']")
    ]);
    setInputValue(userEl, ${JSON.stringify(username)});
    setInputValue(passEl, ${JSON.stringify(password)});
    await sleep(250);
    if (!!document.querySelector(ERR_SEL)) return;
    const btn = await waitForXPathWithObserver(SUBMIT, 5000).catch(() => null);
    if (!btn || !!document.querySelector(ERR_SEL)) return;
    window.__autoLoginSubmitted = true;
    btn.scrollIntoView({ block: 'center' });
    await new Promise(r => requestAnimationFrame(r));
    btn.click();
  } catch(e) { console.error('[loginScript]', e); }
})();`;
}

/**
 * Opens the server's page at `path` in the web view (in-app browser on
 * mobile, a window on desktop), with odooLoginScript bound to the
 * server's origin on mobile. An http url the user did not allow, or a url
 * that does not parse, is refused with a dialog before anything opens, as
 * sync requests are: the script types the password into the page. A web
 * view that fails to open is reported in a dialog as well.
 *
 * The login applies only to the origin of `appUrl`: a server that
 * redirects to another origin (bare domain to www, http to https, another
 * port) opens without it, and `appUrl` has to be the server's final origin
 * for the login to happen.
 *
 * On mobile the login script runs through executeScript after each load
 * of a page of the server's origin
 * (WebViewUtils.openWebViewMobileWithPageScript), never as the
 * preShowScript, which the plugin writes to logcat at every page load and
 * which carries only the safe-area style. The desktop window gets neither
 * the script nor the credentials: a window of another origin is not
 * scriptable from the app, so its user logs in by hand.
 */
export async function openOdooPageInApp(page: OdooPageInApp): Promise<void> {
	const baseUrl = /^https?:\/\//i.test(page.appUrl) ? page.appUrl : "https://" + page.appUrl;
	let origin: string;
	try {
		assertUrlAllowed(baseUrl);
		origin = new URL(baseUrl).origin;
	} catch (e: unknown) {
		await Dialog.alert({ message: e instanceof Error ? e.message : String(e) });
		return;
	}
	const url = baseUrl.replace(/\/+$/, "") + page.path;

	if (WebViewUtils.isMobile()) {
		const loginScript = odooLoginScript(origin, page.username, page.password);
		void WebViewUtils.openWebViewMobileWithPageScript({
			url,
			title: page.label,
			isPresentAfterPageLoad: true,
			preShowScript: WebViewUtils.safeAreaScript(),
			enabledSafeBottomMargin: true,
			toolbarColor: "#1a1a1a",
			toolbarTextColor: "#ffffff",
			activeNativeNavigationForWebview: true,
		}, loginScript, origin).catch((e: unknown) => {
			void Dialog.alert({ message: e instanceof Error ? e.message : String(e) });
		});
	} else {
		void WebViewUtils.openWebViewDesktop(url);
	}
}

/**
 * Opens a record's form, or the server's page at `path`, through
 * openOdooPageInApp: same login, same http policy.
 */
export async function openRecordInApp(app: RecordInApp): Promise<void> {
	await openOdooPageInApp({
		label: app.label,
		appUrl: app.appUrl,
		username: app.username,
		password: app.password,
		path: app.path ?? recordPath(app.model, app.resId),
	});
}
