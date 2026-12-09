import { describe, expect, it } from "vitest";
import {
  approachFailed,
  approachProgress,
  approachRearm,
  approachStart,
  approachStopped,
  approachWritten,
} from "../services/nfc/approach";

const summary = { label: "Contact card", size: 120 };

describe("approach progress model", () => {
  it("walks the three phases to a verified write", () => {
    let s = approachStart("write", summary);
    expect(s.phases.detected).toBe("active");
    s = approachProgress(s, { phase: "detected", chip: "NTAG215", maxSize: 504 });
    s = approachProgress(s, { phase: "writing" });
    expect(s.phases).toEqual({ detected: "done", writing: "active", verifying: "pending" });
    s = approachProgress(s, { phase: "verifying" });
    s = approachWritten(s, true);
    expect(s.phases).toEqual({ detected: "done", writing: "done", verifying: "done" });
    expect(s.chip).toBe("NTAG215");
    expect(s.maxSize).toBe(504);
    expect(s.result).toEqual({ ok: true, verified: true });
  });

  it("ends a formatted blank card as written, not verified", () => {
    let s = approachStart("write", summary);
    s = approachProgress(s, { phase: "detected", chip: "NTAG213", maxSize: 0 });
    s = approachProgress(s, { phase: "writing" });
    s = approachWritten(s, false);
    expect(s.phases.verifying).toBe("skipped");
    expect(s.maxSize).toBeNull();
    expect(s.result).toEqual({ ok: true, verified: false });
  });

  it("fails the phase in progress", () => {
    let s = approachStart("write", summary);
    s = approachProgress(s, { phase: "detected", chip: "NTAG215", maxSize: 504 });
    s = approachProgress(s, { phase: "writing" });
    s = approachFailed(s, "lost");
    expect(s.phases.writing).toBe("failed");
    expect(s.phases.verifying).toBe("pending");
    expect(s.result).toEqual({ ok: false, reason: "lost" });
  });

  it("starts running and stops without touching the outcome", () => {
    const start = approachStart("copy", summary);
    expect(start.stopped).toBe(false);
    const failed = approachFailed(start, "io");
    const stopped = approachStopped(failed);
    expect(stopped.stopped).toBe(true);
    expect(stopped.result).toEqual({ ok: false, reason: "io" });
    expect(stopped.phases).toEqual(failed.phases);
    expect(failed.stopped).toBe(false);
  });

  it("counts a copy run and flags a card seen twice", () => {
    let s = approachStart("copy", summary);
    s = approachRearm(s, "counted");
    s = approachRearm(s, "counted");
    s = approachRearm(s, "already");
    expect(s.copyCount).toBe(2);
    expect(s.copyAlready).toBe(true);
    expect(s.phases.detected).toBe("active");
  });
});
