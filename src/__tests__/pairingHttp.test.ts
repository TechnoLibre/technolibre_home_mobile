import { describe, it, expect, vi, afterEach } from "vitest";

import { nativePairingHttp, sessionIdFrom } from "../services/pairing/pairingHttp";

describe("pairingHttp", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("sessionIdFrom skips the deleted session", () => {
        expect(sessionIdFrom([
            "session_id=old; Max-Age=0; Path=/",
            "session_id=new123; HttpOnly; Path=/",
        ])).toBe("new123");
    });

    it("sessionIdFrom returns null without a live session_id", () => {
        expect(sessionIdFrom([])).toBeNull();
        expect(sessionIdFrom([
            "session_id=x; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
        ])).toBeNull();
    });

    it("web fallback maps fetch to HttpResponse", async () => {
        const fetchMock = vi.fn(async () => new Response("<html>", {
            status: 404,
            headers: { "Content-Type": "text/html" },
        }));
        vi.stubGlobal("fetch", fetchMock);
        const r = await nativePairingHttp.request({
            method: "GET",
            url: "https://odoo.example.org/web/login?db=demo_db",
            headers: { Cookie: "session_id=abc" },
            followRedirects: false,
        });
        expect(r.status).toBe(404);
        expect(r.data).toBe("<html>");
        expect(r.setCookies).toEqual([]);
        expect(r.headers["content-type"]).toBe("text/html");
        expect(fetchMock).toHaveBeenCalledWith(
            "https://odoo.example.org/web/login?db=demo_db",
            { method: "GET", headers: { Cookie: "session_id=abc" }, body: undefined, redirect: "manual" },
        );
    });
});
