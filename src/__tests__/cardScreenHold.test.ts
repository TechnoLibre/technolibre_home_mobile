import { afterEach, describe, expect, it, vi } from "vitest";

import { ScreenHold } from "../services/card/screenHold";
import type { ScreenPort } from "../services/card/screenHold";

/** A port whose keep-awake starts at `enabled`, every call recorded in order. */
function port(enabled: boolean) {
  const calls: string[] = [];
  const p = {
    calls,
    isEnabled: vi.fn(async () => {
      calls.push("isEnabled");
      return { enabled };
    }),
    setEnabled: vi.fn(async (o: { enabled: boolean }) => {
      calls.push(`setEnabled(${o.enabled})`);
      enabled = o.enabled;
      return { enabled };
    }),
    setBrightness: vi.fn(async (o: { level: number | null }) => {
      calls.push(`setBrightness(${o.level})`);
    }),
  };
  return p satisfies ScreenPort;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ScreenHold", () => {
  it("restores keep-awake and brightness", async () => {
    const p = port(false);
    const hold = new ScreenHold(p);
    await hold.hold();
    expect(p.calls).toEqual(["isEnabled", "setEnabled(true)", "setBrightness(1)"]);
    await hold.release();
    expect(p.calls.slice(3)).toEqual(["setBrightness(null)", "setEnabled(false)"]);
  });

  it("leaves keep-awake on when it was on", async () => {
    const p = port(true);
    const hold = new ScreenHold(p);
    await hold.hold();
    await hold.release();
    expect(p.setEnabled).toHaveBeenLastCalledWith({ enabled: true });
    expect(p.setBrightness).toHaveBeenLastCalledWith({ level: null });
  });

  it("releases once and re-holds after a resume", async () => {
    const p = port(false);
    const hold = new ScreenHold(p);
    await hold.hold();
    await hold.release();
    await hold.release();
    expect(p.calls).toEqual([
      "isEnabled", "setEnabled(true)", "setBrightness(1)",
      "setBrightness(null)", "setEnabled(false)",
    ]);

    await hold.hold();
    expect(p.calls.slice(5)).toEqual(["isEnabled", "setEnabled(true)", "setBrightness(1)"]);
    await hold.release();
    expect(p.calls.slice(8)).toEqual(["setBrightness(null)", "setEnabled(false)"]);
  });

  it("a second hold in the same cycle keeps the state read first", async () => {
    const p = port(false);
    const hold = new ScreenHold(p);
    await hold.hold();
    await hold.hold();
    expect(p.isEnabled).toHaveBeenCalledTimes(1);
    expect(p.setBrightness).toHaveBeenLastCalledWith({ level: 1 });
    await hold.release();
    expect(p.setEnabled).toHaveBeenLastCalledWith({ enabled: false });
  });

  it("a release asked while the hold is on its way runs after it", async () => {
    const p = port(false);
    const hold = new ScreenHold(p);
    const holding = hold.hold();
    const releasing = hold.release();
    await Promise.all([holding, releasing]);
    expect(p.calls).toEqual([
      "isEnabled", "setEnabled(true)", "setBrightness(1)",
      "setBrightness(null)", "setEnabled(false)",
    ]);
  });

  it("never throws when the plugin rejects", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fail = vi.fn(async () => {
      throw new Error("not implemented");
    });
    const hold = new ScreenHold({ isEnabled: fail, setEnabled: fail, setBrightness: fail });
    await expect(hold.hold()).resolves.toBeUndefined();
    await expect(hold.release()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    // An unknown earlier state leaves keep-awake alone: only brightness is tried.
    expect(fail).toHaveBeenCalledTimes(3);
  });

  it("keeps the brightness alone when not bright", async () => {
    const p = port(false);
    const hold = new ScreenHold(p, { bright: false });
    await hold.hold();
    expect(p.calls).toEqual(["isEnabled", "setEnabled(true)"]);
    await hold.release();
    expect(p.calls.slice(2)).toEqual(["setEnabled(false)"]);
    expect(p.setBrightness).not.toHaveBeenCalled();
  });
});
