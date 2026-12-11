import { describe, it, expect, vi, afterEach } from "vitest";

import { nativePairingHttp, sessionIdFrom } from "../services/pairing/pairingHttp";
import { InsecureHttpError, setHttpAllowed } from "../services/odoo/httpPolicy";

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

    it("refuses http before any request while the app-wide option refuses it", async () => {
        const store = new Map<string, string>();
        vi.stubGlobal("localStorage", {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => { store.set(k, v); },
        });
        const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
        vi.stubGlobal("fetch", fetchMock);
        const req = { method: "POST" as const, url: "http://odoo.example.org:8069/erplibre_mobile/pair/claim", headers: {} };

        setHttpAllowed(false);
        await expect(nativePairingHttp.request(req)).rejects.toBeInstanceOf(InsecureHttpError);
        expect(fetchMock).not.toHaveBeenCalled();

        setHttpAllowed(true);
        expect((await nativePairingHttp.request(req)).status).toBe(200);
        expect(fetchMock).toHaveBeenCalledTimes(1);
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
