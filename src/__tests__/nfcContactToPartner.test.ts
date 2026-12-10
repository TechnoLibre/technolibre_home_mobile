import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../utils/openRecordInApp", () => ({ openRecordInApp: vi.fn(async () => {}) }));

import { NfcRecordsViewComponent, partnerErrorKey, partnerLines } from "../components/options/nfc/nfc_records_view_component";
import {
  fitPartnerValues,
  partnerQueries,
  partnerValues,
  PHONE_MIN_DIGITS,
  phoneDigits,
  samePhone,
} from "../services/nfc/contactToPartner";
import { translations as EN } from "../i18n/en";
import { translations as FR } from "../i18n/fr";
import { MIME_VCARD, mimeRecord, textRecord, toWire } from "../services/nfc/ndef";
import { networkService } from "../services/networkService";
import { RequestNotSentError } from "../services/odoo/odooRpcClient";
import { OdooRpcError } from "../services/syncService";
import { openRecordInApp } from "../utils/openRecordInApp";

const FULL = {
  fn: "Ana Exemple",
  org: "Exemple inc.",
  title: "Directrice",
  tel: "+1 555 0100",
  cell: "+1 555 0199",
  email: "ana@example.org",
  url: "https://example.org",
  street: "1 rue Principale\n2e étage\nporte B",
  city: "Villeneuve",
  region: "Québec",
  zip: "H0H 0H0",
  country: "Canada",
};

const VCARD =
  "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ana Exemple\r\nORG:Exemple inc.\r\nTEL;TYPE=CELL:+1 555 0199\r\n"
  + "EMAIL:ana@example.org\r\nEND:VCARD\r\n";

const APP_A = { url: "https://a.example.org", username: "ana", password: "pw-a", database: "db_a" };
const APP_B = { url: "https://b.example.org", username: "bob", password: "pw-b", database: "db_b" };
const CREDS_A = { odooUrl: APP_A.url, username: "ana", password: "pw-a", database: "db_a" };

function vcard(text: string) {
  return toWire(mimeRecord(MIME_VCARD, text));
}

function stubStorage() {
  const store: Record<string, string> = { app_lang: "en" };
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => {
      store[k] = v;
    },
    removeItem: (k: string) => {
      delete store[k];
    },
  });
}

describe("contactToPartner › partnerValues", () => {
  it("maps every field of a contact to res.partner", () => {
    expect(partnerValues(FULL)).toEqual({
      name: "Ana Exemple",
      email: "ana@example.org",
      phone: "+1 555 0100",
      mobile: "+1 555 0199",
      function: "Directrice",
      company_name: "Exemple inc.",
      street: "1 rue Principale",
      street2: "2e étage, porte B",
      city: "Villeneuve",
      zip: "H0H 0H0",
      website: "https://example.org",
    });
  });

  it("leaves out absent and blank fields, the region and the country", () => {
    expect(partnerValues({ fn: "Ana Exemple", email: "  ", region: "Québec", country: "Canada" })).toEqual({
      name: "Ana Exemple",
    });
    expect(partnerValues({ fn: "Ana", street: "1 rue Principale" })).toEqual({ name: "Ana", street: "1 rue Principale" });
  });

  it("names a contact by its name, else its organisation, email, mobile or phone", () => {
    expect(partnerValues({ org: "Exemple inc.", tel: "555" })).toEqual({ name: "Exemple inc.", phone: "555" });
    expect(partnerValues({ email: "a@example.org" })?.name).toBe("a@example.org");
    expect(partnerValues({ cell: "555 0199", tel: "555 0100" })?.name).toBe("555 0199");
    expect(partnerValues({ tel: "555 0100" })?.name).toBe("555 0100");
    expect(partnerValues({ url: "https://example.org", city: "Villeneuve" })).toBeNull();
    expect(partnerValues({})).toBeNull();
  });

  it("folds line breaks of single-line fields and trims every value", () => {
    expect(partnerValues({ fn: "  Ana\nExemple ", title: "Chef\r\nd'équipe" })).toEqual({
      name: "Ana Exemple",
      function: "Chef d'équipe",
    });
  });
});

describe("partnerLines", () => {
  it("lists every value of a contact in order, each with a label in both languages", () => {
    const values = partnerValues(FULL)!;
    const lines = partnerLines(values);
    expect(lines.map((l) => l.key)).toEqual(Object.keys(values));
    expect(lines).toHaveLength(11);
    for (const { key } of lines) {
      expect(EN["nfc.odoo.field." + key]).toBeTruthy();
      expect(FR["nfc.odoo.field." + key]).toBeTruthy();
    }
  });
});

