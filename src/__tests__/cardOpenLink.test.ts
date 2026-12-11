import { describe, expect, it } from "vitest";

import { linkCheck } from "../services/card/openLink";

describe("linkCheck", () => {
  it("accepts the four schemes and refuses the rest", () => {
    expect(linkCheck("https://example.org/a")).toEqual({ url: "https://example.org/a", host: "example.org", warnings: [] });
    expect(linkCheck("mailto:a@example.org")?.warnings).toEqual([]);
    expect(linkCheck("tel:+15550199")).toEqual({ url: "tel:+15550199", host: "", warnings: [] });
    for (const u of ["javascript:alert(1)", "intent://x#Intent;end", "file:///x", "content://x/y", "geo:1,2", "pas une adresse"]) {
      expect(linkCheck(u)).toBeNull();
    }
  });

  it("warns on http, userinfo and length", () => {
    expect(linkCheck("http://example.org")?.warnings).toEqual(["http"]);
    expect(linkCheck("https://banque.example@autre.example/x")).toMatchObject({ host: "autre.example", warnings: ["userinfo"] });
    expect(linkCheck("https://example.org/" + "a".repeat(200))?.warnings).toEqual(["long"]);
    expect(linkCheck("https://example.org/" + "a".repeat(180))?.warnings).toEqual([]);
    // 60 characters read, 240 once the path is percent-encoded as it is shown and opened.
    const accented = linkCheck("https://example.org/" + "é".repeat(40));
    expect(accented?.url.length).toBeGreaterThan(200);
    expect(accented?.warnings).toEqual(["long"]);
    expect(linkCheck("http://a:b@example.org/" + "a".repeat(200))?.warnings).toEqual(["http", "userinfo", "long"]);
  });

  it("shows the domain in punycode", () => {
    expect(linkCheck("https://exämple.org")?.host).toBe("xn--exmple-cua.org");
  });

  it("gives the address as the parser reads it, the one opened and shown", () => {
    // Tabs and line breaks are dropped by the URL parser: the address shown
    // is the one opened, never the raw text.
    expect(linkCheck("ht\ttps://example.org/a")?.url).toBe("https://example.org/a");
    expect(linkCheck("https://exämple.org/a")?.url).toBe("https://xn--exmple-cua.org/a");
  });
});
