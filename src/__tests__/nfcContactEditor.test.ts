import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { __setPluginMock, __clearPluginMocks } from "../__mocks__/@capacitor/core";
import { ContactWriterEditor } from "../components/options/nfc/writers/contact_editor";
import { getNfcSettings } from "../services/nfc/nfcSettings";
import { contactWriter } from "../services/card/writers/contact";
import type { ContactDraft } from "../services/card/writers/contact";
import type { WriterContext } from "../services/card/writer";

function stubStorage(initial: Record<string, string> = {}) {
  const store: Record<string, string> = { app_lang: "en", ...initial };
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

const APP = {
  url: "https://odoo.example.org",
  username: "demo",
  password: "demo-pass",
  database: "demo_db",
};

function editor(draft: ContactDraft = { fields: { fn: "" }, include: [] }) {
  const ctx: WriterContext = { settings: getNfcSettings(), apps: [APP as any], lastTag: null, locale: "en", medium: "nfc" };
  const c = new (ContactWriterEditor as any)();
  c.env = { syncService: { searchPartners: vi.fn().mockResolvedValue([]) } };
  c.props = { draft, ctx };
  c.setup();
  return c;
}

describe("NFC contact editor", () => {
  let plugin: Record<string, any>;

  beforeEach(() => {
    vi.restoreAllMocks();
    __clearPluginMocks();
    plugin = { pickContact: vi.fn() };
    __setPluginMock("NfcPlugin", plugin);
    stubStorage();
  });

  afterEach(() => vi.unstubAllGlobals());

  it("fills the form from a phone contact's number and confirms it", async () => {
    plugin.pickContact.mockResolvedValue({ cancelled: false, name: "Alix Exemple", number: "555-0100", mobile: true });
    const c = editor();
    expect(c.state.source).toBe("phone");

    await c.pickContact();

    expect(c.props.draft.fields).toEqual({ fn: "Alix Exemple", cell: "555-0100" });
    expect(c.props.draft.include).toEqual(["cell"]);
    expect(c.state.fill).toEqual({ source: "phone", name: "Alix Exemple", count: 2, numberOnly: true });
    expect(c.bannerSource).toBe("the phone");
    expect(c.bannerDetail).toBe("2 field(s)");
  });

  describe("contacts permission", () => {
    const FULL_VCARD = [
      "BEGIN:VCARD",
      "VERSION:2.1",
      "N:Exemple;Alix;;;",
      "FN:Alix Exemple",
      "TEL;CELL:555-0100",
      "TEL;WORK:555-0199",
      "EMAIL;WORK:alix@example.org",
      "ADR;WORK:;;1 rue Exemple;Villeexemple;QC;H0H 0H0;Canada",
      "ORG:Exemple Inc.",
      "TITLE:Coordination",
      "END:VCARD",
    ].join("\r\n");

    beforeEach(() => {
      plugin.checkPermissions = vi.fn();
      plugin.requestPermissions = vi.fn();
      plugin.pickFullContact = vi.fn();
      plugin.openAppSettings = vi.fn().mockResolvedValue(undefined);
    });

    it("granted: picks the whole contact and fills every field of its vCard", async () => {
      plugin.checkPermissions.mockResolvedValue({ contacts: "granted" });
      plugin.pickFullContact.mockResolvedValue({ cancelled: false, vcard: FULL_VCARD, truncated: false });
      const c = editor();

      await c.pickContact();

      expect(plugin.requestPermissions).not.toHaveBeenCalled();
      expect(plugin.pickContact).not.toHaveBeenCalled();
      expect(c.props.draft.fields).toEqual({
        fn: "Alix Exemple",
        org: "Exemple Inc.",
        title: "Coordination",
        tel: "555-0199",
        cell: "555-0100",
        email: "alix@example.org",
        street: "1 rue Exemple",
        city: "Villeexemple",
        region: "QC",
        zip: "H0H 0H0",
        country: "Canada",
      });
      expect(c.state.fill).toEqual({ source: "phone", name: "Alix Exemple", count: 11 });
      expect(c.state.contactsAccess).toBe("granted");
      expect(c.permissionHint).toBe("");
      expect(c.state.fillNote).toBeNull();
    });

    it("asks for the permission first, then picks the whole contact when it is granted", async () => {
      plugin.checkPermissions.mockResolvedValue({ contacts: "prompt" });
      plugin.requestPermissions.mockResolvedValue({ contacts: "granted" });
      plugin.pickFullContact.mockResolvedValue({ cancelled: false, vcard: FULL_VCARD });
      const c = editor();

      await c.pickContact();

      expect(plugin.requestPermissions).toHaveBeenCalledWith({ permissions: ["contacts"] });
      expect(plugin.pickFullContact).toHaveBeenCalledTimes(1);
      expect(c.props.draft.fields.email).toBe("alix@example.org");
    });

    it("refused: keeps the name and one number, and says the permission gives the rest", async () => {
      plugin.checkPermissions.mockResolvedValue({ contacts: "prompt-with-rationale" });
      plugin.requestPermissions.mockResolvedValue({ contacts: "prompt-with-rationale" });
      plugin.pickContact.mockResolvedValue({ cancelled: false, name: "Alix Exemple", number: "555-0100", mobile: true });
      const c = editor();

      await c.pickContact();

      expect(plugin.pickFullContact).not.toHaveBeenCalled();
      expect(c.props.draft.fields).toEqual({ fn: "Alix Exemple", cell: "555-0100" });
      expect(c.state.contactsAccess).toBe("refused");
      expect(c.permissionHint).toBe(
        "Only the name and one number are taken. For the whole contact (email, address…), allow access to contacts on the next pick.",
      );
    });

    it("refused for good: no request, the number picker, and the app-settings way out", async () => {
      plugin.checkPermissions.mockResolvedValue({ contacts: "denied" });
      plugin.pickContact.mockResolvedValue({ cancelled: false, name: "Alix Exemple", number: "555-0100", mobile: false });
      const c = editor();

      await c.pickContact();

      expect(plugin.requestPermissions).not.toHaveBeenCalled();
      expect(c.props.draft.fields).toEqual({ fn: "Alix Exemple", tel: "555-0100" });
      expect(c.state.contactsAccess).toBe("blocked");
      expect(c.permissionHint).toContain("app settings");

      await c.openAppSettings();
      expect(plugin.openAppSettings).toHaveBeenCalledTimes(1);
      expect(c.state.settingsError).toBeNull();
    });

    it("says where the app settings are when they cannot open", async () => {
      plugin.openAppSettings.mockRejectedValue(new Error("no_settings"));
      const c = editor();

      await c.openAppSettings();

      expect(c.state.settingsError).toBe(
        "The settings could not open. Go to Settings › Apps, choose this app, then Permissions › Contacts.",
      );
    });

    it("a permission check that fails falls back to the number picker, without a hint", async () => {
      plugin.checkPermissions.mockRejectedValue(new Error("not implemented"));
      plugin.pickContact.mockResolvedValue({ cancelled: false, name: "Alix Exemple", number: "555-0100", mobile: true });
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const c = editor();

      await c.pickContact();

      expect(c.state.contactsAccess).toBe("unknown");
      expect(c.permissionHint).toBe("");
      expect(c.props.draft.fields).toEqual({ fn: "Alix Exemple", cell: "555-0100" });
    });

    it("a whole-contact read that fails says to type it in, and leaves the draft", async () => {
      plugin.checkPermissions.mockResolvedValue({ contacts: "granted" });
      plugin.pickFullContact.mockRejectedValue(new Error("contact_unreadable: boom"));
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const c = editor({ fields: { fn: "Déjà saisi" }, include: [] });

      await c.pickContact();

      expect(c.state.sourceError).toBe("The contact could not be read. Type it in by hand.");
      expect(c.props.draft.fields).toEqual({ fn: "Déjà saisi" });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("pickFullContact"), expect.any(Error));
    });

    it("a whole contact without any field is a failure, not an empty fill", async () => {
      plugin.checkPermissions.mockResolvedValue({ contacts: "granted" });
      plugin.pickFullContact.mockResolvedValue({ cancelled: false, vcard: "BEGIN:VCARD\r\nEND:VCARD" });
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const c = editor();

      await c.pickContact();

      expect(c.state.fill).toBeNull();
      expect(c.state.sourceError).not.toBeNull();
    });

    it("a whole contact cut at 64 KiB fills what was read and says so", async () => {
      plugin.checkPermissions.mockResolvedValue({ contacts: "granted" });
      plugin.pickFullContact.mockResolvedValue({ cancelled: false, vcard: FULL_VCARD + "\r\nPHOTO;ENCODING=b:AAAA", truncated: true });
      const c = editor();

      await c.pickContact();

      expect(c.props.draft.fields.fn).toBe("Alix Exemple");
      expect(c.state.fillNote).toBe(
        "The contact was over 64 KiB: only its first fields were read. Check them before writing.",
      );
    });

    it("a cancelled whole-contact pick leaves the form as it is", async () => {
      plugin.checkPermissions.mockResolvedValue({ contacts: "granted" });
      plugin.pickFullContact.mockResolvedValue({ cancelled: true });
      const c = editor({ fields: { fn: "Déjà saisi" }, include: [] });

      await c.pickContact();

      expect(c.props.draft.fields).toEqual({ fn: "Déjà saisi" });
      expect(c.state.fill).toBeNull();
    });
  });

  describe("shared contact", () => {
    it("opens on the phone source with the banner of the share, then drops the mark", () => {
      const fields = { fn: "Alix Exemple", email: "alix@example.org", cell: "555-0100" };
      const c = editor({ fields, include: ["cell", "email"], shared: { contacts: 1, truncated: false } });

      expect(c.state.source).toBe("phone");
      expect(c.state.fill).toEqual({ source: "share", name: "Alix Exemple", count: 3 });
      expect(c.bannerSource).toBe("the share");
      expect(c.state.fillNote).toBeNull();
    });

    it("says only the first contact of a share is taken", () => {
      const c = editor({ fields: { fn: "Alix Exemple" }, include: [], shared: { contacts: 3, truncated: false } });

      expect(c.state.fillNote).toBe("The share held 3 contacts: only the first one is taken.");
    });

    it("names a nameless shared contact by its organisation", () => {
      const c = editor({ fields: { fn: "", org: "Exemple Inc." }, include: ["org"], shared: { contacts: 1, truncated: true } });

      expect(c.state.fill.name).toBe("Exemple Inc.");
      expect(c.state.fillNote).toContain("64 KiB");
    });
  });

  it("leaves the form as it is when the picker is cancelled", async () => {
    plugin.pickContact.mockResolvedValue({ cancelled: true });
    const c = editor({ fields: { fn: "Déjà saisi" }, include: [] });

    await c.pickContact();

    expect(c.props.draft.fields).toEqual({ fn: "Déjà saisi" });
    expect(c.state.fill).toBeNull();
  });

  it("says next to the picker what to do when the contact cannot be read, and logs why", async () => {
    plugin.pickContact.mockRejectedValue(new Error("contact_unreadable: Permission Denial"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const c = editor();

    await c.pickContact();

    expect(c.state.sourceError).toBe("The contact could not be read. Type it in by hand.");
    expect(c.state.fill).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("pickContact"), expect.any(Error));
  });

  it("searches an Odoo application and fills the form from a partner", async () => {
    const c = editor();
    expect(c.odooAvailable).toBe(true);
    c.setSource("odoo");
    c.env.syncService.searchPartners.mockResolvedValue([
      { id: 7, name: "Alix Exemple", email: "alix@example.org", mobile: false },
    ]);
    c.setOdooQuery("alix");

    await c.searchOdoo();
    expect(c.env.syncService.searchPartners).toHaveBeenCalledWith(
      { odooUrl: APP.url, username: APP.username, password: APP.password, database: APP.database },
      "alix",
    );
    c.usePartner(c.state.partners[0]);

    expect(c.props.draft.fields).toEqual({ fn: "Alix Exemple", email: "alix@example.org" });
    expect(c.state.partners).toEqual([]);
    expect(c.state.fill).toEqual({ source: "odoo", name: "Alix Exemple", count: 2 });
    expect(c.bannerSource).toBe("Odoo");
  });

  it("labels a nameless Odoo address and fills it with an empty name, not a crash", async () => {
    const c = editor();
    c.setSource("odoo");
    const address = { id: 9, name: false, parent_id: [3, "Exemple Inc."], email: "livraison@example.org" };
    c.env.syncService.searchPartners.mockResolvedValue([address]);
    c.setOdooQuery("livraison");
    await c.searchOdoo();

    expect(c.partnerLabel(c.state.partners[0])).toBe("Exemple Inc.");
    c.usePartner(c.state.partners[0]);

    expect(c.props.draft.fields.fn).toBe("");
    expect(c.state.fill.name).toBe("Exemple Inc.");
    expect(contactWriter.compose(c.props.draft)).toEqual({ ok: false, error: "missing_fn" });
  });

  it("hides the Odoo source when the setting is off", () => {
    stubStorage({ "options.nfc.odooSource": "false" });
    const c = editor();
    expect(c.odooAvailable).toBe(false);
  });

  it("Changer reopens the phone picker", async () => {
    plugin.pickContact.mockResolvedValue({ cancelled: false, name: "Alix Exemple", number: "555-0100", mobile: true });
    const c = editor();
    await c.pickContact();
    expect(c.state.fill).not.toBeNull();

    await c.changeSource();

    expect(plugin.pickContact).toHaveBeenCalledTimes(2);
  });

  it("clears the fill and the error on a source change, not on the same source", async () => {
    plugin.pickContact.mockResolvedValue({ cancelled: false, name: "Alix Exemple", number: "555-0100", mobile: true });
    const c = editor();
    await c.pickContact();

    c.setSource("phone");
    expect(c.state.fill).not.toBeNull();

    c.setSource("manual");
    expect(c.state.fill).toBeNull();
    expect(c.state.sourceError).toBeNull();
    expect(c.props.draft.fields.fn).toBe("Alix Exemple");
  });

  it("a new Odoo search clears the previous fill", async () => {
    const c = editor();
    c.setSource("odoo");
    c.env.syncService.searchPartners.mockResolvedValue([
      { id: 7, name: "Alix Exemple", email: "alix@example.org", mobile: false },
    ]);
    await c.searchOdoo();
    c.usePartner(c.state.partners[0]);
    c.env.syncService.searchPartners.mockRejectedValue(new Error("offline"));

    await c.searchOdoo();

    expect(c.state.fill).toBeNull();
    expect(c.state.partners).toEqual([]);
    expect(c.state.odooMessage).toBe("The Odoo search failed.");
  });

  it("Changer on Odoo empties the results and keeps the query", async () => {
    const c = editor();
    c.setSource("odoo");
    c.env.syncService.searchPartners.mockResolvedValue([
      { id: 7, name: "Alix Exemple", email: "alix@example.org", mobile: false },
    ]);
    c.setOdooQuery("alix");
    await c.searchOdoo();
    c.usePartner(c.state.partners[0]);

    await c.changeSource();

    expect(c.state.fill).toBeNull();
    expect(c.state.partners).toEqual([]);
    expect(c.state.odooQuery).toBe("alix");
    expect(plugin.pickContact).not.toHaveBeenCalled();
  });
});
