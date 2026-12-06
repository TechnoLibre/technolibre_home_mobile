import { describe, expect, it } from "vitest";

import type { ChatAttachment, ChatMessage } from "../models/chat";
import { filtered, galleryItems, galleryKind, kindCounts, type GalleryLink } from "../services/chat/chatGallery";

const row = (id: number | null, p: Partial<ChatAttachment> = {}): ChatAttachment => ({
    configId: "a", channelId: 5, messageId: null, attachmentId: id, localUuid: null, postClientUuid: null, seq: 0,
    name: "f" + id, mimetype: "image/jpeg", size: 10, checksum: null, voice: false, thumbPath: null, thumbBytes: 0,
    originalPath: null, originalBytes: 0, state: "posted", error: null, lastOpenedAt: null, createdAt: "2026-10-26T10:00:00Z",
    ...p,
});

const msg = (id: number | null, p: Partial<ChatMessage> = {}): ChatMessage => ({
    configId: "a", channelId: 5, messageId: id, clientUuid: id === null ? "q1" : null, authorPartnerId: 7, body: "",
    date: "2026-10-26 10:00:00", messageType: "comment", status: "sent", ...p,
} as ChatMessage);

const link = (attachmentId: number, messageId: number, date: string, author: number | null = 8): GalleryLink =>
    ({ attachmentId, messageId, date, authorPartnerId: author });

describe("galleryKind", () => {
    it("groups a file by its type", () => {
        expect(galleryKind({ mimetype: "image/png", voice: false })).toBe("photo");
        // An image the web view does not show is still a photo
        expect(galleryKind({ mimetype: "image/heic", voice: false })).toBe("photo");
        expect(galleryKind({ mimetype: "VIDEO/MP4", voice: false })).toBe("video");
        expect(galleryKind({ mimetype: "audio/ogg", voice: false })).toBe("audio");
        expect(galleryKind({ mimetype: "", voice: true })).toBe("audio");
        expect(galleryKind({ mimetype: "application/pdf", voice: false })).toBe("document");
        expect(galleryKind({ mimetype: "", voice: false })).toBe("document");
    });
});

describe("galleryItems", () => {
    it("leaves out drafts, refused files, a record's reply, a failed post and a server copy of a file on its way", () => {
        const rows = [
            row(1, { messageId: 10 }),
            row(2, { messageId: 10, state: "draft" }),
            row(null, { localUuid: "u3", state: "refused", postClientUuid: "q1" }),
            row(4, { messageId: 11, threadModel: "project.task" }),
            row(null, { localUuid: "u5", state: "queued", postClientUuid: "q9" }),
            // Uploaded, not posted yet: the phone's row and the server's are one file
            row(6, { localUuid: "u6", state: "uploaded", postClientUuid: "q1" }),
            row(6),
            row(7, { messageId: 12 }),
        ];
        const messages = [msg(10), msg(null, { clientUuid: "q1" }), msg(null, { clientUuid: "q9", status: "failed" }), msg(12, { status: "failed" })];
        expect(galleryItems(rows, messages, new Map()).map((i) => i.key)).toEqual(["lu6", "a1"]);
    });

    it("dates a file by its cached message, else by the server's link; an unknown date goes last", () => {
        const rows = [
            row(1, { messageId: 10, name: "old.pdf", mimetype: "application/pdf" }),
            row(2, { name: "linked.mp4", mimetype: "video/mp4" }),
            row(3, { name: "alone.ogg", mimetype: "audio/ogg" }),
            row(4, { messageId: 13, name: "far.jpg" }),
            row(null, { localUuid: "u5", state: "queued", postClientUuid: "q1", name: "new.jpg" }),
        ];
        const messages = [msg(10, { date: "2026-10-20 08:00:00" }), msg(null, { clientUuid: "q1", date: "2026-10-26 09:00:00", authorPartnerId: 1 })];
        const links = new Map([[2, link(2, 12, "2026-10-22 08:00:00")]]);
        const items = galleryItems(rows, messages, links);
        expect(items.map((i) => [i.key, i.kind, i.date, i.authorPartnerId, i.target])).toEqual([
            ["lu5", "photo", "2026-10-26 09:00:00", 1, { messageId: null, clientUuid: "q1" }],
            ["a2", "video", "2026-10-22 08:00:00", 8, { messageId: 12, clientUuid: null }],
            ["a1", "document", "2026-10-20 08:00:00", 7, { messageId: 10, clientUuid: null }],
            // Linked to a message the phone does not hold: still goes to it, without a date
            ["a4", "photo", null, null, { messageId: 13, clientUuid: null }],
            // No message known: nothing to go to
            ["a3", "audio", null, null, null],
        ]);
    });

    it("keeps the files of one message in their order, and the higher id first across messages of one date", () => {
        const rows = [row(21, { messageId: 10, seq: 1 }), row(20, { messageId: 10, seq: 0 }), row(30, { messageId: 11 })];
        const messages = [msg(10), msg(11)];
        expect(galleryItems(rows, messages, new Map()).map((i) => i.key)).toEqual(["a30", "a20", "a21"]);
    });
});

describe("filters", () => {
    it("keeps one group, or every file, and counts each group", () => {
        const rows = [
            row(1, { messageId: 10 }), row(2, { messageId: 10, mimetype: "video/mp4" }),
            row(3, { messageId: 10, voice: true, mimetype: "audio/mpeg" }), row(4, { messageId: 10, mimetype: "text/plain" }),
            row(5, { messageId: 10, mimetype: "image/png" }),
        ];
        const items = galleryItems(rows, [msg(10)], new Map());
        expect(filtered(items, "all")).toHaveLength(5);
        // One message: its files in pick order
        expect(filtered(items, "photo").map((i) => i.key)).toEqual(["a1", "a5"]);
        expect(filtered(items, "document").map((i) => i.key)).toEqual(["a4"]);
        expect(kindCounts(items)).toEqual({ photo: 2, video: 1, audio: 1, document: 1 });
    });
});
