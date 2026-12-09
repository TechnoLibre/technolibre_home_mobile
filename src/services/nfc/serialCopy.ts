import type { WireRecord } from "./ndef";

/**
 * One serial copy run: the same records written card after card. Cards
 * are counted by UID, so a card left on the reader, or presented again,
 * is reported "already" and counted once. A card whose last write was
 * not read back (a blank card formatted while writing) is also counted
 * among the unverified ones, until a later write of it is read back.
 */
export class SerialCopy {
    readonly records: WireRecord[];
    private readonly seen = new Set<string>();
    private readonly notReadBack = new Set<string>();

    constructor(records: WireRecord[]) {
        this.records = records;
    }

    /** "counted" the first time a UID is written in this run, "already"
     *  after. `verified` false marks the UID unverified, true clears it. */
    record(uid: string, verified = true): "counted" | "already" {
        if (verified) this.notReadBack.delete(uid);
        else this.notReadBack.add(uid);
        if (this.seen.has(uid)) return "already";
        this.seen.add(uid);
        return "counted";
    }

    /** Distinct cards written in this run. */
    get count(): number {
        return this.seen.size;
    }

    /** Distinct cards of this run whose last write was not read back. */
    get unverified(): number {
        return this.notReadBack.size;
    }
}
