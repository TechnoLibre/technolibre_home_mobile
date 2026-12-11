import { describe, it, expect, vi, afterEach } from "vitest";

import {
  CleartextNotConfirmedError,
  cleartextConsented,
  requireCleartextConsent,
  serverIdentity,
} from "../services/pairing/serverIdentity";
import { InsecureHttpError, setHttpAllowed } from "../services/odoo/httpPolicy";

/** Sets the app-wide « allow http » option (httpPolicy) over an in-memory localStorage. */
function httpOption(allowed: boolean): void {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
  });
  setHttpAllowed(allowed);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("serverIdentity", () => {
  it("shows the parsed host, port included, with the database and login", () => {
    expect(serverIdentity("https://odoo.example.org:8443/odoo/", "demo_db", "tester")).toEqual({
      host: "odoo.example.org:8443",
      database: "demo_db",
      login: "tester",
      cleartext: false,
    });
  });

  it("an internationalized name reads in punycode", () => {
    expect(serverIdentity("https://éxample.org", "demo_db", "tester").host).toBe("xn--xample-9ua.org");
  });

  it("http:// is cleartext, a URL without scheme is https", () => {
    expect(serverIdentity("http://192.0.2.10:8069", "", "").cleartext).toBe(true);
    expect(serverIdentity("HTTP://odoo.example.org", "", "").cleartext).toBe(true);
    expect(serverIdentity("odoo.example.org", "", "")).toMatchObject({
      host: "odoo.example.org",
      cleartext: false,
    });
  });
});

describe("cleartext consent", () => {
  const plain = serverIdentity("http://odoo.example.org", "demo_db", "tester");
  const tls = serverIdentity("https://odoo.example.org", "demo_db", "tester");

  it("https needs no consent", () => {
    expect(cleartextConsented(tls, "")).toBe(true);
    expect(cleartextConsented(null, "")).toBe(true);
    expect(() => requireCleartextConsent("https://odoo.example.org", false)).not.toThrow();
  });

  it("http needs a consent for that very host", () => {
    expect(cleartextConsented(plain, "")).toBe(false);
    expect(cleartextConsented(plain, "other.example.net")).toBe(false);
    expect(cleartextConsented(plain, "odoo.example.org")).toBe(true);
  });

  it("requireCleartextConsent throws for http unless confirmed, once the app-wide option allows http", () => {
    httpOption(true);
    expect(() => requireCleartextConsent("http://odoo.example.org", undefined)).toThrow(
      CleartextNotConfirmedError
    );
    expect(() => requireCleartextConsent("http://odoo.example.org", true)).not.toThrow();
  });

  it("the app-wide option refusing http comes before any confirmation", () => {
    httpOption(false);
    expect(() => requireCleartextConsent("http://odoo.example.org", true)).toThrow(InsecureHttpError);
    expect(() => requireCleartextConsent("http://odoo.example.org", undefined)).toThrow(InsecureHttpError);
    expect(() => requireCleartextConsent("https://odoo.example.org", undefined)).not.toThrow();
  });
});
