import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { NfcFillBannerComponent } from "../components/options/nfc/nfc_fill_banner_component";
import { NfcGaugeComponent } from "../components/options/nfc/nfc_gauge_component";
import { NfcPartsPreviewComponent } from "../components/options/nfc/nfc_parts_preview_component";
import type { Gauge } from "../services/nfc/gauge";
import type { WriterPart } from "../services/card/writer";

function stubEnglish() {
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => (k === "app_lang" ? "en" : null),
    setItem: () => {},
    removeItem: () => {},
  });
}

function instance<T>(Klass: unknown, props: Record<string, unknown>): T {
  const c = new (Klass as any)();
  c.env = {};
  c.props = props;
  c.setup?.();
  return c as T;
}

/** A gauge as gaugeOf() builds it, for a message of `size` bytes. */
function gaugeFor(size: number, cardMaxSize = 0): Gauge {
  const known = cardMaxSize > 0;
  const maxSize = known ? cardMaxSize : 504;
  return {
    size,
    maxSize,
    known,
    fits: !known || size <= maxSize,
    chips: [
      { chip: "NTAG213", capacity: 144, fits: size <= 144 },
      { chip: "NTAG215", capacity: 504, fits: size <= 504 },
      { chip: "NTAG216", capacity: 888, fits: size <= 888 },
    ],
  };
}

const PARTS: WriterPart[] = [
  { key: "name", label: "Name", detail: "Alix Exemple", on: true, fixed: true },
  { key: "cell", label: "Phone", detail: "+1 555 0100", on: true },
  { key: "email", label: "Email", value: "alix@example.org", on: true, editable: true },
];

describe("NFC › step-2 parts", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    stubEnglish();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports a toggle and an inline edit", () => {
    const onToggle = vi.fn();
    const onValue = vi.fn();
    const c = instance<any>(NfcPartsPreviewComponent, {
      parts: PARTS,
      sizes: { cell: 14, email: null },
      onToggle,
      onValue,
    });

    c.toggle("cell", false);
    expect(onToggle).toHaveBeenCalledWith("cell", false);

    c.edit("email", "a@example.org");
    expect(onValue).toHaveBeenCalledWith("email", "a@example.org");

    expect(c.sizeText("cell")).toBe("14 B");
    expect(c.sizeText("email")).toBe("");
    expect(c.sizeText("name")).toBe("");
  });

  it("says which chips the content fits", () => {
    const fitLine = (gauge: Gauge) => instance<any>(NfcGaugeComponent, { gauge }).fitLine;

    expect(fitLine(gaugeFor(200))).toBe("Fits an NTAG215. Too large for an NTAG213 (144 bytes).");
    expect(fitLine(gaugeFor(100))).toBe("Fits an NTAG213, NTAG215 or NTAG216.");
    expect(fitLine(gaugeFor(900))).toBe("Too large even for an NTAG216 (888 bytes): remove parts.");
    expect(fitLine(gaugeFor(200, 137))).toBe(
      "Too large for this card: uncheck fields or remove a content.",
    );
  });

  it("names the largest part when the smallest chip is too small", () => {
    const large = instance<any>(NfcGaugeComponent, { gauge: gaugeFor(200), largest: "Text" });
    expect(large.largestLine).toBe("Text takes the most space.");

    const small = instance<any>(NfcGaugeComponent, { gauge: gaugeFor(100), largest: "Text" });
    expect(small.largestLine).toBe("");

    const unnamed = instance<any>(NfcGaugeComponent, { gauge: gaugeFor(200) });
    expect(unnamed.largestLine).toBe("");
  });

  it("banner changes on request", () => {
    const onChange = vi.fn();
    const c = instance<any>(NfcFillBannerComponent, {
      source: "Odoo",
      name: "Alix Exemple",
      detail: "5 fields",
      onChange,
    });

    c.change();
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
