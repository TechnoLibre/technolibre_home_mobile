import { describe, expect, it } from "vitest";
import {
  MAX_JSON_DEPTH,
  wrapEnvelope,
  parseEnvelope,
  rowsFromData,
  dataFromRows,
  findSecretKeys,
  findSecretValueWords,
  findSecretWords,
} from "../services/nfc/erplibreJson";

/** Envelope text whose data nests `n` arrays: n + 1 levels in all. */
const nestedEnvelope = (n: number) => `{"type":"x","version":1,"data":${"[".repeat(n)}${"]".repeat(n)}}`;

/** `leaf` wrapped in `n` arrays, built without recursion. */
function nestedValue(n: number, leaf: unknown): unknown {
  let v = leaf;
  for (let i = 0; i < n; i++) v = [v];
  return v;
}

describe("erplibreJson", () => {
  it("round-trips an envelope", () => {
    const env = wrapEnvelope("demo.item", { a: 1 });
    expect(env).toEqual({ type: "demo.item", version: 1, data: { a: 1 } });
    expect(parseEnvelope(JSON.stringify(env))).toEqual({ ok: true, envelope: env });
  });
  it("rejects invalid JSON and non-envelopes", () => {
    expect(parseEnvelope("{")).toEqual({ ok: false, error: "invalid_json" });
    expect(parseEnvelope('{"a":1}')).toEqual({ ok: false, error: "not_envelope" });
    expect(parseEnvelope('{"type":"x","version":"1","data":1}')).toEqual({ ok: false, error: "not_envelope" });
  });
  it("converts flat data to typed rows and back", () => {
    const data = { name: "Zed", qty: 3, ok: true, none: null, code: "007" };
    const rows = rowsFromData(data)!;
    expect(rows.find(r => r.key === "code")).toEqual({ key: "code", value: "007", kind: "string" });
    expect(dataFromRows(rows)).toEqual({ ok: true, data });
  });
  it("refuses nested data in form mode", () => {
    expect(rowsFromData({ a: { b: 1 } })).toBeNull();
    expect(rowsFromData([1, 2])).toBeNull();
  });
  it("refuses empty, duplicate keys and bad scalars", () => {
    expect(dataFromRows([{ key: "", value: "x", kind: "string" }])).toMatchObject({ ok: false, error: "empty_key" });
    expect(dataFromRows([{ key: "a", value: "1", kind: "string" }, { key: "a", value: "2", kind: "string" }]))
      .toMatchObject({ ok: false, error: "duplicate_key", key: "a" });
    expect(dataFromRows([{ key: "n", value: "abc", kind: "number" }])).toMatchObject({ ok: false, error: "bad_number" });
    expect(dataFromRows([{ key: "b", value: "yes", kind: "boolean" }])).toMatchObject({ ok: false, error: "bad_boolean" });
  });
  it("finds secret-looking keys at any depth", () => {
    expect(findSecretKeys({ user: "u", Password: "p", auth: { access_token: "t" }, list: [{ apiKey: 1 }] }))
      .toEqual(["Password", "auth.access_token", "list.0.apiKey"]);
    expect(findSecretKeys({ name: "x" })).toEqual([]);
  });
  it("finds secret words in free text", () => {
    expect(findSecretWords("Wifi: mot de passe Secret, token=1")).toEqual(["mot de passe", "secret", "token"]);
    expect(findSecretWords("Salle 12")).toEqual([]);
    expect(findSecretWords("TOKEN puis token, mdp")).toEqual(["token", "mdp"]);
  });
});

describe("erplibreJson › depth cap", () => {
  it("refuses an envelope of about 4200 levels as invalid JSON, without throwing", () => {
    expect(parseEnvelope(nestedEnvelope(4200))).toEqual({ ok: false, error: "invalid_json" });
  });

  it("accepts exactly MAX_JSON_DEPTH levels and refuses one more", () => {
    expect(MAX_JSON_DEPTH).toBe(32);
    expect(parseEnvelope(nestedEnvelope(MAX_JSON_DEPTH - 1))).toMatchObject({ ok: true });
    expect(parseEnvelope(nestedEnvelope(MAX_JSON_DEPTH))).toEqual({ ok: false, error: "invalid_json" });
  });

  it("does not count brackets inside strings, escaped quotes included", () => {
    const text = JSON.stringify({ type: "x", version: 1, data: `\\"${"[{".repeat(100)}` });
    expect(parseEnvelope(text)).toMatchObject({ ok: true });
  });

  it("searches secrets down to the cap only, without throwing", () => {
    const deep = nestedValue(4200, { token: "x mot de passe" });
    expect(findSecretKeys({ api_key: 1, deep })).toEqual(["api_key"]);
    expect(findSecretValueWords({ note: "secret", deep })).toEqual(["secret"]);
    const capped = nestedValue(MAX_JSON_DEPTH - 1, { token: "mdp" });
    expect(findSecretKeys(capped)).toEqual([`${"0.".repeat(MAX_JSON_DEPTH - 1)}token`]);
    expect(findSecretValueWords(capped)).toEqual(["mdp"]);
  });
});
