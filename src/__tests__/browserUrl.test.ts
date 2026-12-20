import { describe, expect, it, vi } from "vitest";

import { browserUrl } from "../utils/browserUrl";
import { openInBrowser } from "../services/openInBrowser";

describe("browserUrl", () => {
    it.each([
        ["erp.example.com", "https://erp.example.com"],
        ["  erp.example.com:8069/web ", "https://erp.example.com:8069/web"],
        ["localhost:8069", "https://localhost:8069"],
        ["http://test.invalid:8069", "http://test.invalid:8069"],
        ["HTTPS://Erp.Example.com", "HTTPS://Erp.Example.com"],
        ["", null],
        ["   ", null],
        ["javascript:alert(1)", null],
        ["mailto:a@example.com", null],
        ["ftp://files.example.com", null],
        ["exa mple.com", null],
    ])("browserUrl(%j) is %j", (raw, want) => expect(browserUrl(raw)).toBe(want));
});

describe("openInBrowser", () => {
    function deps(native: boolean) {
        return {
            native: () => native,
            openUrl: vi.fn(async (_url: string) => {}),
            windowOpen: vi.fn((_url: string) => {}),
        };
    }

    it("openInBrowser hands the URL to the native view intent on Android, never to the app WebView", async () => {
        const d = deps(true);
        await openInBrowser("https://erp.example.com", d);
        expect(d.openUrl).toHaveBeenCalledWith("https://erp.example.com");
        expect(d.windowOpen).not.toHaveBeenCalled();
    });

    it("openInBrowser opens a new browsing context off Android", async () => {
        const d = deps(false);
        await openInBrowser("https://erp.example.com", d);
        expect(d.windowOpen).toHaveBeenCalledWith("https://erp.example.com");
        expect(d.openUrl).not.toHaveBeenCalled();
    });

    it("a native refusal reaches the caller", async () => {
        const d = deps(true);
        d.openUrl.mockRejectedValueOnce(new Error("no_app"));
        await expect(openInBrowser("https://erp.example.com", d)).rejects.toThrow("no_app");
    });
});
