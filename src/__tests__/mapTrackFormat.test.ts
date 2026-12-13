import { describe, expect, it } from "vitest";
import type { NoteEntryTrackParams } from "../models/note";
import { formatDuration, formatKm, trackSummary } from "../services/map/trackFormat";

function track(name: string, distanceM: number, elapsedS: number): NoteEntryTrackParams {
  return { name, state: "done", startedAt: 0, endedAt: 1, distanceM, elapsedS, movingS: 0, pointCount: 2, bbox: null };
}

describe("track format", () => {
  it("formats metres as km with two decimals", () => {
    expect(formatKm(12_345.6)).toBe("12.35");
    expect(formatKm(0)).toBe("0.00");
  });

  it("formats whole seconds as h:mm:ss, hours unpadded, never negative", () => {
    expect(formatDuration(3725)).toBe("1:02:05");
    expect(formatDuration(65.4)).toBe("0:01:05");
    expect(formatDuration(-3)).toBe("0:00:00");
  });

  it("summarises a track as name — km — elapsed", () => {
    expect(trackSummary(track("Trajet <matin>", 12_345.6, 3725))).toBe("Trajet <matin> — 12.35 km — 1:02:05");
  });

  it("leaves out a blank name", () => {
    expect(trackSummary(track("  ", 1_000, 60))).toBe("1.00 km — 0:01:00");
  });
});
