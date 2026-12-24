import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { listenForTransferShares, SEND_ROUTE } from "../services/nfcTransfer/transferShare";
import { takeSendRequest } from "../services/nfcTransfer/sendRequest";
import type { TransferEvent } from "../plugins/nfcTransferPlugin";

const SHARED = "content://com.example.gallery.provider/item/12";

/** The share the native side holds, taken once as takePendingShare does. */
let pending: string | null;
let listener: ((ev: TransferEvent) => void) | null;
let take: ReturnType<typeof vi.fn>;

function installPlugin(takeImpl?: () => Promise<{ uri: string | null }>): void {
    listener = null;
    take = vi.fn(takeImpl ?? (async () => {
        const uri = pending;
        pending = null;
        return { uri };
    }));
    __setPluginMock("NfcTransferPlugin", {
        takePendingShare: take,
        addListener: vi.fn(async (_e: string, cb: (ev: TransferEvent) => void) => {
            listener = cb;
            return { remove: async () => undefined };
        }),
    });
}

const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe("shares from Android's share menu", () => {
    let navigate: ReturnType<typeof vi.fn<(url: string) => void>>;

    beforeEach(() => {
        pending = null;
        takeSendRequest();
        navigate = vi.fn<(url: string) => void>();
        installPlugin();
    });

    afterEach(() => {
        __clearPluginMocks();
        vi.restoreAllMocks();
    });

    it("opens the send screen", () => {
        expect(SEND_ROUTE).toBe("/nfc_transfer/send");
    });

    it("a shared event stores the send request and opens the send screen", async () => {
        await listenForTransferShares(navigate);
        expect(navigate).not.toHaveBeenCalled();
        pending = SHARED;
        listener!({ type: "shared", uri: SHARED });
        await flush();
        expect(takeSendRequest()).toEqual({ uri: SHARED, origin: "share" });
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(navigate).toHaveBeenCalledWith("/nfc_transfer/send");
    });

    it("a second identical event after the take does nothing", async () => {
        await listenForTransferShares(navigate);
        pending = SHARED;
        listener!({ type: "shared", uri: SHARED });
        await flush();
        expect(takeSendRequest()).not.toBeNull();
        listener!({ type: "shared", uri: SHARED });
        await flush();
        expect(takeSendRequest()).toBeNull();
        expect(navigate).toHaveBeenCalledTimes(1);
    });

    it("takes a share made before the listener existed, once", async () => {
        pending = SHARED;
        await listenForTransferShares(navigate);
        await flush();
        expect(takeSendRequest()).toEqual({ uri: SHARED, origin: "share" });
        // The retained event of that share comes to the listener after the take.
        listener!({ type: "shared", uri: SHARED });
        await flush();
        expect(takeSendRequest()).toBeNull();
        expect(navigate).toHaveBeenCalledTimes(1);
    });

    it("the uri of the event is not what is sent: only the share the plugin holds", async () => {
        await listenForTransferShares(navigate);
        listener!({ type: "shared", uri: "content://com.example.other/1" });
        await flush();
        expect(takeSendRequest()).toBeNull();
        expect(navigate).not.toHaveBeenCalled();
    });

    it("ignores the events of a transfer", async () => {
        await listenForTransferShares(navigate);
        const calls = take.mock.calls.length;
        pending = SHARED;
        listener!({ type: "waiting", role: "send", reason: "link_lost" });
        listener!({ type: "done", role: "receive", name: "a.jpg", mime: "image/jpeg", uri: null });
        await flush();
        expect(take.mock.calls.length).toBe(calls);
        expect(navigate).not.toHaveBeenCalled();
    });

    it("says nothing in a build without the transfer", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        installPlugin(async () => {
            throw Object.assign(new Error("removed"), { code: "removed" });
        });
        await listenForTransferShares(navigate);
        await flush();
        expect(navigate).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
    });

    it("logs any other failure of the take, and opens nothing", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        installPlugin(async () => {
            throw new Error("bridge");
        });
        await listenForTransferShares(navigate);
        await flush();
        expect(navigate).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalled();
    });
});
