/**
 * The writer of the transfer history: one listener of the plugin's
 * "transfer" events, added when the app starts (startTransferJournal), so
 * a transfer that ends once its screen is left still leaves its row. The
 * native sessions outlive their screens: a receive screen left keeps its
 * session for the next contact or a Wi-Fi Direct pump, and a send screen
 * left cancels its sender, whose cancelled event comes afterwards.
 *
 * Each role is followed from its events alone: the session id of
 * "connected" or "offer", the receive offer's name, type and size, the
 * link of the last "progress" or "link". A new session id starts the
 * figures over. The send screen gives the file it arms (armed), which no
 * send event names, and the receive screen its user's refusal (refused),
 * which the plugin reports to the sender only.
 *
 * One row per session, written by its first end: received done (the
 * saved name, type and content URI), refused, failed (but wifi_failed,
 * after which NFC carries on), cancelled (reason « peer » when the other
 * phone cancelled); sent done, refused, failed, cancelled, but a takeover
 * (a new receiver took the session over, which neither user ended). A
 * receive session with no offer seen ends with no row unless done, and a
 * send session with no connected event or no armed file writes none.
 * Each write is told to the onRecorded listeners once it is in the table.
 */

import type { PluginListenerHandle } from "@capacitor/core";
import type { DatabaseService } from "../databaseService";
import {
    NfcTransferPlugin,
    type NfcTransferPluginApi,
    type TransferEvent,
    type TransferLink,
    type TransferRole,
} from "../../plugins/nfcTransferPlugin";
import { recordTransfer, type NewTransferHistoryEntry, type TransferOutcome } from "./transferHistory";

/** What a row says of the file. */
export interface JournalFile {
    name: string;
    mime: string;
    size: number;
}

/** One role's session as its events tell it. */
interface Track {
    sessionId: string | null;
    /** The receive offer, or the send file armed. */
    file: JournalFile | null;
    link: TransferLink;
    /** Bytes of the last progress, for a size no offer gave. */
    total: number;
    /** The session ended, with its row or with none due: a later end of it writes nothing. */
    ended: boolean;
}

function freshTrack(file: JournalFile | null = null): Track {
    return { sessionId: null, file, link: "nfc", total: 0, ended: false };
}

export class TransferJournal {
    private db: DatabaseService | undefined;
    private receive: Track = freshTrack();
    private send: Track = freshTrack();
    private readonly listeners = new Set<() => void>();

    /** The database rows go to; none (the default) writes nothing. */
    use(db: DatabaseService | undefined): void {
        this.db = db;
    }

    /** Both roles start over, the database kept: for tests. */
    reset(): void {
        this.receive = freshTrack();
        this.send = freshTrack();
    }

    /** Calls cb after each row written; returns the call that stops it. */
    onRecorded(cb: () => void): () => void {
        this.listeners.add(cb);
        return () => this.listeners.delete(cb);
    }

    /**
     * The send screen arms file: the next send sessions are of it. A live
     * session goes on (an arming that only lets new sessions in again);
     * after an ended one, the figures start over.
     */
    armed(file: JournalFile): void {
        const copy = { name: file.name, mime: file.mime, size: file.size };
        if (this.send.sessionId !== null && !this.send.ended) this.send.file = copy;
        else this.send = freshTrack(copy);
    }

    /** The receive screen refused the offer of sessionId: one « refused » row, unless another session is followed. */
    refused(sessionId: string): Promise<void> {
        const t = this.receive;
        if (t.sessionId !== sessionId) return Promise.resolve();
        return this.end(t, "receive", "refused", null);
    }

    /** Follows ev; resolves once its row, if any, is written. */
    handle(ev: TransferEvent): Promise<void> {
        if (ev.type === "shared") return Promise.resolve();
        const t = ev.role === "receive" ? this.receive : this.send;
        switch (ev.type) {
            case "connected":
                this.follow(ev.role, ev.sessionId);
                break;
            case "offer":
                this.follow("receive", ev.sessionId);
                this.receive.file = { name: ev.name, mime: ev.mime, size: ev.size };
                break;
            case "progress":
                t.link = ev.link;
                t.total = ev.total;
                break;
            case "link":
                t.link = ev.link;
                break;
            case "done":
                return this.end(t, ev.role, "done", null, ev.role === "receive"
                    ? { name: ev.name, mime: ev.mime, uri: ev.uri }
                    : undefined);
            case "refused":
                return this.end(t, "send", "refused", null);
            case "failed":
                if (ev.reason === "wifi_failed") break;
                return this.end(t, ev.role, "failed", ev.reason);
            case "cancelled":
                if (ev.role === "send" && ev.takeover === true) {
                    // The session is gone, not ended by either user: the next connected opens another.
                    this.send = freshTrack(this.send.file);
                    break;
                }
                return this.end(t, ev.role, "cancelled", ev.byPeer ? "peer" : null);
            default:
                break;
        }
        return Promise.resolve();
    }

    /** Session sessionId of role: the same one goes on, another starts the figures over (a send keeps its file). */
    private follow(role: TransferRole, sessionId: string): void {
        if (role === "receive") {
            if (this.receive.sessionId !== sessionId) this.receive = freshTrack();
            this.receive.sessionId = sessionId;
        } else {
            if (this.send.sessionId !== sessionId) this.send = freshTrack(this.send.file);
            this.send.sessionId = sessionId;
        }
    }

    /** Writes t's row once, see the module comment. */
    private async end(
        t: Track,
        role: TransferRole,
        outcome: TransferOutcome,
        reason: string | null,
        saved?: { name: string; mime: string; uri: string | null },
    ): Promise<void> {
        if (t.ended) return;
        const file = t.file;
        const writes = role === "send" ? t.sessionId !== null && !!file : !!file || !!saved;
        // A session ends once, row or not; an end with no session known ends nothing but its row.
        if (writes || t.sessionId !== null) t.ended = true;
        if (!writes) return;
        const entry: NewTransferHistoryEntry = {
            direction: role === "receive" ? "received" : "sent",
            name: saved?.name ?? file?.name ?? "",
            mime: saved?.mime ?? file?.mime ?? "",
            size: file?.size ?? t.total,
            link: t.link,
            outcome,
            reason,
            uri: saved?.uri ?? null,
        };
        if (!this.db) return;
        await recordTransfer(this.db, entry);
        for (const cb of [...this.listeners]) {
            try {
                cb();
            } catch (e) {
                console.warn("[nfc-transfer] history listener failed:", e instanceof Error ? e.name : typeof e);
            }
        }
    }
}

/** The app's one journal: the screens tell it what no event says. */
export const transferJournal = new TransferJournal();

/**
 * Writes the history of every transfer of the app's life through db, from
 * the plugin's "transfer" events. Called once, when the app starts.
 */
export function startTransferJournal(
    db: DatabaseService,
    plugin: Pick<NfcTransferPluginApi, "addListener"> = NfcTransferPlugin,
): Promise<PluginListenerHandle> {
    transferJournal.use(db);
    return plugin.addListener("transfer", (ev) => void transferJournal.handle(ev));
}
