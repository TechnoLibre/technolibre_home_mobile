import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockGetPlatform, mockClearCache, mockOpenWebView, mockExecuteScript, listeners } = vi.hoisted(() => ({
    mockGetPlatform: vi.fn(),
    mockClearCache: vi.fn(),
    mockOpenWebView: vi.fn(),
    mockExecuteScript: vi.fn(async (_o: any) => {}),
    listeners: new Map<string, { fn: (e: any) => void; remove: any }>(),
}));

vi.mock("@capacitor/core", () => ({
    Capacitor: { getPlatform: mockGetPlatform },
}));

vi.mock("@capgo/inappbrowser", () => ({
    InAppBrowser: {
        clearCache: mockClearCache,
        openWebView: mockOpenWebView,
        executeScript: mockExecuteScript,
        addListener: vi.fn(async (name: string, fn: (e: any) => void) => {
            const handle = { fn, remove: vi.fn(async () => { listeners.delete(name); }) };
            listeners.set(name, handle);
            return { remove: handle.remove };
        }),
    },
}));

import { WebViewUtils } from "../utils/webViewUtils";

describe("WebViewUtils", () => {
    beforeEach(() => {
        mockGetPlatform.mockReset();
        mockClearCache.mockReset();
        mockOpenWebView.mockReset();
        mockExecuteScript.mockClear();
        listeners.clear();
    });

    describe("isMobile", () => {
        it("returns false on the web platform", () => {
            mockGetPlatform.mockReturnValue("web");
            expect(WebViewUtils.isMobile()).toBe(false);
        });

        it("returns true on android and ios", () => {
            mockGetPlatform.mockReturnValue("android");
            expect(WebViewUtils.isMobile()).toBe(true);
            mockGetPlatform.mockReturnValue("ios");
            expect(WebViewUtils.isMobile()).toBe(true);
        });
    });

    describe("clearCache", () => {
        it("delegates to InAppBrowser", async () => {
            mockClearCache.mockResolvedValue(undefined);
            await WebViewUtils.clearCache();
            expect(mockClearCache).toHaveBeenCalledTimes(1);
        });
    });

    describe("safeAreaScript", () => {
        it("returns a self-invoking JS string that injects a style tag", () => {
            const s = WebViewUtils.safeAreaScript();
            expect(s.startsWith("(function(){")).toBe(true);
            expect(s).toContain("__erplibre_safe_inset");
            expect(s).toContain("padding-bottom");
            expect(s).toContain("env(safe-area-inset-bottom");
            // MutationObserver re-injects on DOM rewrite (Odoo SPA).
            expect(s).toContain("MutationObserver");
        });

        it("uses a fallback of 56 px when safe-area inset is unavailable", () => {
            expect(WebViewUtils.safeAreaScript()).toContain("56px");
        });
    });

    describe("openWebViewMobile", () => {
        it("delegates the options object verbatim", async () => {
            mockOpenWebView.mockResolvedValue("ok");
            const opts = { url: "https://x", title: "T" } as any;
            await WebViewUtils.openWebViewMobile(opts);
            expect(mockOpenWebView).toHaveBeenCalledWith(opts);
        });
    });

    describe("openWebViewMobileWithPageScript", () => {
        const fire = (name: string, e: any) => listeners.get(name)?.fn(e);

        it("runs the page script through executeScript on each page load, never as preShowScript", async () => {
            mockOpenWebView.mockImplementation(async () => {
                fire("browserPageLoaded", { id: "wv1" });
                return { id: "wv1" };
            });
            const opts = { url: "https://x", title: "T", preShowScript: "/* style */" } as any;
            await WebViewUtils.openWebViewMobileWithPageScript(opts, "/* secret */", "https://x");
            expect(mockOpenWebView).toHaveBeenCalledWith(opts);
            expect(JSON.stringify(mockOpenWebView.mock.calls[0][0])).not.toContain("secret");
            fire("browserPageLoaded", { id: "wv1" });
            expect(mockExecuteScript.mock.calls).toEqual([
                [{ code: "/* secret */", id: "wv1" }],
                [{ code: "/* secret */", id: "wv1" }],
            ]);
        });

        it("ignores the page loads of another web view, or without id, once its own id is known", async () => {
            mockOpenWebView.mockResolvedValue({ id: "wv1" });
            await WebViewUtils.openWebViewMobileWithPageScript({ url: "https://x" } as any, "s", "https://x");
            fire("browserPageLoaded", { id: "wv2" });
            fire("browserPageLoaded", {});
            expect(mockExecuteScript).not.toHaveBeenCalled();
        });

        it("runs the page script only on the pages of its origin, as urlChangeEvent reports them", async () => {
            mockOpenWebView.mockResolvedValue({ id: "wv1" });
            await WebViewUtils.openWebViewMobileWithPageScript(
                { url: "https://odoo.example.com/web/login" } as any, "s", "https://odoo.example.com");
            fire("browserPageLoaded", { id: "wv1" });
            for (const url of ["https://evil.example/login", "http://odoo.example.com/web", "https://odoo.example.com:8443/web", "about:blank", ""]) {
                fire("urlChangeEvent", { id: "wv1", url });
                fire("browserPageLoaded", { id: "wv1" });
            }
            fire("urlChangeEvent", { id: "wv2", url: "https://odoo.example.com/web" });
            fire("browserPageLoaded", { id: "wv1" });
            expect(mockExecuteScript).toHaveBeenCalledTimes(1);
            fire("urlChangeEvent", { id: "wv1", url: "https://odoo.example.com/odoo/action-1" });
            fire("browserPageLoaded", { id: "wv1" });
            expect(mockExecuteScript).toHaveBeenCalledTimes(2);
        });

        it("removes its listeners when the web view closes, or when it fails to open", async () => {
            mockOpenWebView.mockResolvedValue({ id: "wv1" });
            await WebViewUtils.openWebViewMobileWithPageScript({ url: "https://x" } as any, "s", "https://x");
            fire("closeEvent", { id: "wv2", url: "https://x" });
            fire("closeEvent", { url: "https://x" });
            expect(listeners.size).toBe(3);
            fire("closeEvent", { id: "wv1", url: "https://x" });
            expect(listeners.size).toBe(0);

            mockOpenWebView.mockRejectedValue(new Error("no web view"));
            await expect(WebViewUtils.openWebViewMobileWithPageScript({ url: "https://x" } as any, "s", "https://x")).rejects.toThrow("no web view");
            expect(listeners.size).toBe(0);
        });
    });
});
