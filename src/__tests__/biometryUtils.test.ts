import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Dialog } from "@capacitor/dialog";
import { BiometryUtils } from "../utils/biometryUtils";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { BiometricAuth } from "@aparajita/capacitor-biometric-auth";
import { StorageConstants } from "../constants/storage";
import { StorageUtils } from "../utils/storageUtils";
import { BIOMETRY_PENDING_KEY } from "../services/security/appEvents";

describe("BiometryUtils", () => {
  beforeEach(() => {
    SecureStoragePlugin._store.clear();
    (BiometricAuth as any)._reset();
  });

  // ── isEnabledByUser ──

  describe("isEnabledByUser", () => {
    it("returns false when preference is not set", async () => {
      expect(await BiometryUtils.isEnabledByUser()).toBe(false);
    });

    it("returns false when preference is explicitly false", async () => {
      await StorageUtils.setKeyValuePair(StorageConstants.BIOMETRY_ENABLED_STORAGE_KEY, false);
      expect(await BiometryUtils.isEnabledByUser()).toBe(false);
    });

    it("returns true when preference is explicitly true", async () => {
      await StorageUtils.setKeyValuePair(StorageConstants.BIOMETRY_ENABLED_STORAGE_KEY, true);
      expect(await BiometryUtils.isEnabledByUser()).toBe(true);
    });
  });

  // ── authenticateForDatabase ──

  describe("authenticateForDatabase", () => {
    it("returns true without prompting when biometry is disabled", async () => {
      await StorageUtils.setKeyValuePair(StorageConstants.BIOMETRY_ENABLED_STORAGE_KEY, false);
      (BiometricAuth as any)._setShouldSucceed(false); // would fail if prompted
      expect(await BiometryUtils.authenticateForDatabase()).toBe(true);
    });

    it("returns true without prompting when preference is not set", async () => {
      (BiometricAuth as any)._setShouldSucceed(false); // would fail if prompted
      expect(await BiometryUtils.authenticateForDatabase()).toBe(true);
    });

    it("returns true without prompting when biometry is enabled but device has none", async () => {
      await StorageUtils.setKeyValuePair(StorageConstants.BIOMETRY_ENABLED_STORAGE_KEY, true);
      (BiometricAuth as any)._setAvailable(false);
      (BiometricAuth as any)._setShouldSucceed(false); // would fail if prompted
      expect(await BiometryUtils.authenticateForDatabase()).toBe(true);
    });

    it("returns true when biometry is enabled and authentication succeeds", async () => {
      await StorageUtils.setKeyValuePair(StorageConstants.BIOMETRY_ENABLED_STORAGE_KEY, true);
      (BiometricAuth as any)._setShouldSucceed(true);
      expect(await BiometryUtils.authenticateForDatabase()).toBe(true);
    });

    it("returns false when biometry is enabled and authentication fails", async () => {
      await StorageUtils.setKeyValuePair(StorageConstants.BIOMETRY_ENABLED_STORAGE_KEY, true);
      (BiometricAuth as any)._setShouldSucceed(false);
      expect(await BiometryUtils.authenticateForDatabase()).toBe(false);
    });
  });
});

describe("unlockWithDeviceCredential", () => {
  beforeEach(() => {
    (BiometricAuth as any)._reset();
  });

  it("no lock -> \"no_lock\" and no authenticate call", async () => {
    (BiometricAuth as any)._setDeviceIsSecure(false);
    expect(await BiometryUtils.unlockWithDeviceCredential("Unlock")).toBe("no_lock");
    expect((BiometricAuth as any)._lastAuthenticateOptions()).toBeUndefined();
  });

  it("success -> \"ok\" with allowDeviceCredential true", async () => {
    expect(await BiometryUtils.unlockWithDeviceCredential("Unlock")).toBe("ok");
    expect((BiometricAuth as any)._lastAuthenticateOptions()).toEqual({
      reason: "Unlock",
      allowDeviceCredential: true,
      androidTitle: "Unlock",
    });
  });

  it("failure -> \"failed\"", async () => {
    (BiometricAuth as any)._setShouldSucceed(false);
    expect(await BiometryUtils.unlockWithDeviceCredential("Unlock")).toBe("failed");
  });
});

describe("biometry failures noted for the security log", () => {
  /** The test controls of the BiometricAuth mock. */
  const mock = BiometricAuth as unknown as { _reset(): void; _setShouldSucceed(v: boolean): void };
  let store: Map<string, string>;
  const queued = () => JSON.parse(store.get(BIOMETRY_PENDING_KEY) ?? "[]") as Array<{ code: string; where: string }>;

  beforeEach(() => {
    SecureStoragePlugin._store.clear();
    mock._reset();
    store = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("a refused prompt notes its code and where", async () => {
    vi.spyOn(BiometricAuth, "authenticate").mockRejectedValue({ code: "authenticationFailed" });
    expect(await BiometryUtils.authenticate()).toBe(false);
    expect(queued()).toMatchObject([{ code: "authenticationFailed", where: "action" }]);
    expect(await BiometryUtils.unlockWithDeviceCredential("Unlock")).toBe("failed");
    expect(queued()).toMatchObject([
      { code: "authenticationFailed", where: "action" },
      { code: "authenticationFailed", where: "reveal" },
    ]);
  });

  it("a failure without a code is noted as unknown", async () => {
    mock._setShouldSucceed(false);
    expect(await BiometryUtils.authenticate()).toBe(false);
    expect(queued()).toMatchObject([{ code: "unknown", where: "action" }]);
  });

  it("success notes nothing", async () => {
    expect(await BiometryUtils.authenticate()).toBe(true);
    expect(await BiometryUtils.unlockWithDeviceCredential("Unlock")).toBe("ok");
    expect(store.has(BIOMETRY_PENDING_KEY)).toBe(false);
  });

  it("a refused unlock at startup is noted once, as startup", async () => {
    await StorageUtils.setKeyValuePair(StorageConstants.BIOMETRY_ENABLED_STORAGE_KEY, true);
    vi.spyOn(BiometricAuth, "authenticate").mockRejectedValue({ code: "biometryLockout" });
    vi.spyOn(Dialog, "alert").mockResolvedValue(undefined);
    expect(await BiometryUtils.authenticateForDatabase()).toBe(false);
    expect(queued()).toHaveLength(1);
    expect(queued()[0]).toMatchObject({ code: "biometryLockout", where: "startup" });
  });
});
