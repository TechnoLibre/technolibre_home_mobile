import { describe, it, expect } from "vitest";
import { Application } from "../models/application";
import { keyStatus, RENEW_THRESHOLD_MS } from "../services/pairing/keyStatus";

const NOW = new Date("2027-01-01T12:00:00Z");

function keyApp(over: Partial<Application> = {}): Application {
  return {
    url: "https://odoo.example.org",
    username: "tester",
    password: "",
    database: "demo_db",
    odooVersion: "18.0",
    autoSync: false,
    pollIntervalMinutes: 5,
    ntfyUrl: "",
    ntfyTopic: "",
    ntfyToken: "",
    authMode: "apikey",
    uid: 7,
    apiKey: "test-api-key-0123456789",
    keyExpiry: "2027-01-10T12:00:00Z",
    reconfirmDeadline: "2027-03-04T12:00:00Z",
    deviceUuid: "00000000-0000-4000-8000-000000000001",
    deviceName: "Test phone",
    keyState: "",
    ...over,
  };
}

describe("keyStatus", () => {
  it("the threshold is five days", () => {
    expect(RENEW_THRESHOLD_MS).toBe(5 * 24 * 60 * 60 * 1000);
  });

  it("more than five days left is valid", () => {
    expect(keyStatus(keyApp({ keyExpiry: "2027-01-10T12:00:00Z" }), NOW)).toBe("valid");
  });

  it("less than five days left is renew_due", () => {
    expect(keyStatus(keyApp({ keyExpiry: "2027-01-06T11:59:59Z" }), NOW)).toBe("renew_due");
  });

  it("an expiry at now is expired", () => {
    expect(keyStatus(keyApp({ keyExpiry: "2027-01-01T12:00:00Z" }), NOW)).toBe("expired");
  });

  it("a revoked record is revoked whatever its expiry", () => {
    expect(keyStatus(keyApp({ keyState: "revoked" }), NOW)).toBe("revoked");
  });

  it("a record in password mode is password_mode", () => {
    expect(keyStatus(keyApp({ authMode: "password" }), NOW)).toBe("password_mode");
  });
});
