import { describe, expect, it } from "vitest";
import { buildVCard, parseVCard, partnerLabel, vCardFromPartner, vCardFromPhonePick } from "../services/nfc/vcard";
import { compose } from "../services/nfc/composer";

const F = { fn: "Élise Zébu", org: "Atelier; Nord", title: "Gérante", tel: "+1 555 0100",
  cell: "+1 555 0199", email: "elise@example.org", url: "https://example.org",
  street: "1 rue X", city: "Ville", region: "QC", zip: "A1A 1A1", country: "Canada" };

describe("vcard", () => {
  it("builds vCard 3.0 with CRLF, N derived and escaping", () => {
    const v = buildVCard(F);
    expect(v.startsWith("BEGIN:VCARD\r\nVERSION:3.0\r\n")).toBe(true);
    expect(v).toContain("N:Zébu;Élise;;;\r\n");
    expect(v).toContain("ORG:Atelier\\; Nord\r\n");
    expect(v).toContain("ADR:;;1 rue X;Ville;QC;A1A 1A1;Canada\r\n");
    expect(v.endsWith("END:VCARD\r\n")).toBe(true);
  });
  it("round-trips every field", () => {
    expect(parseVCard(buildVCard(F))).toEqual(F);
  });
  it("writes only included fields, FN always", () => {
    const v = buildVCard(F, new Set(["email"]));
    expect(v).toContain("FN:Élise Zébu");
    expect(v).toContain("EMAIL");
    expect(v).not.toContain("TEL");
    expect(v).not.toContain("ADR");
  });
  it("parses an Android 2.1 export with quoted-printable accents and soft breaks", () => {
    const v = "BEGIN:VCARD\r\nVERSION:2.1\r\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Z=C3=A9bu;=C3=89lise;;;\r\n"
      + "FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=C3=89lise Z=\r\n=C3=A9bu\r\nTEL;CELL:+1 555 0199\r\nEND:VCARD\r\n";
    expect(parseVCard(v)).toEqual({ fn: "Élise Zébu", cell: "+1 555 0199" });
  });
  it("parses folded 3.0 lines and builds FN from N when missing", () => {
    expect(parseVCard("BEGIN:VCARD\r\nVERSION:3.0\r\nN:Zébu;Élise;;;\r\nEMAIL:e@ex\r\n ample.org\r\nEND:VCARD").email).toBe("e@example.org");
    expect(parseVCard("BEGIN:VCARD\r\nVERSION:3.0\r\nN:Zébu;Élise;;;\r\nEND:VCARD").fn).toBe("Élise Zébu");
  });
  it("round-trips backslashes in escaped text", () => {
    const g = { fn: "Ana Roy", org: "a\\b", title: "x\\ny;z" };
    expect(parseVCard(buildVCard(g))).toEqual(g);
  });
  it("parses a 4.0 TEL with quoted TYPE list and tel: URI", () => {
    const v = 'BEGIN:VCARD\r\nVERSION:4.0\r\nFN:Ana Roy\r\nTEL;VALUE=uri;TYPE="cell,voice":tel:+15550199\r\nEND:VCARD\r\n';
    expect(parseVCard(v)).toEqual({ fn: "Ana Roy", cell: "+15550199" });
  });
});

describe("vCardFromPartner", () => {
  it("maps an Odoo partner", () => {
    expect(
      vCardFromPartner({
        id: 7,
        name: "Élise Zébu",
        parent_id: [3, "Atelier Nord"],
        phone: false,
        email: "e@example.org",
        street: "1 rue X",
        street2: "app. 2",
        state_id: [1, "QC"],
        country_id: [2, "Canada"],
      })
    ).toEqual({
      fn: "Élise Zébu",
      org: "Atelier Nord",
      email: "e@example.org",
      street: "1 rue X, app. 2",
      region: "QC",
      country: "Canada",
    });
  });

  it("maps a partner without a name to an empty fn, refused by compose", () => {
    const fields = vCardFromPartner({ id: 1, name: false, email: "x@example.org" });

    expect(fields).toEqual({ fn: "", email: "x@example.org" });
    expect(compose([{ kind: "vcard", fields, include: ["email"] }], false)).toEqual({
      ok: false,
      error: "missing_fn",
      index: 0,
    });
  });
});

describe("partnerLabel", () => {
  it("names a result by its name, its company, its email, else its id", () => {
    expect(partnerLabel({ id: 1, name: "Élise Zébu", parent_id: [3, "Atelier Nord"] })).toBe("Élise Zébu");
    expect(partnerLabel({ id: 2, name: false, parent_id: [3, "Atelier Nord"], email: "l@example.org" })).toBe(
      "Atelier Nord",
    );
    expect(partnerLabel({ id: 4, name: false, email: "l@example.org" })).toBe("l@example.org");
    expect(partnerLabel({ id: 5, name: false })).toBe("#5");
  });
});

describe("vCardFromPhonePick", () => {
  it("takes the name, and the number as cellular or work phone", () => {
    expect(vCardFromPhonePick({ name: "Élise Zébu", number: "555-0100", mobile: true })).toEqual({
      fn: "Élise Zébu",
      cell: "555-0100",
    });
    expect(vCardFromPhonePick({ name: "Élise Zébu", number: "555-0101", mobile: false })).toEqual({
      fn: "Élise Zébu",
      tel: "555-0101",
    });
  });

  it("leaves absent values out and an absent name empty", () => {
    expect(vCardFromPhonePick({ number: "", mobile: false })).toEqual({ fn: "" });
    expect(vCardFromPhonePick({ name: "  Élise Zébu ", number: " 555-0100 " })).toEqual({
      fn: "Élise Zébu",
      tel: "555-0100",
    });
  });
});
