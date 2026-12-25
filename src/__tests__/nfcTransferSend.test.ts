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
// @capacitor/app has no alias in vitest.config.ts: the listeners are kept by event.
const app = vi.hoisted(() => ({ listeners: new Map<string, () => void>(), removed: [] as string[] }));
vi.mock("@capacitor/app", () => ({
    App: {
        addListener: vi.fn(async (event: string, fn: () => void) => {
            app.listeners.set(event, fn);
            return {
                remove: async () => {
                    app.listeners.delete(event);
                    app.removed.push(event);
                },
            };
        }),
    },
}));

import { EventBus, mount } from "@odoo/owl";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";
import { NfcTransferSendComponent } from "../components/nfc_transfer/send/nfc_transfer_send_component";
import { routes } from "../js/routes";
import { translations as fr } from "../i18n/fr";
import { translations as en } from "../i18n/en";
import { formatBytes } from "../utils/formatBytes";
import { putSendRequest, takeSendRequest } from "../services/nfcTransfer/sendRequest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { addNfcTransferHistoryTable } from "../services/migrations/addNfcTransferHistoryTable";
import { TransferHistoryStore } from "../services/nfcTransfer/transferHistory";
import { transferJournal } from "../services/nfcTransfer/transferJournal";
import { WIFI_REASONS, type PreparedFile, type TransferEvent, type TransferRoleState, type TransferStatus } from "../plugins/nfcTransferPlugin";

let host: HTMLElement;
let destroy: (() => void) | null;
const getPlatform = Capacitor.getPlatform;

const flush = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
};

function setPlatform(platform: () => string): void {
    (Capacitor as { getPlatform: () => string }).getPlatform = platform;
}

/** The listener the screen gave addListener("transfer"), and whether it was removed. */
let listener: ((ev: TransferEvent) => void) | null;
let listenerRemoved: boolean;
let calls: Record<string, ReturnType<typeof vi.fn>>;
/** Every KeepAwakePlugin call, in order, and what isEnabled answers. */
let awake: string[];
let enabled: boolean;
let sendState: TransferRoleState | null;

const FILE: PreparedFile = {
    sendId: "5e11", name: "Chanson Exemple.mp3", mime: "audio/mpeg", kind: "audio", size: 3_145_728, reducible: false,
};

const STATUS: TransferStatus = {
    removed: false, nfc: "on", hce: true, hceRouted: true, wifiDirect: false, deviceName: "Téléphone Exemple",
};

const CONNECTED: TransferEvent = {
    type: "connected", role: "send", sessionId: "aa11", peerName: "Téléphone Exemple", code: "0427", resumed: false,
};

function installPlugin(overrides: Record<string, unknown> = {}): void {
    listener = null;
    listenerRemoved = false;
    calls = {
        getStatus: vi.fn(async () => STATUS),
        prepareSend: vi.fn(async () => FILE),
        pickFile: vi.fn(async () => ({ uri: "content://picker/doc/9" })),
        armSend: vi.fn(async () => undefined),
        confirmCode: vi.fn(async () => undefined),
        cancelSend: vi.fn(async () => undefined),
        restartSend: vi.fn(async () => undefined),
        getState: vi.fn(async () => ({ send: sendState, receive: null })),
        ...overrides,
    };
    __setPluginMock("NfcTransferPlugin", {
        ...calls,
        addListener: vi.fn(async (_e: string, cb: (ev: TransferEvent) => void) => {
            listener = cb;
            return { remove: async () => { listenerRemoved = true; } };
        }),
    });
    __setPluginMock("KeepAwakePlugin", {
        isEnabled: async () => { awake.push("isEnabled"); return { enabled }; },
        setEnabled: async (o: { enabled: boolean }) => { awake.push(`setEnabled(${o.enabled})`); enabled = o.enabled; return o; },
        setBrightness: async (o: { level: number | null }) => { awake.push(`setBrightness(${o.level})`); },
    });
}

/** The env's database of the next mount, for the history; none by default. */
let envDb: DatabaseService | undefined;

async function mountScreen(): Promise<void> {
    const eventBus = new EventBus();
    const c = (await mount(NfcTransferSendComponent as never, host, { props: {}, env: { eventBus, databaseService: envDb } } as never)) as {
        __owl__: { app: { destroy(): void } };
    };
    destroy = () => c.__owl__.app.destroy();
    await flush();
}

async function unmountScreen(): Promise<void> {
    destroy!();
    destroy = null;
    await flush();
}

async function fire(ev: TransferEvent): Promise<void> {
    listener!(ev);
    await flush();
}

async function click(id: string): Promise<void> {
    const b = el<HTMLButtonElement>(id);
    expect(b, id).not.toBeNull();
    b!.click();
    await flush();
}

/** Mounted with a pending request, the file prepared, then armed. */
async function armed(): Promise<void> {
    putSendRequest({ uri: "content://media/external/audio/media/7", origin: "media" });
    await mountScreen();
    await click("nfc-transfer-arm");
}

const root = () => host.querySelector<HTMLElement>("#nfc-transfer-send-component")!;
const view = () => root().dataset.state;
const el = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector<T>("#" + id);
/** The screen's text, its layout whitespace collapsed; formatBytes's no-break space kept. */
const text = () => root().textContent!.replace(/[ \t\n\r]+/g, " ");

beforeEach(() => {
    envDb = undefined;
    localStorage.clear();
    localStorage.setItem("app_lang", "fr");
    __clearPluginMocks();
    takeSendRequest();
    app.listeners.clear();
    app.removed.length = 0;
    awake = [];
    enabled = false;
    sendState = null;
    setPlatform(() => "android");
    installPlugin();
    host = document.createElement("div");
    document.body.appendChild(host);
    destroy = null;
});

afterEach(() => {
    destroy?.();
    host.remove();
    setPlatform(getPlatform);
    __clearPluginMocks();
    vi.restoreAllMocks();
});

