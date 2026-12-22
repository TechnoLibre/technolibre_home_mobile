import type { DatabaseService } from "../databaseService";
import type { NewSecurityLogEntry, SecurityLogEntry } from "./securityLog";

type LogStore = Pick<
    DatabaseService,
    "addSecurityLog" | "getSecurityLog" | "getSecurityLogByType" | "pruneSecurityLog" | "clearSecurityLog"
>;

/**
 * The only writer of the security log. Every call runs on one promise
 * chain, in call order, so the dedupe lookup of an add and its insert are
 * never split by another write. Each add, list and byType first deletes
 * the entries past SECURITY_LOG_DAYS, so an old entry goes even when
 * nothing is written for months.
 *
 * `onChange` fires after each entry written and after a clear; a purge
 * alone does not fire it, so a page that re-reads on it does not loop.
 */
export class SecurityLogService {
    onChange: (() => void) | null = null;

    private chain: Promise<unknown> = Promise.resolve();

    constructor(
        private readonly db: LogStore,
        private readonly now: () => Date = () => new Date(),
    ) {}

    /** Runs fn after every call queued before it; a failure rejects this call only. */
    private serial<T>(fn: () => Promise<T>): Promise<T> {
        const run = this.chain.then(fn, fn);
        this.chain = run.catch(() => undefined);
        return run;
    }

    private changed(): void {
        try {
            this.onChange?.();
        } catch (e) {
            console.warn("[security] log listener failed:", e instanceof Error ? e.name : typeof e);
        }
    }

    /** Writes an entry; null when nothing was written (see DatabaseService.addSecurityLog). */
    add(e: NewSecurityLogEntry): Promise<SecurityLogEntry | null> {
        return this.serial(async () => {
            const now = this.now();
            await this.db.pruneSecurityLog(now);
            const row = await this.db.addSecurityLog(e, now);
            if (row) this.changed();
            return row;
        });
    }

    /** Every entry kept, newest first. */
    list(): Promise<SecurityLogEntry[]> {
        return this.serial(async () => {
            await this.db.pruneSecurityLog(this.now());
            return this.db.getSecurityLog();
        });
    }

    /** The entries of one type kept, newest first. */
    byType(type: string): Promise<SecurityLogEntry[]> {
        return this.serial(async () => {
            await this.db.pruneSecurityLog(this.now());
            return this.db.getSecurityLogByType(type);
        });
    }

    /**
     * Deletes every entry, then writes one `log_cleared` entry (kind app,
     * to review) dated now: what was there is gone, and the log says so.
     */
    clear(): Promise<void> {
        return this.serial(async () => {
            await this.db.clearSecurityLog();
            await this.db.addSecurityLog({ kind: "app", type: "log_cleared", severity: "review" }, this.now());
            this.changed();
        });
    }
}
