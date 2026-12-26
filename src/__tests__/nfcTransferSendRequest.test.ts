import { beforeEach, describe, expect, it, vi } from "vitest";
import { nativeUri, putSendRequest, takeSendRequest, watchSendRequests } from "../services/nfcTransfer/sendRequest";

describe("NFC send request hand-off", () => {
    beforeEach(() => {
        takeSendRequest();
    });

    it("is taken once", () => {
        putSendRequest({ uri: "content://media/external/audio/media/7", origin: "media" });
        expect(takeSendRequest()).toEqual({ uri: "content://media/external/audio/media/7", origin: "media" });
        expect(takeSendRequest()).toBeNull();
    });

    it("keeps only the last request put", () => {
        putSendRequest({ uri: "file:///data/a.jpg", origin: "note" });
        putSendRequest({ uri: "content://x/2", origin: "share" });
        expect(takeSendRequest()).toEqual({ uri: "content://x/2", origin: "share" });
    });

    it("tells each watcher of every request put, until it stops watching", () => {
        const seen: string[] = [];
        const stop = watchSendRequests(() => seen.push(takeSendRequest()?.uri ?? "none"));
        putSendRequest({ uri: "content://x/1", origin: "share" });
        putSendRequest({ uri: "content://x/2", origin: "media" });
        stop();
        putSendRequest({ uri: "content://x/3", origin: "share" });
        expect(seen).toEqual(["content://x/1", "content://x/2"]);
        expect(takeSendRequest()).toEqual({ uri: "content://x/3", origin: "share" });
    });

    it("keeps the request when a watcher throws, and still tells the others", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const seen: string[] = [];
        const stopA = watchSendRequests(() => { throw new Error("watcher"); });
        const stopB = watchSendRequests(() => seen.push("b"));
        putSendRequest({ uri: "content://x/1", origin: "share" });
        stopA();
        stopB();
        expect(seen).toEqual(["b"]);
        expect(warn).toHaveBeenCalled();
        expect(takeSendRequest()).toEqual({ uri: "content://x/1", origin: "share" });
        warn.mockRestore();
    });

    it("answers null with no request", () => {
        expect(takeSendRequest()).toBeNull();
    });
});

describe("nativeUri", () => {
    it("turns a web view URL of a native file into a file URI", () => {
        expect(nativeUri("http://localhost/_capacitor_file_/data/user/0/app/files/photo.jpg"))
            .toBe("file:///data/user/0/app/files/photo.jpg");
        expect(nativeUri("https://localhost/_capacitor_file_/storage/emulated/0/Music/a%20b.mp3"))
            .toBe("file:///storage/emulated/0/Music/a%20b.mp3");
    });

    it("turns a web view path of a native file into a file URI", () => {
        expect(nativeUri("/_capacitor_file_/data/user/0/app/files/photo.jpg"))
            .toBe("file:///data/user/0/app/files/photo.jpg");
    });

    it("keeps file, content and absolute paths as they are", () => {
        expect(nativeUri("file:///data/user/0/app/files/a.jpg")).toBe("file:///data/user/0/app/files/a.jpg");
        expect(nativeUri("content://media/external/images/media/12")).toBe("content://media/external/images/media/12");
        expect(nativeUri("/storage/emulated/0/Pictures/a.jpg")).toBe("/storage/emulated/0/Pictures/a.jpg");
    });

    it("answers null for a relative path, another web URL or nothing", () => {
        expect(nativeUri("recordings/a.m4a")).toBeNull();
        expect(nativeUri("https://example.com/a.jpg")).toBeNull();
        expect(nativeUri("http://localhost/_capacitor_file_")).toBeNull();
        expect(nativeUri("")).toBeNull();
    });
});