describe("NFC send screen", () => {
    it("is the route /nfc_transfer/send", () => {
        expect(routes.find((r) => r.pathname === "/nfc_transfer/send")!.component).toBe(NfcTransferSendComponent);
    });

    it("says the transfer needs Android on web", async () => {
        setPlatform(() => "web");
        await mountScreen();
        expect(view()).toBe("unavailable");
        expect(text()).toContain(fr["nfc_transfer.android_only"]);
        expect(calls.prepareSend).not.toHaveBeenCalled();
    });

    it("says the transfer is removed from this build, with no picker and nothing prepared", async () => {
        installPlugin({ getStatus: vi.fn(async () => ({ ...STATUS, removed: true, hce: false })) });
        putSendRequest({ uri: "content://media/external/audio/media/7", origin: "media" });
        await mountScreen();
        expect(view()).toBe("removed");
        expect(text()).toContain(fr["nfc_transfer.removed"]);
        expect(el("nfc-transfer-pick")).toBeNull();
        expect(calls.prepareSend).not.toHaveBeenCalled();
        // The request is taken all the same: the next visit does not prepare it.
        expect(takeSendRequest()).toBeNull();
    });

    it("says a phone without card emulation cannot send, with no picker and nothing prepared", async () => {
        installPlugin({ getStatus: vi.fn(async () => ({ ...STATUS, hce: false })) });
        putSendRequest({ uri: "content://media/external/audio/media/7", origin: "media" });
        await mountScreen();
        expect(view()).toBe("no_hce");
        expect(text()).toContain(fr["nfc_transfer.no_hce"]);
        expect(el("nfc-transfer-pick")).toBeNull();
        expect(calls.prepareSend).not.toHaveBeenCalled();
    });

    it("stays usable when the status cannot be read", async () => {
        installPlugin({ getStatus: vi.fn(async () => { throw new Error("bridge"); }) });
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        await mountScreen();
        expect(view()).toBe("empty");
        expect(el("nfc-transfer-pick")).not.toBeNull();
    });

    it("prepares a pending request and shows its name, type and size", async () => {
        putSendRequest({ uri: "content://media/external/audio/media/7", origin: "media" });
        await mountScreen();
        expect(calls.prepareSend).toHaveBeenCalledWith({ uri: "content://media/external/audio/media/7", threshold: 1_048_576, origin: "media" });
        expect(view()).toBe("ready");
        const card = el("nfc-transfer-file")!;
        expect(card.textContent).toContain("Chanson Exemple.mp3");
        expect(card.textContent).toContain(fr["nfc_transfer.family.audio"]);
        expect(card.textContent).toContain(formatBytes(FILE.size, "fr"));
        expect(el("nfc-transfer-arm")!.textContent).toContain(fr["nfc_transfer.send.arm"]);
        // A request is taken once: the next visit starts empty.
        expect(takeSendRequest()).toBeNull();
    });

    it("shows that the file is being prepared", async () => {
        let resolve: (f: PreparedFile) => void = () => undefined;
        installPlugin({ prepareSend: vi.fn(() => new Promise<PreparedFile>((r) => { resolve = r; })) });
        putSendRequest({ uri: "content://x/1", origin: "picker" });
        await mountScreen();
        expect(view()).toBe("preparing");
        expect(text()).toContain(fr["nfc_transfer.send.preparing"]);
        resolve(FILE);
        await flush();
        expect(view()).toBe("ready");
    });

    it("without a request, the pick button picks then prepares", async () => {
        await mountScreen();
        expect(view()).toBe("empty");
        expect(el("nfc-transfer-pick")!.textContent).toContain(fr["nfc_transfer.send.pick"]);
        await click("nfc-transfer-pick");
        expect(calls.pickFile).toHaveBeenCalledOnce();
        expect(calls.prepareSend).toHaveBeenCalledWith({ uri: "content://picker/doc/9", threshold: 1_048_576, origin: "picker" });
        expect(view()).toBe("ready");
    });

    it("stays empty when the picker is cancelled", async () => {
        installPlugin({ pickFile: vi.fn(async () => ({ cancelled: true })) });
        await mountScreen();
        await click("nfc-transfer-pick");
        expect(calls.prepareSend).not.toHaveBeenCalled();
        expect(view()).toBe("empty");
    });

    it("shows not_media when the file is neither a picture nor a song", async () => {
        installPlugin({ prepareSend: vi.fn(async () => { throw { code: "not_media" }; }) });
        putSendRequest({ uri: "content://x/1", origin: "share" });
        await mountScreen();
        expect(view()).toBe("failed");
        expect(text()).toContain(fr["nfc_transfer.failure.not_media"]);
        expect(el("nfc-transfer-arm")).toBeNull();
        expect(el("nfc-transfer-pick")).not.toBeNull();
    });

    it("Envoyer arms the prepared file with the settings and waits for a phone", async () => {
        localStorage.setItem("options.nfc.transfer.verifyDevice", "true");
        localStorage.setItem("options.nfc.transfer.deviceName", "Téléphone Exemple");
        await armed();
        expect(calls.armSend).toHaveBeenCalledWith({
            sendId: "5e11", verifyDevice: true, deviceName: "Téléphone Exemple", wifiDirect: false,
        });
        expect(view()).toBe("armed");
        expect(text()).toContain(fr["nfc_transfer.send.approach"]);
        expect(el("nfc-transfer-cancel")).not.toBeNull();
    });

    it("asks the Wi-Fi Direct permission only for a file above the sender's threshold", async () => {
        const wifiPermission = vi.fn(async () => ({ state: "prompt" }));
        const requestWifiPermission = vi.fn(async () => ({ state: "granted" }));
        installPlugin({ getStatus: vi.fn(async () => ({ ...STATUS, wifiDirect: true })), wifiPermission, requestWifiPermission });
        await armed();
        expect(requestWifiPermission).toHaveBeenCalledTimes(1);
        expect(calls.armSend).toHaveBeenCalledWith(expect.objectContaining({ sendId: "5e11", wifiDirect: true }));
        expect(view()).toBe("armed");
    });

    it("arms a file at or below the threshold without asking", async () => {
        const wifiPermission = vi.fn(async () => ({ state: "granted" }));
        installPlugin({
            getStatus: vi.fn(async () => ({ ...STATUS, wifiDirect: true })),
            prepareSend: vi.fn(async () => ({ ...FILE, size: 1_048_576 })),
            wifiPermission,
        });
        await armed();
        expect(wifiPermission).not.toHaveBeenCalled();
        expect(calls.armSend).toHaveBeenCalledWith(expect.objectContaining({ wifiDirect: false }));
    });

    it("asks nothing on a phone that cannot use Wi-Fi Direct", async () => {
        const wifiPermission = vi.fn(async () => ({ state: "granted" }));
        installPlugin({ wifiPermission });
        await armed();
        expect(wifiPermission).not.toHaveBeenCalled();
        expect(calls.armSend).toHaveBeenCalledWith(expect.objectContaining({ wifiDirect: false }));
    });

    it("a refused Wi-Fi permission arms over NFC only", async () => {
        installPlugin({
            getStatus: vi.fn(async () => ({ ...STATUS, wifiDirect: true })),
            wifiPermission: vi.fn(async () => ({ state: "denied" })),
            requestWifiPermission: vi.fn(async () => ({ state: "denied" })),
        });
        await armed();
        expect(calls.armSend).toHaveBeenCalledWith(expect.objectContaining({ sendId: "5e11", wifiDirect: false }));
        expect(view()).toBe("armed");
        expect(text()).toContain(fr["nfc_transfer.wifi.denied"]);
    });

    it("shows Wi-Fi Direct starting, then the link, then a fallback to NFC", async () => {
        await armed();
        await fire(CONNECTED);
        await fire({ type: "progress", role: "send", done: 0, total: FILE.size, link: "wifi" });
        await fire({ type: "waiting", role: "send", reason: "wifi_starting" });
        expect(view()).toBe("sending");
        expect(text()).toContain(fr["nfc_transfer.wifi.starting"]);
        await fire({ type: "link", role: "send", link: "wifi", fallback: false });
        expect(text()).not.toContain(fr["nfc_transfer.wifi.starting"]);
        expect(text()).toContain(fr["nfc_transfer.link.wifi"]);
        await fire({ type: "link", role: "send", link: "nfc", fallback: true });
        expect(view()).toBe("sending");
        expect(text()).toContain(fr["nfc_transfer.link.fallback"]);
        expect(text()).toContain(fr["nfc_transfer.keep_together"]);
    });

    it("names each reason the receiver takes the file over NFC, with no question", async () => {
        for (const reason of WIFI_REASONS) {
            installPlugin();
            await armed();
            await fire(CONNECTED);
            await fire({ type: "link", role: "send", link: "nfc", fallback: false, reason });
            await fire({ type: "progress", role: "send", done: 0, total: FILE.size, link: "nfc" });
            await fire({ type: "progress", role: "send", done: 4_000, total: FILE.size, link: "nfc" });
            expect(view()).toBe("sending");
            expect(el("nfc-transfer-wifi-reason")!.textContent).toBe(fr[`nfc_transfer.wifi_reason.send.${reason}`]);
            expect(text()).toContain(fr["nfc_transfer.keep_together"]);
            expect(root().querySelector("[role='status']")!.textContent).toContain(fr[`nfc_transfer.wifi_reason.send.${reason}`]);
            destroy!();
            destroy = null;
        }
    });

    it("shows no reason line without a reason, nor once Wi-Fi Direct carries the file", async () => {
        await armed();
        await fire(CONNECTED);
        await fire({ type: "progress", role: "send", done: 4_000, total: FILE.size, link: "nfc" });
        expect(el("nfc-transfer-wifi-reason")).toBeNull();
        await fire({ type: "link", role: "send", link: "nfc", fallback: false, reason: "wifi_off" });
        expect(el("nfc-transfer-wifi-reason")!.textContent).toBe(fr["nfc_transfer.wifi_reason.send.wifi_off"]);
        // A new session starts without the reason of the one before.
        await fire({ ...CONNECTED, sessionId: "bb22" } as TransferEvent);
        await fire({ type: "progress", role: "send", done: 4_000, total: FILE.size, link: "nfc" });
        expect(el("nfc-transfer-wifi-reason")).toBeNull();
    });

    it("shows a refused arming's failure", async () => {
        installPlugin({ armSend: vi.fn(async () => { throw { code: "no_hce" }; }) });
        await armed();
        expect(view()).toBe("failed");
        expect(text()).toContain(fr["nfc_transfer.failure.no_hce"]);
    });

    it("keeps the screen on from arming to the end, and gives keep-awake back", async () => {
        putSendRequest({ uri: "content://x/1", origin: "picker" });
        await mountScreen();
        expect(awake).toEqual([]);
        await click("nfc-transfer-arm");
        expect(awake).toEqual(["isEnabled", "setEnabled(true)"]);
        await fire(CONNECTED);
        await fire({ type: "progress", role: "send", done: 0, total: FILE.size, link: "nfc" });
        expect(awake).toEqual(["isEnabled", "setEnabled(true)"]);
        await fire({ type: "done", role: "send", name: FILE.name, mime: FILE.mime, uri: null });
        expect(awake).toEqual(["isEnabled", "setEnabled(true)", "setEnabled(false)"]);
    });

    it("gives keep-awake back as it was when left armed", async () => {
        enabled = true;
        await armed();
        await unmountScreen();
        expect(awake).toEqual(["isEnabled", "setEnabled(true)", "setEnabled(true)"]);
        expect(enabled).toBe(true);
    });

    it("shows the peer's name and Cancel once connected, before any progress", async () => {
        await armed();
        await fire(CONNECTED);
        expect(view()).toBe("connected");
        expect(text()).toContain("Envoi à Téléphone Exemple");
        expect(el("nfc-transfer-code")!.textContent).toContain("0427");
        // The visual code is hidden from the screen reader, which reads the spaced copy instead.
        const code = el("nfc-transfer-code")!;
        expect(code.querySelector("[aria-hidden='true']")!.textContent).toContain("0427");
        expect(code.querySelector(".sr-only")!.textContent).toBe("Code : 0 4 2 7");
        expect(code.hasAttribute("aria-label")).toBe(false);
        expect(el("nfc-transfer-cancel")).not.toBeNull();
        expect(host.querySelector("[role='progressbar']")).toBeNull();
        // Without the device check, the code is shown and nothing waits for it.
        expect(el("nfc-transfer-code-ok")).toBeNull();
        expect(el("nfc-transfer-code-ko")).toBeNull();
    });

    it("names an unnamed device", async () => {
        await armed();
        await fire({ ...CONNECTED, peerName: "" } as TransferEvent);
        expect(text()).toContain("Envoi à " + fr["nfc_transfer.no_name"]);
    });

    it("Cancel while connected cancels, and says so", async () => {
        await armed();
        await fire(CONNECTED);
        await click("nfc-transfer-cancel");
        expect(calls.cancelSend).toHaveBeenCalledOnce();
        await fire({ type: "cancelled", role: "send", byPeer: false });
        expect(view()).toBe("cancelled");
        expect(text()).toContain(fr["nfc_transfer.cancelled.self"]);
        // The plugin deleted its copy: only another file can be sent.
        expect(el("nfc-transfer-again")).toBeNull();
        expect(el("nfc-transfer-pick")).not.toBeNull();
    });

    it("Cancel while armed with no session stops at once", async () => {
        await armed();
        await click("nfc-transfer-cancel");
        expect(calls.cancelSend).toHaveBeenCalledOnce();
        expect(view()).toBe("cancelled");
    });

    it("waits for the receiver's answer", async () => {
        await armed();
        await fire(CONNECTED);
        await fire({ type: "waiting", role: "send", reason: "peer_deciding" });
        expect(view()).toBe("peer_deciding");
        expect(text()).toContain("En attente de l'accord de Téléphone Exemple…");
        expect(el("nfc-transfer-cancel")).not.toBeNull();
    });

    it("with the device check, confirms the code of the session that carried it", async () => {
        localStorage.setItem("options.nfc.transfer.verifyDevice", "true");
        await armed();
        await fire({ ...CONNECTED, sessionId: "bb22", code: "1111" } as TransferEvent);
        await fire(CONNECTED);
        expect(el("nfc-transfer-code")!.textContent).toContain("0427");
        expect(el("nfc-transfer-code-ok")!.textContent).toContain(fr["nfc_transfer.send.code_ok"]);
        expect(el("nfc-transfer-code-ko")!.textContent).toContain(fr["nfc_transfer.send.code_ko"]);
        await click("nfc-transfer-code-ok");
        expect(calls.confirmCode).toHaveBeenCalledWith({ sessionId: "aa11", same: true });
        expect(el("nfc-transfer-code-ok")).toBeNull();
    });

    it("with the device check, keeps the code buttons while the receiver decides", async () => {
        localStorage.setItem("options.nfc.transfer.verifyDevice", "true");
        await armed();
        await fire(CONNECTED);
        await fire({ type: "waiting", role: "send", reason: "peer_deciding" });
        expect(el("nfc-transfer-code-ok")).not.toBeNull();
    });

    it("with the device check, asks for the code again when the data waits for it", async () => {
        localStorage.setItem("options.nfc.transfer.verifyDevice", "true");
        await armed();
        await fire(CONNECTED);
        await fire({ type: "waiting", role: "send", reason: "peer_deciding" });
        await fire({ type: "waiting", role: "send", reason: "own_code" });
        expect(view()).toBe("connected");
        expect(el("nfc-transfer-code-ok")).not.toBeNull();
    });

    it("a different code cancels the session, and the same file can be sent again", async () => {
        localStorage.setItem("options.nfc.transfer.verifyDevice", "true");
        await armed();
        await fire(CONNECTED);
        await click("nfc-transfer-code-ko");
        expect(calls.confirmCode).toHaveBeenCalledWith({ sessionId: "aa11", same: false });
        await fire({ type: "cancelled", role: "send", byPeer: false });
        expect(view()).toBe("cancelled");
        expect(text()).toContain(fr["nfc_transfer.cancelled.self"]);
        calls.armSend.mockClear();
        await click("nfc-transfer-again");
        expect(calls.armSend).toHaveBeenCalledWith(expect.objectContaining({ sendId: "5e11" }));
    });

    it("a « Différent » that a takeover made void is not this user's cancel", async () => {
        localStorage.setItem("options.nfc.transfer.verifyDevice", "true");
        await armed();
        await fire(CONNECTED);
        await click("nfc-transfer-code-ko");
        // The plugin had already given the session to another receiver: the answer changed nothing.
        await fire({ ...CONNECTED, sessionId: "cc33", peerName: "Autre Exemple", code: "5555" } as TransferEvent);
        expect(view()).toBe("connected");
        expect(el("nfc-transfer-code-ko")).not.toBeNull();
        // A later takeover of that session goes back to waiting, like every takeover.
        await fire({ type: "cancelled", role: "send", byPeer: false });
        expect(view()).toBe("armed");
    });

    it("shows the progress, its rate and the time left", async () => {
        const now = vi.spyOn(Date, "now").mockReturnValue(10_000);
        await armed();
        await fire(CONNECTED);
        now.mockReturnValue(11_000);
        await fire({ type: "progress", role: "send", done: 10_000, total: 100_000, link: "nfc" });
        now.mockReturnValue(12_000);
        await fire({ type: "progress", role: "send", done: 20_000, total: 100_000, link: "nfc" });
        expect(view()).toBe("sending");
        const bar = host.querySelector<HTMLElement>("[role='progressbar']")!;
        expect(bar.getAttribute("aria-valuenow")).toBe("20");
        expect(text()).toContain(formatBytes(20_000, "fr") + " / " + formatBytes(100_000, "fr"));
        expect(text()).toContain(formatBytes(10_000, "fr") + "/s");
        expect(text()).toContain("reste 8 s");
        expect(text()).toContain(fr["nfc_transfer.keep_together"]);
        expect(el("nfc-transfer-cancel")).not.toBeNull();
    });

    it("says the phones parted", async () => {
        await armed();
        await fire(CONNECTED);
        await fire({ type: "progress", role: "send", done: 100, total: 1000, link: "nfc" });
        await fire({ type: "waiting", role: "send", reason: "link_lost" });
        expect(view()).toBe("link_lost");
        expect(text()).toContain(fr["nfc_transfer.send.link_lost"]);
        await fire({ ...CONNECTED, resumed: true } as TransferEvent);
        expect(view()).toBe("sending");
    });

    it("claims no progress while the receiver is away, its screen still held", async () => {
        const now = vi.spyOn(Date, "now").mockReturnValue(10_000);
        await armed();
        await fire(CONNECTED);
        now.mockReturnValue(11_000);
        await fire({ type: "progress", role: "send", done: 10_000, total: 100_000, link: "nfc" });
        now.mockReturnValue(12_000);
        await fire({ type: "progress", role: "send", done: 20_000, total: 100_000, link: "nfc" });
        expect(text()).toContain(formatBytes(10_000, "fr") + "/s");
        // A receiver whose screen went off reads no more: the field goes, and the contact with it.
        await fire({ type: "waiting", role: "send", reason: "link_lost" });
        expect(view()).toBe("link_lost");
        expect(host.querySelector("[role='progressbar']")).toBeNull();
        expect(text()).not.toContain("/s");
        expect(text()).not.toContain(fr["nfc_transfer.keep_together"]);
        expect(root().querySelector("[role='status']")!.textContent).toBe(fr["nfc_transfer.send.link_lost"]);
        expect(text()).toContain(formatBytes(20_000, "fr") + " / " + formatBytes(100_000, "fr"));
        expect(awake).toEqual(["isEnabled", "setEnabled(true)"]);
        now.mockRestore();
    });

    it("says the receiver refused, and can send again", async () => {
        await armed();
        await fire(CONNECTED);
        await fire({ type: "refused", role: "send" });
        expect(view()).toBe("refused");
        expect(text()).toContain("Téléphone Exemple a refusé le fichier.");
        calls.armSend.mockClear();
        await click("nfc-transfer-again");
        expect(calls.armSend).toHaveBeenCalledWith(expect.objectContaining({ sendId: "5e11" }));
        expect(view()).toBe("armed");
    });

    it("says the file was sent; « Envoyer à un autre téléphone » arms the same file again", async () => {
        await armed();
        await fire(CONNECTED);
        await fire({ type: "progress", role: "send", done: FILE.size, total: FILE.size, link: "nfc" });
        await fire({ type: "done", role: "send", name: FILE.name, mime: FILE.mime, uri: null });
        expect(view()).toBe("done");
        expect(text()).toContain("Envoyé à Téléphone Exemple.");
        expect(el("nfc-transfer-again")!.textContent).toContain(fr["nfc_transfer.send.again"]);
        calls.armSend.mockClear();
        await click("nfc-transfer-again");
        expect(calls.armSend).toHaveBeenCalledWith({ sendId: "5e11", verifyDevice: false, deviceName: "", wifiDirect: false });
        expect(view()).toBe("armed");
    });

    it("choosing another file stops the sender of the one shown before preparing it", async () => {
        const order: string[] = [];
        installPlugin({
            cancelSend: vi.fn(async () => { order.push("cancelSend"); }),
            prepareSend: vi.fn(async (o: { uri: string }) => { order.push("prepareSend " + o.uri); return FILE; }),
        });
        await armed();
        await fire(CONNECTED);
        await fire({ type: "done", role: "send", name: FILE.name, mime: FILE.mime, uri: null });
        order.length = 0;
        await click("nfc-transfer-pick");
        expect(order).toEqual(["cancelSend", "prepareSend content://picker/doc/9"]);
        expect(view()).toBe("ready");
    });

    it("a picker closed without a choice keeps the file shown", async () => {
        installPlugin({ pickFile: vi.fn(async () => ({ cancelled: true })) });
        await armed();
        await fire(CONNECTED);
        await fire({ type: "refused", role: "send" });
        await click("nfc-transfer-pick");
        expect(calls.cancelSend).not.toHaveBeenCalled();
        expect(el("nfc-transfer-again")).not.toBeNull();
    });

    it("says the other phone cancelled", async () => {
        await armed();
        await fire(CONNECTED);
        await fire({ type: "cancelled", role: "send", byPeer: true });
        expect(view()).toBe("cancelled");
        expect(text()).toContain(fr["nfc_transfer.cancelled.peer"]);
        expect(el("nfc-transfer-again")).not.toBeNull();
    });

    it("a session taken over by another receiver goes back to waiting for the new one", async () => {
        await armed();
        await fire(CONNECTED);
        await fire({ type: "cancelled", role: "send", byPeer: false });
        expect(view()).toBe("armed");
        await fire({ ...CONNECTED, sessionId: "cc33", peerName: "Autre Exemple" } as TransferEvent);
        expect(view()).toBe("connected");
        expect(text()).toContain("Envoi à Autre Exemple");
    });

    it("shows a failed session's reason", async () => {
        await armed();
        await fire(CONNECTED);
        await fire({ type: "failed", role: "send", reason: "expired" });
        expect(view()).toBe("failed");
        expect(text()).toContain(fr["nfc_transfer.failure.expired"]);
    });

    it("pause stops new phones in the plugin; resume never arms again", async () => {
        await armed();
        calls.armSend.mockClear();
        // The plugin keeps its sender through the pause and lets it accept again on resume.
        sendState = {
            sessionId: null, state: "armed", reason: null, done: 0, total: FILE.size, peerName: null, code: null,
        };
        app.listeners.get("pause")!();
        app.listeners.get("resume")!();
        await flush();
        expect(calls.getState).toHaveBeenCalled();
        expect(calls.armSend).not.toHaveBeenCalled();
        expect(view()).toBe("armed");
    });

    it("resume after the arming ran out during the pause offers Envoyer, without arming", async () => {
        for (const reason of ["arm_expired", "too_many_attempts"] as const) {
            await armed();
            calls.armSend.mockClear();
            sendState = {
                sessionId: null, state: "waiting", reason, done: 0, total: FILE.size, peerName: null, code: null,
            };
            app.listeners.get("pause")!();
            app.listeners.get("resume")!();
            await flush();
            expect(calls.armSend).not.toHaveBeenCalled();
            expect(view()).toBe("arm_expired");
            expect(text()).toContain(fr[`nfc_transfer.send.${reason}`]);
            await unmountScreen();
        }
    });

    it("resume with the sender gone offers Envoyer, without arming", async () => {
        await armed();
        calls.armSend.mockClear();
        sendState = null;
        app.listeners.get("pause")!();
        app.listeners.get("resume")!();
        await flush();
        expect(calls.armSend).not.toHaveBeenCalled();
        expect(view()).toBe("arm_expired");
        await click("nfc-transfer-arm");
        expect(calls.armSend).toHaveBeenCalledWith(expect.objectContaining({ sendId: "5e11" }));
    });

    it("a session that ended takes no other phone until « Envoyer à un autre téléphone »", async () => {
        await armed();
        await fire(CONNECTED);
        await fire({ type: "done", role: "send", name: FILE.name, mime: FILE.mime, uri: null });
        calls.armSend.mockClear();
        calls.getState.mockClear();
        sendState = null;
        app.listeners.get("pause")!();
        app.listeners.get("resume")!();
        await flush();
        // The done view is no arming: nothing asks the plugin to take a phone.
        expect(calls.armSend).not.toHaveBeenCalled();
        expect(calls.getState).not.toHaveBeenCalled();
        expect(view()).toBe("done");
        await click("nfc-transfer-again");
        expect(calls.armSend).toHaveBeenCalledOnce();
        expect(view()).toBe("armed");
    });

    it("resume does not re-arm a sender the plugin still holds", async () => {
        await armed();
        calls.armSend.mockClear();
        sendState = {
            sessionId: null, state: "armed", reason: null, done: 0, total: FILE.size, peerName: null, code: null,
        };
        app.listeners.get("resume")!();
        await flush();
        expect(calls.armSend).not.toHaveBeenCalled();
        expect(view()).toBe("armed");
    });

    it("resume does not arm a file that was not armed", async () => {
        putSendRequest({ uri: "content://x/1", origin: "picker" });
        await mountScreen();
        app.listeners.get("resume")!();
        await flush();
        expect(calls.armSend).not.toHaveBeenCalled();
        expect(view()).toBe("ready");
    });

    it("arm_expired with no session offers Envoyer again", async () => {
        await armed();
        await fire({ type: "waiting", role: "send", reason: "arm_expired" });
        expect(view()).toBe("arm_expired");
        expect(text()).toContain(fr["nfc_transfer.send.arm_expired"]);
        calls.armSend.mockClear();
        await click("nfc-transfer-arm");
        expect(calls.armSend).toHaveBeenCalledWith(expect.objectContaining({ sendId: "5e11" }));
        expect(view()).toBe("armed");
    });

    it("too_many_attempts with no session offers Envoyer again", async () => {
        await armed();
        await fire({ type: "waiting", role: "send", reason: "too_many_attempts" });
        expect(view()).toBe("arm_expired");
        expect(text()).toContain(fr["nfc_transfer.send.too_many_attempts"]);
        expect(el("nfc-transfer-arm")).not.toBeNull();
    });

    it("arm_expired or too_many_attempts during a session leave the transfer on screen", async () => {
        await armed();
        await fire(CONNECTED);
        await fire({ type: "progress", role: "send", done: 100, total: 1000, link: "nfc" });
        await fire({ type: "waiting", role: "send", reason: "arm_expired" });
        expect(view()).toBe("sending");
        await fire({ type: "waiting", role: "send", reason: "too_many_attempts" });
        expect(view()).toBe("sending");
        expect(el("nfc-transfer-arm")).toBeNull();
    });

    it("resume does not re-arm once the arming expired", async () => {
        await armed();
        await fire({ type: "waiting", role: "send", reason: "arm_expired" });
        calls.armSend.mockClear();
        app.listeners.get("resume")!();
        await flush();
        expect(calls.armSend).not.toHaveBeenCalled();
        expect(view()).toBe("arm_expired");
    });

    it("another receiver during a transfer offers Start over, which restarts", async () => {
        await armed();
        await fire(CONNECTED);
        await fire({ type: "progress", role: "send", done: 100, total: 1000, link: "nfc" });
        await fire({ type: "waiting", role: "send", reason: "other_receiver" });
        expect(view()).toBe("other_receiver");
        expect(text()).toContain(fr["nfc_transfer.send.other_receiver"]);
        expect(el("nfc-transfer-restart")!.textContent).toContain(fr["nfc_transfer.send.restart"]);
        await click("nfc-transfer-restart");
        expect(calls.restartSend).toHaveBeenCalledOnce();
        expect(view()).toBe("armed");
    });

    it("ignores the events of the receiving role and shared files", async () => {
        await armed();
        await fire({ ...CONNECTED, role: "receive" } as TransferEvent);
        await fire({ type: "shared", uri: "content://x/2" });
        expect(view()).toBe("armed");
    });

    it("a share while a file is ready replaces it, the shown file's copy dropped first", async () => {
        putSendRequest({ uri: "content://media/external/audio/media/7", origin: "media" });
        await mountScreen();
        expect(view()).toBe("ready");
        const order: string[] = [];
        calls.cancelSend.mockImplementation(async () => { order.push("cancelSend"); });
        calls.prepareSend.mockImplementation(async (o: { uri: string }) => {
            order.push("prepareSend " + o.uri);
            return { ...FILE, sendId: "5e12", name: "Photo Exemple.jpg", mime: "image/jpeg", kind: "image" };
        });
        putSendRequest({ uri: "content://com.example.gallery.provider/item/12", origin: "share" });
        await flush();
        expect(order).toEqual(["cancelSend", "prepareSend content://com.example.gallery.provider/item/12"]);
        expect(view()).toBe("ready");
        expect(el("nfc-transfer-share-ask")).toBeNull();
        expect(el("nfc-transfer-file")!.textContent).toContain("Photo Exemple.jpg");
        expect(takeSendRequest()).toBeNull();
    });

    it("a share while armed or during a session asks first and changes nothing until answered", async () => {
        await armed();
        putSendRequest({ uri: "content://other.example/x", origin: "share" });
        await flush();
        expect(view()).toBe("armed");
        expect(calls.cancelSend).not.toHaveBeenCalled();
        expect(calls.prepareSend).toHaveBeenCalledOnce();
        expect(el("nfc-transfer-share-ask")!.textContent).toContain(FILE.name);
        await fire(CONNECTED);
        putSendRequest({ uri: "content://other.example/y", origin: "share" });
        await flush();
        expect(view()).toBe("connected");
        expect(calls.cancelSend).not.toHaveBeenCalled();
        expect(calls.prepareSend).toHaveBeenCalledOnce();
        await click("nfc-transfer-share-keep");
        expect(el("nfc-transfer-share-ask")).toBeNull();
        expect(view()).toBe("connected");
        expect(calls.cancelSend).not.toHaveBeenCalled();
        expect(calls.prepareSend).toHaveBeenCalledOnce();
    });

    it("a share during a session, once replaced by the user, ends it as this user's cancel", async () => {
        await armed();
        await fire(CONNECTED);
        let between = "";
        calls.cancelSend.mockImplementation(async () => {
            // The plugin reports the cancel before the call resolves; the screen may render in between.
            listener!({ type: "cancelled", role: "send", byPeer: false });
            await flush();
            between = view()!;
        });
        putSendRequest({ uri: "content://com.example.gallery.provider/item/12", origin: "share" });
        await flush();
        expect(calls.cancelSend).not.toHaveBeenCalled();
        await click("nfc-transfer-share-replace");
        await flush();
        expect(calls.cancelSend).toHaveBeenCalledOnce();
        // This user's cancel, not a takeover that would show the screen waiting for a phone.
        expect(between).toBe("cancelled");
        expect(calls.prepareSend).toHaveBeenLastCalledWith({ uri: "content://com.example.gallery.provider/item/12", threshold: 1_048_576, origin: "share" });
        expect(view()).toBe("ready");
        expect(el("nfc-transfer-share-ask")).toBeNull();
        // Armed again, a takeover's cancel is no longer read as this user's.
        await click("nfc-transfer-arm");
        await fire(CONNECTED);
        await fire({ type: "cancelled", role: "send", byPeer: false });
        expect(view()).toBe("armed");
    });

    it("a copy cut by a newer request is ignored, whenever it answers", async () => {
        const answers: Array<{ resolve: (f: PreparedFile) => void; reject: (e: unknown) => void }> = [];
        calls.prepareSend.mockImplementation(() => new Promise<PreparedFile>((resolve, reject) => {
            answers.push({ resolve, reject });
        }));
        putSendRequest({ uri: "content://media/external/audio/media/7", origin: "media" });
        await mountScreen();
        expect(view()).toBe("preparing");
        putSendRequest({ uri: "content://com.example.gallery.provider/item/12", origin: "share" });
        await flush();
        expect(calls.prepareSend).toHaveBeenCalledTimes(2);
        answers[1].resolve({ ...FILE, sendId: "5e12", name: "Photo Exemple.jpg", mime: "image/jpeg", kind: "image" });
        await flush();
        // The first copy, cut by the plugin, answers last.
        answers[0].reject({ code: "read_failed" });
        await flush();
        expect(view()).toBe("ready");
        expect(el("nfc-transfer-file")!.textContent).toContain("Photo Exemple.jpg");
        answers[0].resolve(FILE);
        await flush();
        expect(el("nfc-transfer-file")!.textContent).toContain("Photo Exemple.jpg");
        await click("nfc-transfer-arm");
        expect(calls.armSend).toHaveBeenCalledWith(expect.objectContaining({ sendId: "5e12" }));
    });

    it("a share while the screen is empty prepares it", async () => {
        await mountScreen();
        putSendRequest({ uri: "content://com.example.gallery.provider/item/12", origin: "share" });
        await flush();
        expect(calls.cancelSend).not.toHaveBeenCalled();
        expect(calls.prepareSend).toHaveBeenCalledWith({ uri: "content://com.example.gallery.provider/item/12", threshold: 1_048_576, origin: "share" });
        expect(view()).toBe("ready");
    });

    it("a request put while the status is read is the one prepared", async () => {
        let status: (s: TransferStatus) => void = () => undefined;
        installPlugin({ getStatus: vi.fn(() => new Promise<TransferStatus>((r) => { status = r; })) });
        putSendRequest({ uri: "content://media/external/audio/media/7", origin: "media" });
        await mountScreen();
        putSendRequest({ uri: "content://com.example.gallery.provider/item/12", origin: "share" });
        status(STATUS);
        await flush();
        expect(calls.prepareSend).toHaveBeenCalledOnce();
        expect(calls.prepareSend).toHaveBeenCalledWith({ uri: "content://com.example.gallery.provider/item/12", threshold: 1_048_576, origin: "share" });
    });

    it("leaves a request put after it is gone for the next visit", async () => {
        await mountScreen();
        await unmountScreen();
        putSendRequest({ uri: "content://com.example.gallery.provider/item/12", origin: "share" });
        await flush();
        expect(calls.prepareSend).not.toHaveBeenCalled();
        expect(takeSendRequest()).toEqual({ uri: "content://com.example.gallery.provider/item/12", origin: "share" });
    });

    it("cancels the sending, removes its listeners and gives the screen back when left", async () => {
        await armed();
        await unmountScreen();
        expect(calls.cancelSend).toHaveBeenCalledOnce();
        expect(listenerRemoved).toBe(true);
        expect(app.removed).toEqual(expect.arrayContaining(["pause", "resume"]));
        expect(awake[awake.length - 1]).toBe("setEnabled(false)");
    });

    it("has every text in both languages", () => {
        const keys = [
            "heading.nfc_transfer_send", "nfc_transfer.send.pick", "nfc_transfer.send.preparing", "nfc_transfer.send.arm",
            "nfc_transfer.send.approach", "nfc_transfer.send.code_ok", "nfc_transfer.send.code_ko",
            "nfc_transfer.send.peer_deciding", "nfc_transfer.send.done", "nfc_transfer.send.again",
            "nfc_transfer.send.refused", "nfc_transfer.send.link_lost", "nfc_transfer.send.arm_expired",
            "nfc_transfer.send.too_many_attempts", "nfc_transfer.send.other_receiver", "nfc_transfer.send.restart",
            "nfc_transfer.send.connected_to",
        ];
        for (const k of keys) {
            expect(fr[k], k).toBeTruthy();
            expect(en[k], k).toBeTruthy();
        }
    });
});

