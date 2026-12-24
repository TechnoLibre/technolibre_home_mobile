// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suite's Owl stub renders nothing: this file mounts the screen on the real Owl
vi.mock("@odoo/owl", async () => await import("../testing/realOwl"));
vi.mock("../components/heading/heading_component", async () => {
    const { Component, xml } = await import("@odoo/owl");
    class HeadingComponent extends Component {
        static template = xml`<div class="heading-stub"/>`;
    }
    return { HeadingComponent };
});
vi.mock("@capacitor/app", () => ({
    App: { addListener: vi.fn(async () => ({ remove: async () => undefined })) },
}));

import { EventBus, mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { NfcTransferSendComponent } from "../components/nfc_transfer/send/nfc_transfer_send_component";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { formatBytes } from "../utils/formatBytes";
import { putSendRequest, takeSendRequest } from "../services/nfcTransfer/sendRequest";
import type { PreparedFile, TransferStatus } from "../plugins/nfcTransferPlugin";

let host: HTMLElement;
let destroy: (() => void) | null;
let calls: Record<string, ReturnType<typeof vi.fn>>;
const getPlatform = Capacitor.getPlatform;

const flush = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
};

const MIB = 1_048_576;

const PHOTO: PreparedFile = {
    sendId: "a1b2", name: "Photo Exemple.png", mime: "image/png", kind: "image", size: 6 * MIB, reducible: true,
};

const SMALL: PreparedFile = {
    sendId: "c3d4", name: "Photo Exemple.jpg", mime: "image/jpeg", kind: "image", size: 700_000, reducible: false,
};

const STATUS: TransferStatus = {
    removed: false, nfc: "on", hce: true, hceRouted: true, wifiDirect: false, deviceName: "Téléphone Exemple",
};

function installPlugin(overrides: Record<string, unknown> = {}): void {
    calls = {
        getStatus: vi.fn(async () => STATUS),
        prepareSend: vi.fn(async () => PHOTO),
        reduceImage: vi.fn(async () => SMALL),
        pickFile: vi.fn(async () => ({ uri: "content://picker/doc/9" })),
        armSend: vi.fn(async () => undefined),
        cancelSend: vi.fn(async () => undefined),
        getState: vi.fn(async () => ({ send: null, receive: null })),
        ...overrides,
    };
    __setPluginMock("NfcTransferPlugin", {
        ...calls,
        addListener: vi.fn(async () => ({ remove: async () => undefined })),
    });
    __setPluginMock("KeepAwakePlugin", {
        isEnabled: async () => ({ enabled: false }),
        setEnabled: async (o: { enabled: boolean }) => o,
        setBrightness: async () => undefined,
    });
}

async function mountWithPhoto(): Promise<void> {
    putSendRequest({ uri: "file:///data/user/0/app/files/photo.png", origin: "note" });
    const eventBus = new EventBus();
    const c = (await mount(NfcTransferSendComponent as never, host, { props: {}, env: { eventBus } } as never)) as {
        __owl__: { app: { destroy(): void } };
    };
    destroy = () => c.__owl__.app.destroy();
    await flush();
}

async function click(id: string): Promise<void> {
    const b = el<HTMLButtonElement>(id);
    expect(b, id).not.toBeNull();
    b!.click();
    await flush();
}

const root = () => host.querySelector<HTMLElement>("#nfc-transfer-send-component")!;
const view = () => root().dataset.state;
const el = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector<T>("#" + id);
const text = () => root().textContent!.replace(/[ \t\n\r]+/g, " ");
const size = (n: number) => formatBytes(n, "fr");
const fill = (s: string, values: Record<string, string>) =>
    Object.entries(values).reduce((acc, [k, v]) => acc.replace("{" + k + "}", v), s);

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("app_lang", "fr");
    __clearPluginMocks();
    takeSendRequest();
    (Capacitor as { getPlatform: () => string }).getPlatform = () => "android";
    installPlugin();
    host = document.createElement("div");
    document.body.appendChild(host);
    destroy = null;
});

afterEach(() => {
    destroy?.();
    host.remove();
    (Capacitor as { getPlatform: () => string }).getPlatform = getPlatform;
    __clearPluginMocks();
    vi.restoreAllMocks();
});

