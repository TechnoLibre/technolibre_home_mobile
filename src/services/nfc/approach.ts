// Progress model of the "bring the card closer" screen: three phases walked
// in order, with the outcome of the run. Pure: no DOM, no Capacitor; every
// function returns a new object and leaves its input untouched.

import type { NfcFailure } from "../../plugins/nfcPlugin";

export type ApproachPhase = "detected" | "writing" | "verifying";
export type PhaseStatus = "pending" | "active" | "done" | "failed" | "skipped";

export interface ApproachSummary {
  label: string;
  size: number;
}

export interface ApproachState {
  mode: "write" | "copy";
  summary: ApproachSummary;
  phases: Record<ApproachPhase, PhaseStatus>;
  chip: string | null;
  maxSize: number | null;
  result: null | { ok: true; verified: boolean } | { ok: false; reason: NfcFailure };
  copyCount: number;
  copyAlready: boolean;
  /** True once nothing is armed any more for this run (see approachStopped). */
  stopped: boolean;
}

const ORDER: ApproachPhase[] = ["detected", "writing", "verifying"];

function freshPhases(): Record<ApproachPhase, PhaseStatus> {
  return { detected: "active", writing: "pending", verifying: "pending" };
}

/** Starts a run: the card is awaited, so `detected` is the active phase. */
export function approachStart(
  mode: "write" | "copy",
  summary: ApproachSummary,
): ApproachState {
  return {
    mode,
    summary: { ...summary },
    phases: freshPhases(),
    chip: null,
    maxSize: null,
    result: null,
    copyCount: 0,
    copyAlready: false,
    stopped: false,
  };
}

/**
 * Moves to `ev.phase`: earlier phases are done, that one is active, later
 * ones pending. The `detected` event carries the chip name and its capacity;
 * a capacity of 0 (unknown) is stored as null.
 */
export function approachProgress(
  s: ApproachState,
  ev: { phase: ApproachPhase; chip?: string; maxSize?: number },
): ApproachState {
  const at = ORDER.indexOf(ev.phase);
  const phases = { ...s.phases };
  ORDER.forEach((p, i) => {
    phases[p] = i < at ? "done" : i === at ? "active" : "pending";
  });
  const next: ApproachState = { ...s, phases };
  if (ev.phase === "detected") {
    next.chip = ev.chip ?? s.chip;
    if (ev.maxSize !== undefined) next.maxSize = ev.maxSize > 0 ? ev.maxSize : null;
  }
  return next;
}

/**
 * Ends the run as written. Every phase is done, except `verifying` which is
 * skipped when the card could not be read back.
 */
export function approachWritten(s: ApproachState, verified: boolean): ApproachState {
  return {
    ...s,
    phases: {
      detected: "done",
      writing: "done",
      verifying: verified ? "done" : "skipped",
    },
    result: { ok: true, verified },
  };
}

/** Ends the run in failure: the phase in progress is the one that failed. */
export function approachFailed(s: ApproachState, reason: NfcFailure): ApproachState {
  const phases = { ...s.phases };
  for (const p of ORDER) {
    if (phases[p] === "active") phases[p] = "failed";
  }
  return { ...s, phases, result: { ok: false, reason } };
}

/**
 * Re-arms a copy run for the next card: phases restart, the previous result
 * stays for one line, `copyCount` grows when the card was counted and
 * `copyAlready` is set when it had been seen before.
 */
export function approachRearm(
  s: ApproachState,
  counted: "counted" | "already" | null,
): ApproachState {
  return {
    ...s,
    phases: freshPhases(),
    copyCount: s.copyCount + (counted === "counted" ? 1 : 0),
    copyAlready: counted === "already",
  };
}

/**
 * Marks the run as no longer armed, its phases and outcome unchanged. A
 * copy run re-arms itself after every card and so has no end of its own:
 * this flag is what ends it when the plugin refuses to arm it.
 */
export function approachStopped(s: ApproachState): ApproachState {
  return { ...s, stopped: true };
}