describe("NFC sending in the transfer history", () => {
    let store: TransferHistoryStore;

    beforeEach(async () => {
        SecureStoragePlugin._store.clear();
        const db = new DatabaseService();
        await db.initialize();
        await addNfcTransferHistoryTable(db);
        envDb = db;
        store = new TransferHistoryStore(db);
        transferJournal.reset();
        transferJournal.use(db);
    });

    afterEach(() => {
        envDb = undefined;
        transferJournal.use(undefined);
        transferJournal.reset();
    });

    /** ev to the app's journal, then to the screen while it listens, as the plugin gives it to both. */
    async function fireAll(ev: TransferEvent): Promise<void> {
        await transferJournal.handle(ev);
        if (listener && !listenerRemoved) listener(ev);
        await flush();
    }

    const rows = async () => {
        await flush();
        return store.list();
    };

    it("writes one row for a file sent, with the link that carried it", async () => {
        await armed();
        await fireAll(CONNECTED);
        await fireAll({ type: "progress", role: "send", done: 4_000, total: FILE.size, link: "wifi" });
        await fireAll({ type: "done", role: "send", name: FILE.name, mime: FILE.mime, uri: null });
        await fireAll({ type: "done", role: "send", name: FILE.name, mime: FILE.mime, uri: null });
        const written = await rows();
        expect(written).toHaveLength(1);
        expect(written[0]).toMatchObject({
            direction: "sent", name: FILE.name, mime: FILE.mime, size: FILE.size, link: "wifi", outcome: "done",
            reason: null, uri: null,
        });
    });

    it("writes a refusal, a failure and a cancel by the other phone, never a takeover", async () => {
        await armed();
        await fireAll(CONNECTED);
        await fireAll({ type: "refused", role: "send" });
        await fireAll({ ...CONNECTED, sessionId: "bb22" } as TransferEvent);
        // A new receiver takes the session over: no end.
        await fireAll({ type: "cancelled", role: "send", byPeer: false, takeover: true });
        await fireAll({ ...CONNECTED, sessionId: "cc33" } as TransferEvent);
        await fireAll({ type: "failed", role: "send", reason: "wifi_failed" });
        await fireAll({ type: "failed", role: "send", reason: "link" });
        await fireAll({ ...CONNECTED, sessionId: "dd44" } as TransferEvent);
        await fireAll({ type: "cancelled", role: "send", byPeer: true });
        const written = await rows();
        expect(written.map((r) => [r.outcome, r.reason]).sort()).toEqual(
            [["cancelled", "peer"], ["failed", "link"], ["refused", null]].sort());
    });

    it("writes nothing for an arming that no phone touched", async () => {
        await armed();
        await click("nfc-transfer-cancel");
        await fireAll({ type: "failed", role: "send", reason: "no_hce" });
        expect(await rows()).toEqual([]);
    });

    it("writes the cancel of a session the user left the screen on", async () => {
        // The plugin tells the receiver, then reports the cancel, to the journal alone once the screen is gone.
        installPlugin({
            cancelSend: vi.fn(async () => {
                void transferJournal.handle({ type: "cancelled", role: "send", byPeer: false, takeover: false });
            }),
        });
        await armed();
        await fireAll(CONNECTED);
        await fireAll({ type: "progress", role: "send", done: 4_000, total: FILE.size, link: "nfc" });
        await unmountScreen();
        expect(calls.cancelSend).toHaveBeenCalled();
        const written = await rows();
        expect(written).toHaveLength(1);
        expect(written[0]).toMatchObject({ direction: "sent", name: FILE.name, outcome: "cancelled", reason: null });
    });
});