describe("NFC send screen: shrinking a photo", () => {
    it("gives prepareSend the sender's threshold", async () => {
        localStorage.setItem("options.nfc.transfer.threshold", "524288");
        await mountWithPhoto();
        expect(calls.prepareSend).toHaveBeenCalledWith({ uri: "file:///data/user/0/app/files/photo.png", threshold: 524_288, origin: "note" });
    });

    it("asks before sending a reducible photo, with its size", async () => {
        await mountWithPhoto();
        expect(view()).toBe("reduce");
        const ask = el("nfc-transfer-reduce-ask")!;
        expect(ask.textContent).toBe(fill(fr["nfc_transfer.reduce.ask"], { size: size(PHOTO.size) }));
        expect(el("nfc-transfer-reduce-yes")!.textContent).toBe(fr["nfc_transfer.reduce.yes"]);
        expect(el("nfc-transfer-reduce-no")!.textContent).toBe(fr["nfc_transfer.reduce.no"]);
        expect(el("nfc-transfer-file")!.textContent).toContain("Photo Exemple.png");
        // Nothing is armed while the user decides.
        expect(calls.armSend).not.toHaveBeenCalled();
        expect(el("nfc-transfer-arm")).toBeNull();
    });

    it("does not ask for a file that is not reducible", async () => {
        installPlugin({ prepareSend: vi.fn(async () => SMALL) });
        await mountWithPhoto();
        expect(view()).toBe("ready");
        expect(el("nfc-transfer-reduce-ask")).toBeNull();
    });

    it("« Réduire » shrinks the photo and shows its new size, then arms the shrunk file", async () => {
        await mountWithPhoto();
        await click("nfc-transfer-reduce-yes");
        expect(calls.reduceImage).toHaveBeenCalledWith({ sendId: "a1b2" });
        expect(view()).toBe("ready");
        const card = el("nfc-transfer-file")!;
        expect(card.textContent).toContain("Photo Exemple.jpg");
        expect(card.textContent).toContain(size(SMALL.size));
        expect(text()).not.toContain(fill(fr["nfc_transfer.reduce.still_large"], { size: size(SMALL.size) }));
        await click("nfc-transfer-arm");
        expect(calls.armSend).toHaveBeenCalledWith(expect.objectContaining({ sendId: "c3d4" }));
    });

    it("says when the shrunk photo is still above the threshold", async () => {
        const still: PreparedFile = { ...SMALL, size: 1_300_000 };
        installPlugin({ reduceImage: vi.fn(async () => still) });
        await mountWithPhoto();
        await click("nfc-transfer-reduce-yes");
        expect(view()).toBe("ready");
        expect(text()).toContain(fill(fr["nfc_transfer.reduce.still_large"], { size: size(still.size) }));
    });

    it("shows the preparation while the photo is shrunk", async () => {
        let resolve: (f: PreparedFile) => void = () => undefined;
        installPlugin({ reduceImage: vi.fn(() => new Promise<PreparedFile>((r) => { resolve = r; })) });
        await mountWithPhoto();
        await click("nfc-transfer-reduce-yes");
        expect(view()).toBe("preparing");
        resolve(SMALL);
        await flush();
        expect(view()).toBe("ready");
    });

    it("« Envoyer telle quelle » arms the original", async () => {
        await mountWithPhoto();
        await click("nfc-transfer-reduce-no");
        expect(calls.reduceImage).not.toHaveBeenCalled();
        expect(calls.armSend).toHaveBeenCalledWith(expect.objectContaining({ sendId: "a1b2" }));
        expect(view()).toBe("armed");
    });

    it("keeps the original ready when shrinking fails, and says why", async () => {
        installPlugin({ reduceImage: vi.fn(async () => { throw { code: "read_failed" }; }) });
        await mountWithPhoto();
        await click("nfc-transfer-reduce-yes");
        expect(view()).toBe("ready");
        expect(el("nfc-transfer-file")!.textContent).toContain("Photo Exemple.png");
        expect(text()).toContain(fr["nfc_transfer.failure.read_failed"]);
        await click("nfc-transfer-arm");
        expect(calls.armSend).toHaveBeenCalledWith(expect.objectContaining({ sendId: "a1b2" }));
    });

    it("shows the failure when the original is no longer prepared", async () => {
        installPlugin({ reduceImage: vi.fn(async () => { throw { code: "unknown_send" }; }) });
        await mountWithPhoto();
        await click("nfc-transfer-reduce-yes");
        expect(view()).toBe("failed");
        expect(text()).toContain(fr["nfc_transfer.failure.unknown_send"]);
        expect(el("nfc-transfer-again")).toBeNull();
    });

    it("drops a shrunk result once another file replaced the photo", async () => {
        let resolve: (f: PreparedFile) => void = () => undefined;
        const other: PreparedFile = { ...SMALL, sendId: "e5f6", name: "Chanson Exemple.mp3", mime: "audio/mpeg", kind: "audio" };
        installPlugin({ reduceImage: vi.fn(() => new Promise<PreparedFile>((r) => { resolve = r; })) });
        await mountWithPhoto();
        await click("nfc-transfer-reduce-yes");
        calls.prepareSend.mockImplementation(async () => other);
        putSendRequest({ uri: "content://com.example.gallery.provider/item/12", origin: "share" });
        await flush();
        expect(el("nfc-transfer-file")!.textContent).toContain("Chanson Exemple.mp3");
        resolve(SMALL);
        await flush();
        expect(view()).toBe("ready");
        expect(el("nfc-transfer-file")!.textContent).toContain("Chanson Exemple.mp3");
    });

    it("has every text in French and English", () => {
        for (const key of ["nfc_transfer.reduce.ask", "nfc_transfer.reduce.yes", "nfc_transfer.reduce.no",
            "nfc_transfer.reduce.still_large"]) {
            expect(fr[key], key).toBeTruthy();
            expect(en[key], key).toBeTruthy();
        }
        expect(fr["nfc_transfer.reduce.ask"]).toContain("{size}");
        expect(en["nfc_transfer.reduce.still_large"]).toContain("{size}");
    });
});
