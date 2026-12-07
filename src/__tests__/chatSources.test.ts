import { describe, it, expect } from "vitest";
import { CHAT_MAJOR, parseOdooMajor, serverChoiceMode, sourceLabels } from "../services/chat/chatSources";

const app = (url: string, database = "db", username = "ana") => ({ url, database, username });

describe("parseOdooMajor", () => {
  it("reads the major of the usual version strings", () => {
    expect(parseOdooMajor("18.0")).toBe(18);
    expect(parseOdooMajor("18.0+e")).toBe(18);
    expect(parseOdooMajor("saas~17.4")).toBe(17);
    expect(parseOdooMajor("")).toBeNull();
    expect(parseOdooMajor("abc")).toBeNull();
    expect(CHAT_MAJOR).toBe(18);
  });
});

describe("serverChoiceMode", () => {
  it("maps the number of sources to the choice widget", () => {
    expect(serverChoiceMode(0)).toBe("unavailable");
    expect(serverChoiceMode(1)).toBe("none");
    expect(serverChoiceMode(2)).toBe("chips");
    expect(serverChoiceMode(4)).toBe("chips");
    expect(serverChoiceMode(5)).toBe("dropdown");
    expect(serverChoiceMode(9)).toBe("dropdown");
  });
});

describe("sourceLabels", () => {
  it("uses the first DNS label when it is unique", () => {
    expect(sourceLabels([app("https://bureau.example.org")])).toEqual(["bureau"]);
    expect(sourceLabels([app("https://bureau.example.org"), app("https://atelier.example.org")])).toEqual([
      "bureau",
      "atelier",
    ]);
  });

  it("widens to the full host only for the colliding group", () => {
    expect(
      sourceLabels([
        app("https://bureau.example.org"),
        app("https://bureau.example.net"),
        app("https://atelier.example.org"),
      ]),
    ).toEqual(["bureau.example.org", "bureau.example.net", "atelier"]);
  });

  it("widens to host/db when the host is the same", () => {
    expect(sourceLabels([app("https://bureau.example.org", "a"), app("https://bureau.example.org", "b")])).toEqual([
      "bureau.example.org/a",
      "bureau.example.org/b",
    ]);
  });

  it("adds the user when host and database are the same", () => {
    expect(
      sourceLabels([app("https://bureau.example.org", "a", "ana"), app("https://bureau.example.org", "a", "bob")]),
    ).toEqual(["bureau · ana", "bureau · bob"]);
  });

  it("keeps host and port for an IPv4 literal host", () => {
    expect(sourceLabels([app("https://192.0.2.10:18443")])).toEqual(["192.0.2.10:18443"]);
    expect(sourceLabels([app("https://192.0.2.10/")])).toEqual(["192.0.2.10"]);
    expect(sourceLabels([app("https://192.0.2.10:443")])).toEqual(["192.0.2.10"]);
  });

  it("keeps host and port for an IPv6 literal host", () => {
    expect(sourceLabels([app("https://[2001:db8::1]:8443")])).toEqual(["[2001:db8::1]:8443"]);
    expect(sourceLabels([app("http://[2001:db8::ffff:192.0.2.10]")])).toEqual(["[2001:db8::ffff:c000:20a]"]);
  });

  it("keeps host and port for localhost", () => {
    expect(sourceLabels([app("http://localhost:8069")])).toEqual(["localhost:8069"]);
    expect(sourceLabels([app("http://localhost")])).toEqual(["localhost"]);
  });

  it("keeps the first DNS label of a host with a port", () => {
    expect(sourceLabels([app("https://bureau.example.org:8443")])).toEqual(["bureau"]);
  });

  it("tells apart two servers on one IPv4 address by their port", () => {
    expect(sourceLabels([app("https://192.0.2.10:18443"), app("https://192.0.2.10:28443")])).toEqual([
      "192.0.2.10:18443",
      "192.0.2.10:28443",
    ]);
  });

  it("widens an IPv4 host shared by two accounts like a DNS host", () => {
    expect(sourceLabels([app("https://192.0.2.10:18443", "a"), app("https://192.0.2.10:18443", "b")])).toEqual([
      "192.0.2.10:18443/a",
      "192.0.2.10:18443/b",
    ]);
    expect(
      sourceLabels([app("https://192.0.2.10:18443", "a", "ana"), app("https://192.0.2.10:18443", "a", "bob")]),
    ).toEqual(["192.0.2.10:18443 · ana", "192.0.2.10:18443 · bob"]);
  });

  it("keeps a distinct label for every source of a mixed set", () => {
    const labels = sourceLabels([
      app("https://bureau.example.org", "a", "ana"),
      app("https://bureau.example.org", "a", "bob"),
      app("https://bureau.example.org", "b", "ana"),
      app("https://atelier.example.org"),
    ]);
    expect(new Set(labels).size).toBe(4);
    expect(labels[3]).toBe("atelier");
  });
});
