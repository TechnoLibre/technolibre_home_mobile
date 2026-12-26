import { describe, it, expect } from "vitest";
import { TRANSFER_FAILURES, failureOf, nfcTransferAvailable } from "../plugins/nfcTransferPlugin";

describe("NfcTransferPlugin TS bridge", () => {
    it("failureOf reads a reject code", () => {
        expect(failureOf({ code: "not_media", message: "not_media" })).toBe("not_media");
        expect(failureOf({ code: "removed" })).toBe("removed");
        expect(failureOf({ code: "storage_denied" })).toBe("storage_denied");
        expect(failureOf({ code: "unknown_send" })).toBe("unknown_send");
        expect(failureOf({ code: "no_picker" })).toBe("no_picker");
    });

    it("failureOf answers unknown for anything that is not a transfer failure", () => {
        expect(failureOf({ code: "invalid_arguments" })).toBe("unknown");
        expect(failureOf({ code: 42 })).toBe("unknown");
        expect(failureOf(new Error("boom"))).toBe("unknown");
        expect(failureOf(null)).toBe("unknown");
        expect(failureOf(undefined)).toBe("unknown");
        expect(failureOf("not_media")).toBe("unknown");
    });

    it("lists every failure once", () => {
        expect(new Set(TRANSFER_FAILURES).size).toBe(TRANSFER_FAILURES.length);
        expect(TRANSFER_FAILURES).toContain("wifi_failed");
        expect(TRANSFER_FAILURES).toContain("not_erplibre");
    });

    it("nfcTransferAvailable is false on web", () => {
        expect(nfcTransferAvailable()).toBe(false);
    });
});
