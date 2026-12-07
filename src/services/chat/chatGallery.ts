import { messageKeyOf, type ChatAttachment, type ChatMessage } from "../../models/chat";
import { onItsWay } from "./chatAttachmentCache";

/**
 * « Pièces jointes » of a conversation as a gallery: its files grouped by
 * type, from the attachment rows of the phone and the pages of the
 * server's /discuss/channel/attachments route (Odoo 18 Discuss's own
 * attachment panel), newest first.
 */

/** Attachments one server page asks for, as Odoo's attachment panel. */
export const GALLERY_PAGE = 30;

/** The groups of the gallery, in the order its filters show them. */
export type GalleryKind = "photo" | "video" | "audio" | "document";
export const GALLERY_KINDS: readonly GalleryKind[] = ["photo", "video", "audio", "document"];

/** A filter of the gallery: one group, or every file. */
export type GalleryFilter = GalleryKind | "all";

/**
 * The group of a file by its type: any image/* is a photo, video/* a
 * video, a voice message or audio/* an audio file, anything else a
 * document.
 */
export function galleryKind(a: { mimetype: string; voice: boolean }): GalleryKind {
    const type = (a.mimetype || "").toLowerCase();
    if (type.startsWith("image/")) return "photo";
    if (type.startsWith("video/")) return "video";
    if (a.voice || type.startsWith("audio/")) return "audio";
    return "document";
}

/** The message the server names for one of its attachments, from a page: its id, date and author. */
export interface GalleryLink {
    attachmentId: number;
    messageId: number;
    date: string;
    authorPartnerId: number | null;
}

/** The message a file goes to: a server message, or a post still queued by its client uuid. */
export interface GalleryTarget {
    messageId: number | null;
    clientUuid: string | null;
}

/** One file of the gallery. */
export interface GalleryItem {
    /** The key ThreadAttachments names the file by: `a<attachmentId>`, or `l<localUuid>` while on its way. */
    key: string;
    att: ChatAttachment;
    kind: GalleryKind;
    /** Its message, null when none is known (« Aller au message » is then not offered). */
    target: GalleryTarget | null;
    /** Its message's date (Odoo's UTC "YYYY-MM-DD HH:MM:SS"), null when unknown. */
    date: string | null;
    authorPartnerId: number | null;
}

/** One server page as the gallery takes it. */
export interface GalleryPage {
    /** The messages the server names for the page's files. */
    links: GalleryLink[];
    /** A full page came: older files may follow. */
    more: boolean;
    /** The lowest attachment id of the page, where the next one starts; null for an empty page. */
    oldestId: number | null;
    /** The page never reached the server: only the phone's files are shown. */
    offline: boolean;
}

/** The ThreadAttachments key of a row, as the thread keys its files. */
export const galleryKey = (a: ChatAttachment): string => (onItsWay(a) ? "l" + a.localUuid : "a" + a.attachmentId);

/**
 * The gallery of one conversation from its attachment rows: a draft's
 * file, a refused one, a file of a record's reply and a file of a failed
 * post are left out, as is a server row the phone also holds as a file on
 * its way (the same upload). A file's message is the cached one (its date
 * and author), else the one a server page named (`links`); a server row
 * whose message is neither keeps its message id, without date. Newest
 * message first, an unknown date last, then the highest attachment id;
 * the files of one message keep their order.
 */
export function galleryItems(
    rows: ChatAttachment[],
    messages: ChatMessage[],
    links: ReadonlyMap<number, GalleryLink>,
): GalleryItem[] {
    const byKey = new Map(messages.map((m) => [messageKeyOf(m), m]));
    const onTheirWay = new Set(rows.filter((a) => onItsWay(a) && a.attachmentId !== null).map((a) => a.attachmentId));
    const out: GalleryItem[] = [];
    for (const a of rows) {
        if (a.threadModel || a.state === "draft" || a.state === "refused") continue;
        let target: GalleryTarget | null = null;
        let date: string | null = null;
        let author: number | null = null;
        if (onItsWay(a)) {
            const m = a.postClientUuid ? byKey.get("u" + a.postClientUuid) : undefined;
            if (!m || m.status === "failed") continue;
            target = { messageId: null, clientUuid: a.postClientUuid };
            date = m.date;
            author = m.authorPartnerId;
        } else {
            if (onTheirWay.has(a.attachmentId)) continue;
            const link = links.get(a.attachmentId!);
            const messageId = a.messageId ?? link?.messageId ?? null;
            const m = messageId !== null ? byKey.get("m" + messageId) : undefined;
            if (m?.status === "failed") continue;
            if (messageId !== null) target = { messageId, clientUuid: null };
            date = m?.date ?? link?.date ?? null;
            author = m ? m.authorPartnerId : link?.authorPartnerId ?? null;
        }
        out.push({ key: galleryKey(a), att: a, kind: galleryKind(a), target, date, authorPartnerId: author });
    }
    return out.sort((x, y) => {
        if (x.date !== y.date) {
            if (x.date === null) return 1;
            if (y.date === null) return -1;
            return x.date < y.date ? 1 : -1;
        }
        if (x.target && y.target && x.target.messageId === y.target.messageId && x.target.clientUuid === y.target.clientUuid) {
            return x.att.seq - y.att.seq;
        }
        return (y.att.attachmentId ?? Infinity) - (x.att.attachmentId ?? Infinity);
    });
}

/** The items of one filter, in order: every item for « all ». */
export function filtered(items: GalleryItem[], filter: GalleryFilter): GalleryItem[] {
    return filter === "all" ? items : items.filter((i) => i.kind === filter);
}

/** How many items each group holds. */
export function kindCounts(items: GalleryItem[]): Record<GalleryKind, number> {
    const counts: Record<GalleryKind, number> = { photo: 0, video: 0, audio: 0, document: 0 };
    for (const i of items) counts[i.kind] += 1;
    return counts;
}
