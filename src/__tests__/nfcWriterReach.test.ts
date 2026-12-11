import { describe, expect, it } from "vitest";

import { translations as en } from "../i18n/en";
import { translations as fr } from "../i18n/fr";
import { contentReaches } from "../services/nfc/reach";
import { contactWriter } from "../services/card/writers/contact";
import { copyWriter } from "../services/card/writers/copy";
import { geoWriter } from "../services/card/writers/geo";
import type { GeoDraft } from "../services/card/writers/geo";
import { jsonWriter } from "../services/card/writers/json";
import { linkWriter } from "../services/card/writers/link";
import { noteWriter } from "../services/card/writers/note";
import type { NoteDraft } from "../services/card/writers/note";
import { textWriter } from "../services/card/writers/text";

describe("NFC › reach of each writer on another phone", () => {
  it("a contact, a web link and a map link reach any Android phone", () => {
    expect(contactWriter.reach({} as never)).toBe("anywhere");
    expect(linkWriter.reach({ url: "https://example.org" })).toBe("anywhere");
    expect(geoWriter.reach({ format: "osm" } as GeoDraft)).toBe("anywhere");
    expect(geoWriter.reach({ format: "google" } as GeoDraft)).toBe("anywhere");
  });

  it("a text and a geo: point need an NFC app", () => {
    expect(textWriter.reach({} as never)).toBe("nfc_app");
    expect(geoWriter.reach({ format: "geo" } as GeoDraft)).toBe("nfc_app");
  });

  it("ERPLibre JSON needs ERPLibre", () => {
    expect(jsonWriter.reach({} as never)).toBe("erplibre");
  });

  it("a note reaches as far as its format", () => {
    expect(noteWriter.reach({ format: "erplibre" } as NoteDraft)).toBe("erplibre");
    expect(noteWriter.reach({ format: "text" } as NoteDraft)).toBe("nfc_app");
    expect(noteWriter.reach({ format: "odoo_link" } as NoteDraft)).toBe("anywhere");
  });

  it("a copy has no reach of its own", () => {
    expect(copyWriter.reach({ records: null, uid: null })).toBeNull();
  });

  it("a plain text hint does not promise more than its reach line", () => {
    for (const key of ["nfc.writer.text.hint", "nfc.note.format.text_hint"]) {
      expect(en[key]).toMatch(/NFC app/);
      expect(fr[key]).toMatch(/app NFC/);
      expect(en[key]).not.toMatch(/any phone/);
      expect(fr[key]).not.toMatch(/tout téléphone|n'importe quel/);
    }
  });
});

describe("NFC › reach of each content at its place on the card", () => {
  it("the first content keeps its own reach", () => {
    expect(contentReaches(["anywhere"], false)).toEqual(["anywhere"]);
    expect(contentReaches(["erplibre"], false)).toEqual(["erplibre"]);
    expect(contentReaches([null], false)).toEqual([null]);
  });

  it("a later content reaches at most an NFC app", () => {
    expect(contentReaches(["nfc_app", "anywhere", "anywhere"], false)).toEqual(["nfc_app", "nfc_app", "nfc_app"]);
    expect(contentReaches(["anywhere", "erplibre", "nfc_app"], false)).toEqual(["anywhere", "erplibre", "nfc_app"]);
  });

  it("behind the open-app marker, every content reaches at most an NFC app", () => {
    expect(contentReaches(["anywhere", "nfc_app", "erplibre"], true)).toEqual(["nfc_app", "nfc_app", "erplibre"]);
    expect(contentReaches(["anywhere"], true)).toEqual(["nfc_app"]);
    expect(contentReaches([null], true)).toEqual([null]);
    expect(contentReaches([], true)).toEqual([]);
  });

  it("has every line in both languages", () => {
    for (const reach of ["anywhere", "nfc_app", "erplibre", "first_decides"]) {
      expect(en[`nfc.write.reach.${reach}`]).toBeTruthy();
      expect(fr[`nfc.write.reach.${reach}`]).toBeTruthy();
    }
  });
});