describe("contactToPartner › fitPartnerValues and partnerQueries", () => {
  const values = partnerValues(FULL)!;

  it("keeps only the fields the server defines, and always the name", () => {
    expect(fitPartnerValues(values, ["email", "city"])).toEqual({
      name: "Ana Exemple",
      email: "ana@example.org",
      city: "Villeneuve",
    });
  });

  it("writes the mobile as the phone on a server without mobile and no phone", () => {
    const cellOnly = partnerValues({ fn: "Ana", cell: "555 0199" })!;
    expect(fitPartnerValues(cellOnly, ["name", "phone"])).toEqual({ name: "Ana", phone: "555 0199" });
    expect(fitPartnerValues(values, ["name", "phone"])).toEqual({ name: "Ana Exemple", phone: "+1 555 0100" });
    expect(fitPartnerValues(cellOnly, ["name", "phone", "mobile"])).toEqual({ name: "Ana", mobile: "555 0199" });
  });

  it("searches by email, then phone, then mobile, each number once", () => {
    expect(partnerQueries(values)).toEqual([
      { by: "email", value: "ana@example.org" },
      { by: "phone", value: "+1 555 0100" },
      { by: "phone", value: "+1 555 0199" },
    ]);
    expect(partnerQueries({ name: "Ana", phone: "555 0199", mobile: "555-0199" })).toEqual([
      { by: "phone", value: "555 0199" },
    ]);
    expect(partnerQueries({ name: "Ana" })).toEqual([]);
  });

  it("does not search a number of fewer than seven digits", () => {
    expect(PHONE_MIN_DIGITS).toBe(7);
    expect(partnerQueries({ name: "Ana", phone: "%", mobile: "555 019" })).toEqual([]);
    expect(partnerQueries({ name: "Ana", phone: "_1", mobile: "555 0199" })).toEqual([
      { by: "phone", value: "555 0199" },
    ]);
  });

  it("matches a number written with or without its country or area code", () => {
    expect(samePhone("+1 (514) 541-8019", "514.541.8019")).toBe(true);
    expect(samePhone("541 8019", "+1 514 541 8019")).toBe(true);
    expect(samePhone("+1 514 541 8019", "+1 514 541 8018")).toBe(false);
    expect(samePhone("514 541 8019", "5 1 4 9 5 4 1 8 0 1 9")).toBe(false);
    expect(samePhone("8019", "8019")).toBe(false);
    expect(phoneDigits("+1 (514) 541-8019")).toBe("15145418019");
  });
});

describe("partnerErrorKey", () => {
  it("tells offline, access, refused and failed apart", () => {
    expect(partnerErrorKey(new RequestNotSentError("unsent"))).toBe("offline");
    expect(partnerErrorKey(new OdooRpcError("no", "odoo.exceptions.AccessError"))).toBe("access");
    expect(partnerErrorKey(new OdooRpcError("bad", "odoo.exceptions.ValidationError"))).toBe("refused");
    expect(partnerErrorKey(new Error("Authentication failed"))).toBe("failed");
  });
});

