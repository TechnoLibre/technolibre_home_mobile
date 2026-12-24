import { beforeEach, describe, expect, it } from "vitest";
import { nativeUri, putSendRequest, takeSendRequest } from "../services/nfcTransfer/sendRequest";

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
