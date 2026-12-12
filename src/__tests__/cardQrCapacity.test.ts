import { describe, expect, it } from "vitest";
import { QR_MAX_BYTES, QR_TIERS, qrGaugeOf, utf8Length } from "../services/card/qrCapacity";

describe("qrGaugeOf", () => {
  it("tiers at 213/412/666/997", () => {
    expect(QR_MAX_BYTES).toBe(997);
    expect(QR_TIERS.map((t) => t.capacity)).toEqual([213, 412, 666, 997]);
    expect(qrGaugeOf("a".repeat(213)).chips[0]).toEqual({ chip: "v10", capacity: 213, fits: true });
    expect(qrGaugeOf("a".repeat(214)).chips[0].fits).toBe(false);
    expect(qrGaugeOf("a".repeat(997))).toMatchObject({ size: 997, maxSize: 997, known: true, fits: true });
    expect(qrGaugeOf("a".repeat(998)).fits).toBe(false);
  });

  it("counts multi-byte characters", () => {
    expect(qrGaugeOf("é".repeat(499)).size).toBe(998);
    expect(qrGaugeOf("é".repeat(499)).fits).toBe(false);
    expect(utf8Length("🔑")).toBe(4);
    expect(utf8Length("")).toBe(0);
  });
});
