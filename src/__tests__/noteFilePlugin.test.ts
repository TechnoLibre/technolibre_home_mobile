import { describe, it, expect, vi, afterEach } from "vitest";
import { Capacitor } from "@capacitor/core";
import { __clearPluginMocks, __setPluginMock } from "../__mocks__/@capacitor/core";

import { NoteFile, noteFileAvailable } from "../plugins/noteFilePlugin";

describe("NoteFile TS bridge", () => {
    afterEach(() => {
        __clearPluginMocks();
        vi.restoreAllMocks();
    });

    it("is unavailable off Android", () => {
        expect(noteFileAvailable()).toBe(false);
    });

    it("is available on Android", () => {
        vi.spyOn(Capacitor, "getPlatform").mockReturnValue("android");
        expect(noteFileAvailable()).toBe(true);
    });

    it("routes a call to the native plugin named NoteFile", async () => {
        const info = { exists: true, readable: true, name: "VID_20260101120000.mp4" };
        const probe = vi.fn(async () => info);
        __setPluginMock("NoteFile", { probe });

        const answer = await NoteFile.probe({ path: "content://com.example.docs/document/42", light: true });

        expect(answer).toEqual(info);
        expect(probe).toHaveBeenCalledWith({ path: "content://com.example.docs/document/42", light: true });
    });

    it("persisted forwards to the plugin", async () => {
        const persisted = vi.fn(async () => ({ uris: ["content://com.example.docs/document/42"] }));
        __setPluginMock("NoteFile", { persisted });

        const answer = await NoteFile.persisted();

        expect(answer).toEqual({ uris: ["content://com.example.docs/document/42"] });
        expect(persisted).toHaveBeenCalledTimes(1);
    });
});
