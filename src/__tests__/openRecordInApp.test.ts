import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Dialog } from "@capacitor/dialog";
import { setHttpAllowed } from "../services/odoo/httpPolicy";

const web = vi.hoisted(() => ({
	isMobile: vi.fn(() => false),
	openWebViewDesktop: vi.fn(async (_url: string) => {}),
	openWebViewMobile: vi.fn(async (_options: any) => {}),
	openWebViewMobileWithPageScript: vi.fn(async (_options: any, _script: string, _origin: string) => {}),
	safeAreaScript: vi.fn(() => ""),
}));
vi.mock("../utils/webViewUtils", () => ({ WebViewUtils: web }));

import { openRecordInApp, odooLoginScript, type RecordInApp } from "../utils/openRecordInApp";

function memoryStorage() {
	const data = new Map<string, string>();
	return {
		getItem: (k: string) => data.get(k) ?? null,
		setItem: (k: string, v: string) => { data.set(k, v); },
		removeItem: (k: string) => { data.delete(k); },
	};
}

const record = (p: Partial<RecordInApp> = {}): RecordInApp => ({
	label: "Tâche démo", appUrl: "https://odoo.example.com", username: "alice", password: "pw-demo",
	model: "project.task", resId: 5, ...p,
});

describe("openRecordInApp", () => {
	beforeEach(() => {
		vi.stubGlobal("localStorage", memoryStorage());
		vi.mocked(Dialog.alert).mockClear();
		for (const f of Object.values(web)) f.mockClear();
	});
	afterEach(() => vi.unstubAllGlobals());

	it("opens the record's form, or the path given; the desktop window gets no script nor password", async () => {
		await openRecordInApp(record());
		await openRecordInApp(record({ appUrl: "odoo.example.com/", path: "/mail/message/605" }));
		expect(web.openWebViewDesktop.mock.calls).toEqual([
			["https://odoo.example.com/web#id=5&model=project.task&view_type=form"],
			["https://odoo.example.com/mail/message/605"],
		]);
		web.isMobile.mockReturnValueOnce(true);
		await openRecordInApp(record({ path: "/mail/message/605" }));
		expect(web.openWebViewMobileWithPageScript.mock.calls[0][0]).toMatchObject({ url: "https://odoo.example.com/mail/message/605", title: "Tâche démo" });
	});

	it("on mobile, the password runs as the page script, never in the logged preShowScript", async () => {
		web.isMobile.mockReturnValueOnce(true);
		web.safeAreaScript.mockReturnValueOnce("/* safe area */");
		await openRecordInApp(record({ password: "pw-secret-9" }));
		const [options, pageScript, pageOrigin] = web.openWebViewMobileWithPageScript.mock.calls[0];
		expect(pageOrigin).toBe("https://odoo.example.com");
		expect(options.preShowScript).toBe("/* safe area */");
		expect(JSON.stringify(options)).not.toContain("pw-secret-9");
		expect(pageScript).toContain('"pw-secret-9"');
		expect(pageScript).toContain('if (location.origin !== "https://odoo.example.com") return;');
		expect(web.openWebViewMobile).not.toHaveBeenCalled();
	});

	it("the login script is bound to the server's origin, port and scheme included", async () => {
		web.isMobile.mockReturnValueOnce(true);
		await openRecordInApp(record({ appUrl: "odoo.example.com:8443/odoo/", path: "/web/login" }));
		const [options, script, pageOrigin] = web.openWebViewMobileWithPageScript.mock.calls[0];
		expect(options.url).toBe("https://odoo.example.com:8443/odoo/web/login");
		expect(pageOrigin).toBe("https://odoo.example.com:8443");
		expect(script).toContain('if (location.origin !== "https://odoo.example.com:8443") return;');
	});

	it("a web view that fails to open is reported in a dialog", async () => {
		web.isMobile.mockReturnValueOnce(true);
		web.openWebViewMobileWithPageScript.mockRejectedValueOnce(new Error("no web view"));
		await openRecordInApp(record());
		await vi.waitFor(() => expect(Dialog.alert).toHaveBeenCalledWith({ message: "no web view" }));
	});

	it("a url that does not parse is refused before the web view", async () => {
		await openRecordInApp(record({ appUrl: "https://" }));
		expect(Dialog.alert).toHaveBeenCalledTimes(1);
		expect(web.openWebViewDesktop).not.toHaveBeenCalled();
	});

	it("an http server not allowed is refused before the web view", async () => {
		await openRecordInApp(record({ appUrl: "http://odoo.example.com", path: "/mail/message/605" }));
		expect(Dialog.alert).toHaveBeenCalledTimes(1);
		expect(web.openWebViewDesktop).not.toHaveBeenCalled();
		expect(web.openWebViewMobile).not.toHaveBeenCalled();
		setHttpAllowed(true);
		await openRecordInApp(record({ appUrl: "http://odoo.example.com", path: "/mail/message/605" }));
		expect(web.openWebViewDesktop.mock.calls[0][0]).toBe("http://odoo.example.com/mail/message/605");
	});
});

/**
 * Runs odooLoginScript against a fake login page at `origin`: `touched`
 * counts every read of `document`, the inputs keep what the script types.
 */
async function runLoginScript(script: string, origin: string) {
	const user: any = { dispatchEvent: vi.fn() };
	const pass: any = { dispatchEvent: vi.fn() };
	const btn: any = { scrollIntoView: vi.fn(), click: vi.fn() };
	let touched = 0;
	const page: any = {
		documentElement: {},
		querySelector: () => null,
		evaluate: (xpath: string) => ({
			singleNodeValue: xpath.includes("@id='login'") ? user : xpath.includes("@id='password'") ? pass : btn,
		}),
	};
	const document = new Proxy(page, { get: (t, k) => { touched++; return t[k]; } });
	const window: any = {};
	const run = new Function(
		"location", "document", "window", "XPathResult", "MutationObserver", "requestAnimationFrame",
		"return " + script.trim().replace(/;$/, ""),
	);
	const done = run({ origin }, document, window, { FIRST_ORDERED_NODE_TYPE: 9 }, class { observe() {} disconnect() {} },
		(cb: () => void) => setTimeout(cb, 0));
	await vi.advanceTimersByTimeAsync(20000);
	await done;
	return { user, pass, btn, window, touched: () => touched };
}

describe("odooLoginScript", () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	const script = odooLoginScript("https://odoo.example.com", "alice", 'p"w\\</script>\n');

	it("fills and submits the login form on the server's origin", async () => {
		const r = await runLoginScript(script, "https://odoo.example.com");
		expect(r.user.value).toBe("alice");
		expect(r.pass.value).toBe('p"w\\</script>\n');
		expect(r.btn.click).toHaveBeenCalledTimes(1);
		expect(r.window.__autoLoginSubmitted).toBe(true);
	});

	it("does nothing on another origin: no DOM read, nothing typed", async () => {
		for (const origin of ["https://evil.example", "http://odoo.example.com", "https://odoo.example.com:8443", "null"]) {
			const r = await runLoginScript(script, origin);
			expect(r.touched()).toBe(0);
			expect(r.user.value).toBeUndefined();
			expect(r.pass.value).toBeUndefined();
			expect(r.btn.click).not.toHaveBeenCalled();
		}
	});
});