describe("NFC › a received contact created in Odoo", () => {
  let sync: { searchPartners: ReturnType<typeof vi.fn>; createPartner: ReturnType<typeof vi.fn> };
  let getApps: ReturnType<typeof vi.fn>;

  function recordsView(records: unknown[] = [vcard(VCARD)]) {
    const c = new (NfcRecordsViewComponent as any)();
    c.env = { syncService: sync, appService: { getApps }, eventBus: { dispatchEvent: vi.fn() } };
    c.props = { records };
    c.setup();
    return c;
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.mocked(openRecordInApp).mockClear();
    stubStorage();
    sync = { searchPartners: vi.fn().mockResolvedValue([]), createPartner: vi.fn().mockResolvedValue(42) };
    getApps = vi.fn().mockResolvedValue([APP_A]);
    vi.spyOn(networkService, "isOnline").mockResolvedValue(true);
  });

  afterEach(() => vi.unstubAllGlobals());

  /** "Create the contact in Odoo" on the first record, then "Send to Odoo". */
  async function createConfirmed(c: any) {
    await c.startPartner(0, c.views[0]);
    await c.confirmPartner(0, c.views[0]);
  }

  it("offers Create in Odoo for a contact only", () => {
    const c = recordsView([vcard(VCARD), toWire(textRecord("abc", "en"))]);
    expect(c.views.map((v: any) => c.canCreatePartner(v))).toEqual([true, false]);
  });

  it("searches by email then mobile, creates the contact and opens it", async () => {
    const c = recordsView();

    await createConfirmed(c);

    expect(sync.searchPartners.mock.calls).toEqual([
      [CREDS_A, "ana@example.org", 1, "email"],
      [CREDS_A, "+1 555 0199", 1, "phone"],
    ]);
    expect(sync.createPartner).toHaveBeenCalledWith(CREDS_A, {
      name: "Ana Exemple",
      email: "ana@example.org",
      mobile: "+1 555 0199",
      company_name: "Exemple inc.",
    });
    expect(c.state.partners[0]).toMatchObject({ step: "created", partner: { id: 42, name: "Ana Exemple" } });
    expect(c.partnerLocked(0)).toBe(true);

    await c.startPartner(0, c.views[0]);
    expect(sync.createPartner).toHaveBeenCalledTimes(1);

    await c.openPartner(0);
    expect(openRecordInApp).toHaveBeenCalledWith({
      label: "Ana Exemple",
      appUrl: APP_A.url,
      username: "ana",
      password: "pw-a",
      model: "res.partner",
      resId: 42,
    });
  });

  it("opens the contact once for taps made while it opens", async () => {
    const c = recordsView();
    await createConfirmed(c);
    let release!: () => void;
    vi.mocked(openRecordInApp).mockImplementationOnce(() => new Promise<void>((r) => (release = r)));

    const first = c.openPartner(0);
    await c.openPartner(0);
    release();
    await first;

    expect(openRecordInApp).toHaveBeenCalledTimes(1);
  });

  it("shows an existing contact, creates it only on Create anyway", async () => {
    sync.searchPartners.mockResolvedValueOnce([{ id: 7, name: "Ana E." }]);
    const c = recordsView();

    await createConfirmed(c);

    expect(sync.searchPartners).toHaveBeenCalledTimes(1);
    expect(sync.createPartner).not.toHaveBeenCalled();
    expect(c.state.partners[0]).toMatchObject({ step: "existing", partner: { id: 7, name: "Ana E." } });
    expect(c.t("nfc.odoo.existing", { name: c.state.partners[0].partner.name })).toBe("Existing contact: Ana E.");

    await c.openPartner(0);
    expect(vi.mocked(openRecordInApp).mock.calls[0][0]).toMatchObject({ model: "res.partner", resId: 7 });

    await c.createAnyway(0, c.views[0]);
    expect(sync.createPartner).toHaveBeenCalledTimes(1);
    expect(c.state.partners[0]).toMatchObject({ step: "created", partner: { id: 42 } });
  });

  it("lists several Odoo applications and searches the one picked", async () => {
    getApps.mockResolvedValue([APP_A, APP_B]);
    const c = recordsView();

    await c.startPartner(0, c.views[0]);

    expect(c.state.partners[0].step).toBe("apps");
    expect(c.state.partners[0].apps.map((a: any) => c.appLabel(a))).toEqual([
      "https://a.example.org · db_a · ana",
      "https://b.example.org · db_b · bob",
    ]);
    expect(sync.searchPartners).not.toHaveBeenCalled();

    c.chooseApp(0, 1);
    expect(c.state.partners[0]).toMatchObject({ step: "confirm", app: APP_B });
    expect(sync.searchPartners).not.toHaveBeenCalled();

    await c.confirmPartner(0, c.views[0]);
    expect(sync.searchPartners.mock.calls[0][0]).toEqual({
      odooUrl: APP_B.url, username: "bob", password: "pw-b", database: "db_b",
    });
    expect(c.state.partners[0].step).toBe("created");
  });

  it("lists the values to send and sends nothing before Send to Odoo", async () => {
    const c = recordsView();

    await c.startPartner(0, c.views[0]);

    expect(c.state.partners[0]).toMatchObject({ step: "confirm", app: APP_A });
    expect(c.confirmLines(c.views[0])).toEqual([
      { key: "name", value: "Ana Exemple" },
      { key: "email", value: "ana@example.org" },
      { key: "mobile", value: "+1 555 0199" },
      { key: "company_name", value: "Exemple inc." },
    ]);
    expect(sync.searchPartners).not.toHaveBeenCalled();
    expect(sync.createPartner).not.toHaveBeenCalled();
    expect(c.partnerLocked(0)).toBe(false);
  });

  it("sends nothing when the confirmation is cancelled", async () => {
    const c = recordsView();
    await c.startPartner(0, c.views[0]);

    c.cancelPartner(0);
    await c.confirmPartner(0, c.views[0]);

    expect(c.state.partners[0]).toBeUndefined();
    expect(sync.searchPartners).not.toHaveBeenCalled();
    expect(sync.createPartner).not.toHaveBeenCalled();
  });

  it("cancels the list of applications", async () => {
    getApps.mockResolvedValue([APP_A, APP_B]);
    const c = recordsView();
    await c.startPartner(0, c.views[0]);

    c.cancelPartner(0);

    expect(c.state.partners[0]).toBeUndefined();
  });

  it("says so when no Odoo application is set up", async () => {
    getApps.mockResolvedValue([]);
    const c = recordsView();

    await c.startPartner(0, c.views[0]);

    expect(c.state.notes[0]).toBe("No Odoo application is set up.");
    expect(sync.searchPartners).not.toHaveBeenCalled();
  });

  it("sends nothing offline", async () => {
    vi.spyOn(networkService, "isOnline").mockResolvedValue(false);
    const c = recordsView();

    await createConfirmed(c);

    expect(sync.searchPartners).not.toHaveBeenCalled();
    expect(sync.createPartner).not.toHaveBeenCalled();
    expect(c.state.notes[0]).toBe("Odoo can't be reached: check the network.");
    expect(c.state.partners[0]).toBeUndefined();
  });

  it.each([
    [new RequestNotSentError("unsent"), "Odoo can't be reached: check the network."],
    [new OdooRpcError("no", "odoo.exceptions.AccessError"), "Odoo refuses you access to its contacts."],
    [new OdooRpcError("bad", "odoo.exceptions.ValidationError"), "Odoo refused the request."],
    [new Error("Authentication failed"), "Odoo couldn't handle the contact: try again."],
  ])("shows a short message for %s, tries nothing again", async (error, message) => {
    sync.createPartner.mockRejectedValueOnce(error);
    const c = recordsView();

    await createConfirmed(c);

    expect(sync.createPartner).toHaveBeenCalledTimes(1);
    expect(c.state.notes[0]).toBe(message);
    expect(c.state.ok[0]).toBeUndefined();
    expect(c.state.partners[0]).toBeUndefined();
    expect(c.partnerLocked(0)).toBe(false);
  });

  it("shows a failed duplicate search, and creates nothing", async () => {
    sync.searchPartners.mockRejectedValueOnce(new OdooRpcError("no", "odoo.exceptions.AccessError"));
    const c = recordsView();

    await createConfirmed(c);

    expect(sync.createPartner).not.toHaveBeenCalled();
    expect(c.state.notes[0]).toBe("Odoo refuses you access to its contacts.");
  });

  it("drops an outcome that arrives after the records changed", async () => {
    let finish: (id: number) => void = () => {};
    sync.createPartner.mockReturnValue(new Promise<number>((r) => (finish = r)));
    const c = recordsView();
    await c.startPartner(0, c.views[0]);
    const running = c.confirmPartner(0, c.views[0]);
    await vi.waitFor(() => expect(sync.createPartner).toHaveBeenCalled());

    c.props = { records: [vcard(VCARD)] };
    c.state.partners = {};
    finish(42);
    await running;

    expect(c.state.partners[0]).toBeUndefined();
  });

  it("uses the French labels", async () => {
    localStorage.setItem("app_lang", "fr");
    const c = recordsView();
    expect(c.t("nfc.odoo.create")).toBe("Créer le contact dans Odoo");
    expect(c.t("nfc.odoo.existing", { name: "Ana" })).toBe("Contact existant : Ana");
    expect(c.t("nfc.odoo.created")).toBe("Contact créé");
    expect(c.t("nfc.odoo.create_anyway")).toBe("Créer quand même");
    expect(c.t("nfc.odoo.open")).toBe("Ouvrir dans Odoo");
    expect(c.t("nfc.odoo.confirm", { app: "https://a.example.org" })).toBe(
      "Ces valeurs seront envoyées à https://a.example.org :",
    );
    expect(c.t("nfc.odoo.confirm_send")).toBe("Envoyer à Odoo");
  });
});
