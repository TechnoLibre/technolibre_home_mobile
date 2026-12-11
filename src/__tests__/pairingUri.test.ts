import { describe, it, expect } from "vitest";
import { parsePairingUri, InvalidPairingQrError } from "../services/pairing/pairingUri";

const CODE = "C".repeat(32);
const GOOD =
  `erplibre://pair?v=1&url=https%3A%2F%2Fodoo.example.org&db=demo_db&code=${CODE}&exp=1796385600`;

describe("parsePairingUri", () => {
  it("parses the contract example", () => {
    expect(parsePairingUri(GOOD)).toEqual({
      url: "https://odoo.example.org",
      db: "demo_db",
      code: CODE,
      exp: 1796385600,
    });
  });

  it("accepts parameters in any order", () => {
    const text =
      `erplibre://pair?exp=1796385600&code=${CODE}&db=demo_db&url=https%3A%2F%2Fodoo.example.org&v=1`;
    expect(parsePairingUri(text)).toEqual(parsePairingUri(GOOD));
  });

  const refused: Array<[string, string, string]> = [
    ["no scheme", "https://odoo.example.org", "scheme"],
    ["version 2", GOOD.replace("v=1", "v=2"), "version"],
    ["missing code", GOOD.replace(`&code=${CODE}`, ""), "code"],
    ["short code", GOOD.replace(CODE, "C".repeat(31)), "code"],
    ["code with !", GOOD.replace(CODE, "C".repeat(31) + "!"), "code"],
    ["ftp url", GOOD.replace("https%3A%2F%2Fodoo.example.org", "ftp%3A%2F%2Fodoo.example.org"), "url"],
    [
      "userinfo url",
      GOOD.replace("https%3A%2F%2Fodoo.example.org", "https%3A%2F%2Fuser%3Apw%40odoo.example.org"),
      "url",
    ],
    ["empty db", GOOD.replace("db=demo_db", "db="), "db"],
    ["bad exp", GOOD.replace("exp=1796385600", "exp=abc"), "exp"],
  ];

  it.each(refused)("refuses %s", (_name, text, reason) => {
    let caught: unknown;
    try {
      parsePairingUri(text);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(InvalidPairingQrError);
    expect((caught as InvalidPairingQrError).reason).toBe(reason);
  });
});
