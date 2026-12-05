import { describe, expect, it, vi } from "vitest";

import { Application, PASSWORD_MODE } from "../models/application";
import {
  pairingRecordView,
  setUsePassword,
} from "../components/applications/pairing/applications_pairing_section_component";

const NOW = new Date("2027-01-10T12:00:00Z");
const FAR = "2027-02-09T12:00:00Z";
const SOON = "2027-01-12T12:00:00Z";
const PAST = "2027-01-09T12:00:00Z";

function record(over: Partial<Application> = {}): Application {
  return {
    url: "https://odoo.example.org",
    username: "user@example.org",
    password: "",
    database: "example",
    odooVersion: "18.0",
    autoSync: false,
    pollIntervalMinutes: 5,
    ntfyUrl: "",
    ntfyTopic: "",
    ntfyToken: "",
    ...PASSWORD_MODE,
    ...over,
  };
}

function keyRecord(over: Partial<Application> = {}): Application {
  return record({
    authMode: "apikey",
    uid: 7,
    apiKey: "key-example-1",
    keyExpiry: FAR,
    reconfirmDeadline: FAR,
    deviceUuid: "uuid-example-1",
    deviceName: "Example phone",
    ...over,
  });
}

describe("pairingRecordView", () => {
  it("a password record without a key offers no key action", () => {
    const view = pairingRecordView(record({ password: "secret-example" }), NOW);
    expect(view).toEqual({
      status: "password_mode",
      paired: false,
      canRenew: false,
      canRepair: false,
    });
  });

  it("a password record that keeps its key reads as paired", () => {
    const view = pairingRecordView(keyRecord({ authMode: "password", password: "secret-example" }), NOW);
    expect(view.status).toBe("password_mode");
    expect(view.paired).toBe(true);
    expect(view.canRenew).toBe(false);
    expect(view.canRepair).toBe(false);
  });

  it("a valid key offers nothing to do", () => {
    const view = pairingRecordView(keyRecord(), NOW);
    expect(view).toEqual({
      status: "valid",
      paired: true,
      canRenew: false,
      canRepair: false,
    });
  });

  it("a key close to its expiry offers Renew now", () => {
    const view = pairingRecordView(keyRecord({ keyExpiry: SOON }), NOW);
    expect(view.status).toBe("renew_due");
    expect(view.canRenew).toBe(true);
    expect(view.canRepair).toBe(false);
  });

  it("an unexpired key that needs a code offers Renew now", () => {
    const view = pairingRecordView(keyRecord({ keyState: "needs_code", password: "secret-example" }), NOW);
    expect(view.status).toBe("needs_code");
    expect(view.canRenew).toBe(true);
    expect(view.canRepair).toBe(false);
  });

  it("an expired key reads Key expired whatever keyState says", () => {
    for (const keyState of ["", "needs_code", "needs_login"] as const) {
      const view = pairingRecordView(keyRecord({ keyExpiry: PAST, keyState }), NOW);
      expect(view.status).toBe("expired");
      expect(view.canRepair).toBe(true);
    }
  });

  it("an expired key without a password offers a scan and a login only", () => {
    const view = pairingRecordView(keyRecord({ keyExpiry: PAST }), NOW);
    expect(view.canRenew).toBe(false);
    expect(view.canRepair).toBe(true);
  });

  it("an expired key with a stored password also offers Renew now", () => {
    const view = pairingRecordView(keyRecord({ keyExpiry: PAST, password: "secret-example" }), NOW);
    expect(view.canRenew).toBe(true);
    expect(view.canRepair).toBe(true);
  });

  it("an unexpired key that needs a login offers a scan and a login", () => {
    const view = pairingRecordView(keyRecord({ keyState: "needs_login", password: "secret-example" }), NOW);
    expect(view.status).toBe("needs_login");
    expect(view.canRenew).toBe(false);
    expect(view.canRepair).toBe(true);
  });

  it("a revoked key stays revoked past its expiry and asks to pair again", () => {
    const view = pairingRecordView(
      keyRecord({ keyState: "revoked", keyExpiry: PAST, password: "secret-example" }),
      NOW
    );
    expect(view).toEqual({
      status: "revoked",
      paired: true,
      canRenew: false,
      canRepair: true,
    });
  });
});

describe("setUsePassword", () => {
  function service(useKeyAgain: boolean) {
    return {
      usePassword: vi.fn(async () => {}),
      useKeyAgain: vi.fn(async () => useKeyAgain),
      switchToKey: vi.fn(async (app: Application) => app),
    };
  }

  it("on puts the record in password mode", async () => {
    const svc = service(true);
    const app = keyRecord({ password: "secret-example" });
    await setUsePassword(svc, app, true);
    expect(svc.usePassword).toHaveBeenCalledWith(app);
    expect(svc.useKeyAgain).not.toHaveBeenCalled();
    expect(svc.switchToKey).not.toHaveBeenCalled();
  });

  it("off goes back to a usable key without a new pairing", async () => {
    const svc = service(true);
    const app = keyRecord({ authMode: "password", password: "secret-example" });
    await setUsePassword(svc, app, false);
    expect(svc.useKeyAgain).toHaveBeenCalledWith(app);
    expect(svc.switchToKey).not.toHaveBeenCalled();
  });

  it("off pairs again with the password when the old key is unusable", async () => {
    const svc = service(false);
    const app = keyRecord({ authMode: "password", keyExpiry: PAST, password: "secret-example" });
    await setUsePassword(svc, app, false);
    expect(svc.useKeyAgain).toHaveBeenCalledWith(app);
    expect(svc.switchToKey).toHaveBeenCalledWith(app);
  });
});
