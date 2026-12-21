import { describe, it, expect, beforeEach } from "vitest";
import { SecureStoragePlugin } from "../__mocks__/capacitor-secure-storage-plugin";
import { DatabaseService } from "../services/databaseService";
import { OutboxBlockedError, OutboxHeldError, OutboxRetryLaterError, OutboxService, RETRY_MAX_MS, dependencyOrder, retryDelayMs } from "../services/outboxService";
import type { SyncCredentials } from "../services/odoo/odooRpcClient";
import { addSyncOutboxTable } from "../services/migrations/addSyncOutboxTable";

const CREDS: SyncCredentials = { odooUrl: "https://odoo.example.com", username: "u", password: "p", database: "db" };
const CONFIG = "https://odoo.example.com|u|db";
const OTHER = "https://other.example.com|u|db";

describe("OutboxService", () => {
  let db: DatabaseService;
  let clock: Date;
  let outbox: OutboxService;

  beforeEach(async () => {
    SecureStoragePlugin._store.clear();
    db = new DatabaseService();
    await db.initialize();
    await db.createSyncOutboxTable();
    clock = new Date("2026-10-23T10:00:00.000Z");
    outbox = new OutboxService(db, () => clock);
  });

  const advance = (ms: number) => { clock = new Date(clock.getTime() + ms); };

  it("doubles the retry delay from 30 s up to one hour", () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([30_000, 60_000, 120_000, 240_000]);
    expect(retryDelayMs(20)).toBe(3_600_000);
  });

  it("enqueues a row with its own client uuid, kept across reloads", async () => {
    const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k", params: { a: 1 } });
    const stored = await db.getOutboxOp(op.id);
    expect(stored).toMatchObject({ noteId: "n1", configId: CONFIG, kind: "k", params: { a: 1 }, status: "queued", attempts: 0 });
    expect(stored!.clientUuid).toBe(op.clientUuid);
    expect(op.clientUuid).not.toBe(op.id);
  });

  it("ensure returns the existing row of a note, server and kind", async () => {
    const first = await outbox.ensure("n1", CONFIG, "k");
    expect((await outbox.ensure("n1", CONFIG, "k")).id).toBe(first.id);
    expect((await outbox.ensure("n1", OTHER, "k")).id).not.toBe(first.id);
    expect((await outbox.ensure("n1", CONFIG, "other")).id).not.toBe(first.id);
  });

  it("persists the attempt as running before the work talks to the server", async () => {
    const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k" });
    let seen: any;
    await outbox.attempt(op.id, async (running) => {
      seen = { passed: running.attempts, stored: await db.getOutboxOp(op.id) };
    });
    expect(seen.passed).toBe(1);
    expect(seen.stored).toMatchObject({ status: "running", attempts: 1 });
    expect(await db.getOutboxOp(op.id)).toBeNull();
  });

  it("records a failure with its message and the next retry time, then rethrows", async () => {
    const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k" });
    await expect(outbox.attempt(op.id, async () => { throw new Error("down"); })).rejects.toThrow("down");
    await expect(outbox.attempt(op.id, async () => { throw new Error("down"); })).rejects.toThrow("down");
    expect(await db.getOutboxOp(op.id)).toMatchObject({
      status: "failed", attempts: 2, lastError: "down",
      nextAttemptAt: new Date(clock.getTime() + 60_000).toISOString(),
    });
  });

  it("blocks on OutboxBlockedError, with no retry time", async () => {
    const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k" });
    await expect(outbox.attempt(op.id, async () => { throw new OutboxBlockedError("two matches", "ambiguous"); }))
      .rejects.toBeInstanceOf(OutboxBlockedError);
    expect(await db.getOutboxOp(op.id)).toMatchObject({ status: "blocked", lastError: "two matches", nextAttemptAt: null });
  });

  it("skips the work of a row deleted meanwhile", async () => {
    const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k" });
    await outbox.cancel(op.id);
    let ran = false;
    await outbox.attempt(op.id, async () => { ran = true; });
    expect(ran).toBe(false);
  });

  it("never overlaps two attempts of one row", async () => {
    const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k" });
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const first = outbox.attempt(op.id, async () => { order.push("first:start"); await gate; order.push("first:end"); });
    const second = outbox.attempt(op.id, async () => { order.push("second"); });
    await Promise.resolve(); await Promise.resolve();
    release();
    await Promise.all([first, second]);
    // The first run deleted the row: the second one finds nothing to do
    expect(order).toEqual(["first:start", "first:end"]);
  });

  describe("drain", () => {
    const record = (ran: string[]) => (_c: SyncCredentials, op: any) =>
      outbox.attempt(op.id, async () => { ran.push(op.params.tag); });

    it("runs the due rows of one server, oldest first", async () => {
      const ran: string[] = [];
      outbox.registerHandler("k", record(ran));
      await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k", params: { tag: "a" } });
      advance(1);
      await outbox.enqueue({ noteId: "n2", configId: CONFIG, kind: "k", params: { tag: "b" } });
      await outbox.enqueue({ noteId: "n3", configId: OTHER, kind: "k", params: { tag: "other" } });

      const result = await outbox.drain(CREDS, CONFIG);
      expect(ran).toEqual(["a", "b"]);
      expect(result).toMatchObject({ done: 2, failed: 0, blocked: 0 });
      expect(await db.getOutboxOpsForConfig(OTHER)).toHaveLength(1);
    });

    it("waits out the retry delay unless forced", async () => {
      const ran: string[] = [];
      const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k", params: { tag: "a" } });
      await outbox.attempt(op.id, async () => { throw new Error("x"); }).catch(() => {});
      outbox.registerHandler("k", record(ran));

      await outbox.drain(CREDS, CONFIG);
      expect(ran).toEqual([]);
      advance(30_000);
      await outbox.drain(CREDS, CONFIG);
      expect(ran).toEqual(["a"]);

      const again = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k", params: { tag: "b" } });
      await outbox.attempt(again.id, async () => { throw new Error("x"); }).catch(() => {});
      await outbox.drain(CREDS, CONFIG, { force: true });
      expect(ran).toEqual(["a", "b"]);
    });

    it("leaves blocked and incomplete rows, rows without handler, and skipped notes", async () => {
      const ran: string[] = [];
      outbox.registerHandler("k", record(ran));
      const blocked = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k", params: { tag: "blocked" } });
      await outbox.attempt(blocked.id, async () => { throw new OutboxBlockedError("no", "x"); }).catch(() => {});
      await outbox.enqueue({ noteId: "n2", configId: CONFIG, kind: "k", params: { tag: "incomplete" }, status: "incomplete" });
      await outbox.enqueue({ noteId: "n3", configId: CONFIG, kind: "unknown", params: { tag: "unknown" } });
      await outbox.enqueue({ noteId: "n4", configId: CONFIG, kind: "k", params: { tag: "skipped" } });

      await outbox.drain(CREDS, CONFIG, { force: true, skipNoteIds: new Set(["n4"]) });
      expect(ran).toEqual([]);
      expect(await db.getOutboxOpsForConfig(CONFIG)).toHaveLength(4);
    });

    it("onlyNoteIds restricts a drain to those notes", async () => {
      const ran: string[] = [];
      outbox.registerHandler("k", record(ran));
      await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k", params: { tag: "a" } });
      await outbox.enqueue({ noteId: "chat", configId: CONFIG, kind: "k", params: { tag: "c" } });

      await outbox.drain(CREDS, CONFIG, { onlyNoteIds: new Set(["chat"]) });
      expect(ran).toEqual(["c"]);
      expect(await db.getOutboxOpsForConfig(CONFIG)).toHaveLength(1);
    });

    it("runs a row only once the row it depends on is done", async () => {
      const ran: string[] = [];
      outbox.registerHandler("k", record(ran));
      outbox.registerHandler("failing", (_c, op) => outbox.attempt(op.id, async () => { throw new Error("x"); }));
      const parent = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "failing" });
      advance(1);
      await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k", params: { tag: "child" }, dependsOn: parent.id });

      const result = await outbox.drain(CREDS, CONFIG);
      expect(ran).toEqual([]);
      expect(result).toMatchObject({ done: 0, failed: 1 });

      await outbox.cancel(parent.id);
      await outbox.drain(CREDS, CONFIG);
      expect(ran).toEqual(["child"]);
    });

    it("runs the dependent row in the same pass when its parent succeeds", async () => {
      const ran: string[] = [];
      outbox.registerHandler("k", record(ran));
      const parent = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k", params: { tag: "parent" } });
      advance(1);
      await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k", params: { tag: "child" }, dependsOn: parent.id });
      await outbox.drain(CREDS, CONFIG);
      expect(ran).toEqual(["parent", "child"]);
    });

    it("runs a chain created in one millisecond in one pass, whatever its ids", async () => {
      const ran: string[] = [];
      outbox.registerHandler("k", record(ran));
      // Equal creation times, ids sorting each dependent before its dependency
      const row = (id: string, dependsOn: string | null) => db.addOutboxOp({
        id, clientUuid: id, noteId: "chat", configId: CONFIG, kind: "k", params: { tag: id },
        status: "queued", attempts: 0, nextAttemptAt: null, lastError: null, dependsOn,
        createdAt: clock.toISOString(), updatedAt: clock.toISOString(),
      });
      await row("c", null);
      await row("b", "c");
      await row("a", "b");
      expect((await db.getOutboxOpsForConfig(CONFIG)).map((o) => o.id)).toEqual(["a", "b", "c"]);
      const result = await outbox.drain(CREDS, CONFIG);
      expect(ran).toEqual(["c", "b", "a"]);
      expect(result).toMatchObject({ done: 3, failed: 0 });
      expect(await db.getOutboxOpsForConfig(CONFIG)).toEqual([]);
    });

    it("orders by dependency, then keeps the given order; a cycle does not loop", () => {
      const op = (id: string, dependsOn: string | null = null) => ({ id, dependsOn } as any);
      expect(dependencyOrder([op("a", "c"), op("b"), op("c")]).map((o) => o.id)).toEqual(["c", "a", "b"]);
      expect(dependencyOrder([op("a", "x"), op("b")]).map((o) => o.id)).toEqual(["a", "b"]);
      expect(dependencyOrder([op("a", "b"), op("b", "a")]).map((o) => o.id)).toEqual(["b", "a"]);
    });

    it("counts a blocked row apart from a failed one", async () => {
      outbox.registerHandler("b", (_c, op) => outbox.attempt(op.id, async () => { throw new OutboxBlockedError("b", "x"); }));
      await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "b" });
      const result = await outbox.drain(CREDS, CONFIG);
      expect(result).toMatchObject({ done: 0, failed: 0, blocked: 1 });
      expect(result.errors[0]).toContain("b n1");
    });

    it("a held op keeps its attempts and gets no retry delay", async () => {
      let retries = 0;
      outbox.onRetryScheduled = () => { retries++; };
      outbox.registerHandler("h", (_c, op) => outbox.attempt(op.id, async () => { throw new OutboxHeldError("wait", "upload"); }));
      const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "h" });
      const result = await outbox.drain(CREDS, CONFIG);
      expect(result).toMatchObject({ done: 0, failed: 0, blocked: 0, held: 1 });
      const stored = (await db.getOutboxOp(op.id))!;
      expect(stored).toMatchObject({ status: "queued", attempts: 0, nextAttemptAt: null, params: { heldFor: "upload" } });
      expect(retries).toBe(0);
      expect(outbox.isDue(stored)).toBe(true);
    });

    it("a held op thrown before any attempt is recorded as held too", async () => {
      outbox.registerHandler("h", async () => { throw new OutboxHeldError("wait", "upload"); });
      const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "h" });
      expect(await outbox.drain(CREDS, CONFIG)).toMatchObject({ failed: 0, held: 1 });
      expect(await db.getOutboxOp(op.id)).toMatchObject({ status: "queued", attempts: 0, params: { heldFor: "upload" } });
    });

    it("a row that failed earlier and is then held is due on the next unforced drain", async () => {
      let mode = "fail";
      outbox.registerHandler("h", (_c, op) => outbox.attempt(op.id, async () => {
        if (mode === "fail") throw new Error("down");
        if (mode === "hold") throw new OutboxHeldError("wait", "wifi");
      }));
      const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "h" });
      await outbox.drain(CREDS, CONFIG);
      advance(30_000);
      mode = "hold";
      await outbox.drain(CREDS, CONFIG);
      const stored = (await db.getOutboxOp(op.id))!;
      expect(stored).toMatchObject({ status: "queued", attempts: 1, nextAttemptAt: null, lastError: null });
      mode = "ok";
      expect(await outbox.drain(CREDS, CONFIG)).toMatchObject({ done: 1, held: 0 });
    });

    it("the pre-attempt held path also clears a past retry delay", async () => {
      const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "h" });
      await outbox.attempt(op.id, async () => { throw new Error("down"); }).catch(() => {});
      advance(30_000);
      outbox.registerHandler("h", async () => { throw new OutboxHeldError("wait", "wifi"); });
      await outbox.drain(CREDS, CONFIG);
      expect(await db.getOutboxOp(op.id)).toMatchObject({ nextAttemptAt: null, lastError: null, params: { heldFor: "wifi" } });
    });

    it("heldFor does not outlive the hold", async () => {
      let mode = "hold";
      const until = () => new Date(clock.getTime() + 60_000).toISOString();
      outbox.registerHandler("h", (_c, op) => outbox.attempt(op.id, async () => {
        if (mode === "hold") throw new OutboxHeldError("wait", "wifi");
        if (mode === "later") throw new OutboxRetryLaterError("wait", until());
        if (mode === "block") throw new OutboxBlockedError("b", "x");
        throw new Error("down");
      }));
      const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "h" });
      for (const next of ["fail", "later", "block"]) {
        mode = "hold";
        await db.updateOutboxOp(op.id, { status: "queued", nextAttemptAt: null, params: {}, updatedAt: clock.toISOString() });
        await outbox.drain(CREDS, CONFIG);
        expect((await db.getOutboxOp(op.id))!.params.heldFor).toBe("wifi");
        mode = next;
        await outbox.drain(CREDS, CONFIG);
        expect((await db.getOutboxOp(op.id))!.params).not.toHaveProperty("heldFor");
      }
    });

    it("a held op is run again by the next drain", async () => {
      let hold = true;
      const ran: string[] = [];
      outbox.registerHandler("h", (_c, op) => outbox.attempt(op.id, async () => {
        if (hold) throw new OutboxHeldError("wait", "upload");
        ran.push("h");
      }));
      await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "h" });
      await outbox.drain(CREDS, CONFIG);
      hold = false;
      const result = await outbox.drain(CREDS, CONFIG);
      expect(ran).toEqual(["h"]);
      expect(result).toMatchObject({ done: 1, held: 0 });
    });

    it("a held op holds its dependent", async () => {
      const ran: string[] = [];
      outbox.registerHandler("h", (_c, op) => outbox.attempt(op.id, async () => { throw new OutboxHeldError("wait", "upload"); }));
      outbox.registerHandler("k", record(ran));
      const first = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "h" });
      await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k", params: { tag: "dep" }, dependsOn: first.id });
      const result = await outbox.drain(CREDS, CONFIG);
      expect(ran).toEqual([]);
      expect(result).toMatchObject({ done: 0, held: 1 });
    });

    it("skipped kinds are not run and hold their dependents", async () => {
      const ran: string[] = [];
      outbox.registerHandler("s", record(ran));
      outbox.registerHandler("k", record(ran));
      const first = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "s", params: { tag: "skipped" } });
      await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k", params: { tag: "dep" }, dependsOn: first.id });
      await outbox.enqueue({ noteId: "n2", configId: CONFIG, kind: "k", params: { tag: "free" } });
      const result = await outbox.drain(CREDS, CONFIG, { skipKinds: new Set(["s"]) });
      expect(ran).toEqual(["free"]);
      expect(result).toMatchObject({ done: 1, held: 0 });
      expect((await db.getOutboxOp(first.id))).toMatchObject({ status: "queued", attempts: 0 });
    });
  });

  it("does not count a retry-later run as an attempt, and keeps the row waiting even when forced", async () => {
    const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k" });
    await outbox.attempt(op.id, async () => { throw new Error("down"); }).catch(() => {});
    const until = new Date(clock.getTime() + 120_000).toISOString();
    await expect(outbox.attempt(op.id, async () => { throw new OutboxRetryLaterError("wait", until); }))
      .rejects.toBeInstanceOf(OutboxRetryLaterError);
    const stored = (await db.getOutboxOp(op.id))!;
    expect(stored).toMatchObject({ status: "failed", attempts: 1, nextAttemptAt: until, params: { notBefore: until } });
    expect(outbox.isDue(stored, true)).toBe(false);
    advance(120_001);
    expect(outbox.isDue(stored, false)).toBe(true);
  });

  it("keeps what a handler stored with setParams when the attempt then fails", async () => {
    const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k", params: { a: 1 } });
    await outbox.attempt(op.id, async () => {
      await outbox.setParams(op.id, { sentAt: "x" });
      throw new Error("lost answer");
    }).catch(() => {});
    expect((await db.getOutboxOp(op.id))!.params).toEqual({ a: 1, sentAt: "x" });
  });

  it("treats a retry time beyond the longest delay as due (clock corrected backwards)", async () => {
    const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k" });
    const far = new Date(clock.getTime() + 40 * 24 * 3600 * 1000).toISOString();
    await db.updateOutboxOp(op.id, { status: "failed", nextAttemptAt: far, updatedAt: clock.toISOString() });
    const stored = (await db.getOutboxOp(op.id))!;
    expect(outbox.isDue(stored)).toBe(true);
    expect(await outbox.nextRetryAt(CONFIG)).toBe(new Date(clock.getTime() + RETRY_MAX_MS).toISOString());
  });

  it("nextRetryAt leaves out a failed row whose dependency is still queued", async () => {
    const first = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k" });
    const second = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k", dependsOn: first.id });
    // The dependent row was retried at once and failed: due now, it still cannot run before its dependency
    await db.updateOutboxOp(second.id, { status: "failed", nextAttemptAt: clock.toISOString(), updatedAt: clock.toISOString() });
    expect(await outbox.nextRetryAt(CONFIG)).toBeNull();
    const later = new Date(clock.getTime() + 60_000).toISOString();
    await db.updateOutboxOp(first.id, { status: "failed", nextAttemptAt: later, updatedAt: clock.toISOString() });
    expect(await outbox.nextRetryAt(CONFIG)).toBe(later);
    await outbox.cancel(first.id);
    expect(await outbox.nextRetryAt(CONFIG)).toBe(clock.toISOString());
  });

  it("nextRetryAt leaves out a failed row its kind says waits for a free slot", async () => {
    let full = true;
    outbox.registerSlotWait("slow", () => full);
    const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "slow" });
    await db.updateOutboxOp(op.id, { status: "failed", nextAttemptAt: clock.toISOString(), updatedAt: clock.toISOString() });
    expect(await outbox.nextRetryAt(CONFIG)).toBeNull();
    full = false;
    expect(await outbox.nextRetryAt(CONFIG)).toBe(clock.toISOString());
  });

  it("nextRetryAt keeps the time still ahead of a row waiting for its dependency or a slot", async () => {
    outbox.registerSlotWait("slow", () => true);
    const first = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k" });
    const second = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k", dependsOn: first.id });
    const slow = await outbox.enqueue({ noteId: "n2", configId: CONFIG, kind: "slow" });
    const soon = new Date(clock.getTime() + 30_000).toISOString();
    const later = new Date(clock.getTime() + 60_000).toISOString();
    await db.updateOutboxOp(second.id, { status: "failed", nextAttemptAt: later, updatedAt: clock.toISOString() });
    await db.updateOutboxOp(slow.id, { status: "failed", nextAttemptAt: soon, updatedAt: clock.toISOString() });
    // Freed before that time, neither starts: only the timer reaches them
    expect(await outbox.nextRetryAt(CONFIG)).toBe(soon);
    await outbox.cancel(slow.id);
    expect(await outbox.nextRetryAt(CONFIG)).toBe(later);
    // Once due, the row still behind its dependency is left out
    advance(60_000);
    expect(await outbox.nextRetryAt(CONFIG)).toBeNull();
  });

  it("nextRetryAt gives a row's notBefore when it is later than its next attempt", async () => {
    const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k" });
    const quiet = new Date(clock.getTime() + 180_000).toISOString();
    await db.updateOutboxOp(op.id, {
      status: "failed", nextAttemptAt: clock.toISOString(), params: { notBefore: quiet }, updatedAt: clock.toISOString(),
    });
    expect(await outbox.nextRetryAt(CONFIG)).toBe(quiet);
  });

  it("reports each newly scheduled retry", async () => {
    const seen: string[] = [];
    outbox.onRetryScheduled = (at) => seen.push(at);
    const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k" });
    await outbox.attempt(op.id, async () => { throw new Error("x"); }).catch(() => {});
    await outbox.attempt(op.id, async () => { throw new OutboxBlockedError("b", "x"); }).catch(() => {});
    expect(seen).toEqual([new Date(clock.getTime() + 30_000).toISOString()]);
    expect(await outbox.nextRetryAt(CONFIG)).toBeNull();
  });

  it("completes an incomplete row and queues it", async () => {
    const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k", params: { model: "res.partner" }, status: "incomplete" });
    await outbox.complete(op.id, { resId: 5 });
    expect(await db.getOutboxOp(op.id)).toMatchObject({ status: "queued", params: { model: "res.partner", resId: 5 } });
  });

  it("puts a blocked row back in the queue on retry", async () => {
    const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k" });
    await outbox.attempt(op.id, async () => { throw new OutboxBlockedError("no", "x"); }).catch(() => {});
    await outbox.retry(op.id);
    expect(outbox.isDue((await db.getOutboxOp(op.id))!)).toBe(true);
  });

  it("dueNow makes a failed row due at once, its status and attempts kept", async () => {
    const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k" });
    await outbox.attempt(op.id, async () => { throw new Error("x"); }).catch(() => {});
    expect(outbox.isDue((await db.getOutboxOp(op.id))!)).toBe(false);
    await outbox.dueNow(op.id);
    const stored = await db.getOutboxOp(op.id);
    expect(stored).toMatchObject({ status: "failed", attempts: 1, nextAttemptAt: clock.toISOString() });
    expect(outbox.isDue(stored!)).toBe(true);
  });

  it("dueNow leaves the wait of a send in doubt (notBefore) and a blocked row as they are", async () => {
    const quiet = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k" });
    const until = new Date(clock.getTime() + 120_000).toISOString();
    await outbox.attempt(quiet.id, async () => { throw new OutboxRetryLaterError("wait", until); }).catch(() => {});
    await outbox.dueNow(quiet.id);
    expect(outbox.isDue((await db.getOutboxOp(quiet.id))!)).toBe(false);
    const blocked = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k" });
    await outbox.attempt(blocked.id, async () => { throw new OutboxBlockedError("no", "x"); }).catch(() => {});
    await outbox.dueNow(blocked.id);
    expect(await db.getOutboxOp(blocked.id)).toMatchObject({ status: "blocked", nextAttemptAt: null });
  });

  it("turns rows left running by a killed app into failed rows, due now, attempts kept", async () => {
    const op = await outbox.enqueue({ noteId: "n1", configId: CONFIG, kind: "k" });
    await db.updateOutboxOp(op.id, { status: "running", attempts: 1, updatedAt: clock.toISOString() });
    expect(await outbox.recoverInterrupted()).toBe(1);
    const stored = await db.getOutboxOp(op.id);
    expect(stored).toMatchObject({ status: "failed", attempts: 1, lastError: "interrupted" });
    expect(outbox.isDue(stored!)).toBe(true);
  });
});

describe("migration 2026102202", () => {
  it("creates the outbox and probe tables and adds client_uuid to an older note_links", async () => {
    SecureStoragePlugin._store.clear();
    const db = new DatabaseService();
    await db.initialize();
    // note_links as migration 2026102201 created it on installs that ran it first
    await (db as any).db.execute(`CREATE TABLE IF NOT EXISTS note_links (
      id TEXT PRIMARY KEY NOT NULL, note_id TEXT NOT NULL, config_id TEXT NOT NULL, model TEXT NOT NULL,
      res_id INTEGER NOT NULL, kind TEXT NOT NULL, remote_state TEXT NOT NULL, created_at TEXT NOT NULL,
      last_synced_at TEXT)`);

    await addSyncOutboxTable(db);
    await addSyncOutboxTable(db);

    const columns = async (table: string) =>
      (await db.rawQuery(`PRAGMA table_info(${table})`)).map((c: any) => c.name);
    expect((await columns("note_links")).filter((c: string) => c === "client_uuid")).toHaveLength(1);
    expect(await columns("sync_outbox")).toContain("client_uuid");
    expect(await columns("server_capabilities")).toContain("fields_json");
  });
});
