import { describe, it, expect, vi } from "vitest";
import { NoteEntrySubservice } from "../services/note/noteEntrySubservice";
import {
    fileRefFromPicked,
    fileState,
    formatDuration,
    isFileGone,
    mimeFamily,
    odooState,
    photoExists,
    pickKindOf,
    playsInApp,
    probeFileEntries,
    relinkFromPicker,
    relinkParams,
    setAppFilePath,
} from "../services/note/noteFileEntry";

const picked = {
    uri: "content://com.example.docs/document/42",
    name: "VID_20260101120000.mp4",
    mimeType: "video/mp4",
    size: 1_600_000_000,
    lastModified: 1,
    persisted: true,
};
const now = new Date("2026-01-02T03:04:05.000Z");
const svc = new NoteEntrySubservice({ getNewId: () => "id-1" } as any);

describe("note file entries", () => {
    it("makes a linked gallery video from a picked video", () => {
        expect(svc.getNewLinkedEntry("video", picked, now)).toMatchObject({
            type: "video",
            params: {
                path: picked.uri,
                linked: true,
                source: "gallery",
                name: picked.name,
                mimeType: "video/mp4",
                size: 1_600_000_000,
                addedAt: "2026-01-02T03:04:05.000Z",
            },
        });
    });

    it("makes a gallery photo from an image and a file entry from any", () => {
        expect(svc.getNewLinkedEntry("image", picked, now)).toMatchObject({
            type: "photo",
            params: { path: picked.uri, source: "gallery", linked: true },
        });
        expect(svc.getNewLinkedEntry("any", picked, now)).toMatchObject({
            type: "file",
            params: { path: picked.uri, name: picked.name, mimeType: "video/mp4" },
        });
    });

    it("makes empty entries", () => {
        expect(svc.getNewFileEntry().params).toEqual({
            path: "",
            name: "",
            mimeType: "application/octet-stream",
        });
        expect(svc.getNewVideoEntry("gallery").params).toMatchObject({ source: "gallery" });
        expect(svc.getNewVideoEntry().params).toMatchObject({ source: "camera" });
    });

    it("maps an entry type to its picker kind", () => {
        expect(pickKindOf({ id: "a", type: "photo", params: { path: "" } })).toBe("image");
        expect(pickKindOf({ id: "a", type: "video", params: { path: "" } })).toBe("video");
        expect(
            pickKindOf({ id: "a", type: "file", params: { path: "", name: "", mimeType: "" } }),
        ).toBe("any");
    });

    it("relink keeps transcription, drops copiedAt, originalUri and thumbnailPath", () => {
        const p = relinkParams(
            {
                path: "file:///x/notes/n/e-a.mp4",
                copiedAt: "t",
                originalUri: "content://old",
                thumbnailPath: "file:///x/thumb_e.jpg",
                transcription: "bonjour",
            } as any,
            picked,
            now,
            "video",
        );
        expect(p).toMatchObject({
            path: picked.uri,
            linked: true,
            name: picked.name,
            size: picked.size,
            transcription: "bonjour",
        });
        expect(p.copiedAt).toBeUndefined();
        expect(p.originalUri).toBeUndefined();
        expect((p as any).thumbnailPath).toBeUndefined();
    });

    it("a relinked video records when its thumbnail was written", async () => {
        const video = () => ({
            id: "v",
            type: "video" as const,
            params: { path: "content://com.example.docs/document/7", linked: true, source: "gallery" as const, thumbnailVersion: 1 },
        });
        const deps = (thumb: string | undefined) => ({
            pick: vi.fn(async () => picked),
            newEntry: vi.fn(),
            thumbnail: vi.fn(async () => thumb),
            alert: vi.fn(async () => {}),
            confirm: vi.fn(async () => false),
            copyNow: vi.fn(async () => null),
            save: vi.fn(async () => {}),
        });
        const withThumb = { id: "n", title: "", done: false, archived: false, pinned: false, tags: [], entries: [video()] };
        await relinkFromPicker(() => withThumb, "v", deps("file:///storage/x/files/thumb_v.jpg"), now);
        expect((withThumb.entries[0].params as any).thumbnailVersion).toBe(now.getTime());

        const without = { id: "n", title: "", done: false, archived: false, pinned: false, tags: [], entries: [video()] };
        await relinkFromPicker(() => without, "v", deps(undefined), now);
        expect(without.entries[0].params).not.toHaveProperty("thumbnailVersion");
        expect(without.entries[0].params).not.toHaveProperty("thumbnailPath");
    });

    it("reads the probe state", () => {
        expect(fileState(undefined)).toBe("unknown");
        expect(fileState({ exists: false, readable: false })).toBe("missing");
        expect(fileState({ exists: true, readable: false })).toBe("denied");
        expect(fileState({ exists: true, readable: true })).toBe("ok");
    });

    it("probes file entries with a path, a rejection leaving the entry out", async () => {
        const entries = [
            { id: "p", type: "photo", params: { path: "a" } },
            { id: "v", type: "video", params: { path: "" } },
            { id: "f", type: "file", params: { path: "boom", name: "x", mimeType: "x" } },
            { id: "t", type: "text", params: { text: "", readonly: false } },
        ] as any;
        const probe = async (path: string) => {
            if (path === "boom") throw new Error("unimplemented");
            return { exists: true, readable: true };
        };
        expect(await probeFileEntries(entries, probe)).toEqual({
            p: { exists: true, readable: true },
        });
    });

    it("a probe throwing synchronously leaves only its entry out", async () => {
        const entries = [
            { id: "a", type: "photo", params: { path: "a" } },
            { id: "b", type: "photo", params: { path: "boom" } },
        ] as any;
        const probe = ((path: string) => {
            if (path === "boom") throw new Error("sync");
            return Promise.resolve({ exists: true, readable: true });
        }) as any;
        expect(await probeFileEntries(entries, probe)).toEqual({
            a: { exists: true, readable: true },
        });
    });

    it("relink makes a camera photo or video a picked one, and leaves a file without a source", () => {
        for (const type of ["photo", "video"] as const) {
            expect(relinkParams({ path: "file:///x/IMG_1.jpg", source: "camera" } as any, picked, now, type))
                .toMatchObject({ source: "gallery", linked: true });
            // A legacy entry without a source counts as a camera one
            expect(relinkParams({ path: "file:///x/IMG_1.jpg" } as any, picked, now, type)).toMatchObject({ source: "gallery" });
        }
        expect(relinkParams({ path: "x" } as any, picked, now, "file")).not.toHaveProperty("source");
    });

    it("an app file's path drops the linked file's description, keeping the rest", () => {
        const params: any = {
            path: "content://com.example.docs/document/42",
            linked: true,
            name: "VID_20260101120000.mp4",
            mimeType: "video/mp4",
            size: 2048,
            addedAt: "2026-01-01T00:00:00.000Z",
            copiedAt: "2026-01-01T00:00:00.000Z",
            originalUri: "content://com.example.docs/document/41",
            source: "gallery",
            transcription: "bonjour",
        };
        setAppFilePath(params, "file:///storage/x/files/VID_20260101120001.mp4");
        expect(params).toEqual({ path: "file:///storage/x/files/VID_20260101120001.mp4", source: "gallery", transcription: "bonjour" });
    });

    it("omits and drops the size when the picked size is unknown", () => {
        const noSize = { ...picked, size: null };
        expect(fileRefFromPicked(noSize, now)).not.toHaveProperty("size");
        const p = relinkParams({ path: "x", size: 5 } as any, noSize, now, "file");
        expect(p).not.toHaveProperty("size");
        expect(p.path).toBe(picked.uri);
    });

    it("groups MIME types", () => {
        expect(mimeFamily("application/pdf")).toBe("pdf");
        expect(mimeFamily("image/heic")).toBe("image");
        expect(mimeFamily("application/zip")).toBe("archive");
        expect(mimeFamily(undefined)).toBe("other");
    });

    it("plays a linked video in the app only up to 2^31-1 bytes", () => {
        expect(playsInApp({ path: "x" } as any)).toBe(true);
        expect(playsInApp({ path: "c", linked: true, size: 2 ** 31 - 1 } as any)).toBe(true);
        // The probed size wins over the size remembered at pick time
        expect(
            playsInApp({ path: "c", linked: true, size: 1 } as any, { exists: true, readable: true, size: 2 ** 31 }),
        ).toBe(false);
    });

    it("only a file found gone or with its access removed is gone", () => {
        expect(isFileGone(undefined)).toBe(false);
        expect(isFileGone({ exists: true, readable: true })).toBe(false);
        expect(isFileGone({ exists: false, readable: false })).toBe(true);
        expect(isFileGone({ exists: true, readable: false })).toBe(true);
    });

    it("a photo is kept unless the probe finds its file missing", async () => {
        const answer = (info: any) => photoExists(async () => info);
        expect(await answer({ exists: false, readable: false })("p")).toBe(false);
        expect(await answer({ exists: true, readable: true })("p")).toBe(true);
        expect(await answer({ exists: true, readable: false })("p")).toBe(true);
        expect(await photoExists(() => Promise.reject(new Error("x")))("p")).toBe(true);
        expect(
            await photoExists(() => {
                throw new Error("sync");
            })("p"),
        ).toBe(true);
    });
});

describe("entry information", () => {
    it("formats a duration in seconds, minutes, hours", () => {
        expect(formatDuration(45_000)).toBe("45 s");
        expect(formatDuration(708_000)).toBe("11 min 48 s");
        expect(formatDuration(3_720_000)).toBe("1 h 02 min");
        expect(formatDuration(0)).toBe("0 s");
    });

    it("reads the Odoo state of an entry from the note's links", () => {
        const link = (params: Record<string, any>) => ({ id: "l", params }) as any;
        expect(odooState("e1", [link({ attachmentsSkipped: { e1: 1_632_000_000 } })])).toBe("too_big");
        expect(odooState("e1", [link({ attachmentsSkipped: { e1: "missing" } })])).toBe("missing");
        expect(odooState("e1", [link({}), link({ attachments: { e1: { id: 7, path: "x" } } })])).toBe("sent");
        expect(odooState("e1", [link({ attachments: { e2: { id: 7, path: "x" } } })])).toBe("none");
        expect(odooState("e1", [])).toBe("none");
    });
});
