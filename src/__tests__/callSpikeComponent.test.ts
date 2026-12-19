// @vitest-environment jsdom
// Call probe (phase 0): the page keeps the labels the measuring script
// names, one class per kind of button, and the account option says which
// user on which server. The level meter reads CallSpike's real audioLevels
// over peers whose getStats is mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

const plugin = vi.hoisted(() => ({
  addListener: vi.fn(async (): Promise<{ remove: () => Promise<void> }> => ({ remove: async () => {} })),
  placeCall: vi.fn(async () => {}),
  answer: vi.fn(async () => {}),
  pip: vi.fn(async () => {}),
  routes: vi.fn(async () => ({
    routes: [{ id: "r1", type: "EARPIECE", name: "Earpiece" }, { id: "r2", type: "SPEAKER", name: "Speaker" }],
    current: "r2",
  })),
}));
vi.mock("../call_probe/spikeCallPlugin", () => ({ SpikeCallPlugin: plugin }));

const spike = vi.hoisted(() => ({
  callSpike: { status: "idle", channelId: null, lastInvite: null, onUpdate: null, onVideo: null } as any,
}));
const real = vi.hoisted(() => ({ audioLevels: null as any }));
vi.mock("../call_probe/callSpike", async (importOriginal) => {
  real.audioLevels = (await importOriginal<typeof import("../call_probe/callSpike")>()).CallSpike.prototype.audioLevels;
  return {
    get callSpike() {
      return spike.callSpike;
    },
    benchSource: (sources: any[]) => sources.find((s) => s.app.username === "bench_phone"),
    spikeLog: () => {},
  };
});

import { mount } from "@odoo/owl";
import {
  CallSpikeComponent, PIP_CLASS, SILENCE_CEILING, SPEECH_FLOOR, accountLabel, meterFraction, meterZone, statusTone,
} from "../call_probe/call_spike_component";
import { setProbeActive } from "../call_probe/state";

const flush = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const settle = async () => {
  for (let i = 0; i < 4; i++) await flush();
};

const bench = {
  configId: "b",
  label: "srv",
  app: { username: "bench_phone", url: "https://192.0.2.10:18443" },
  creds: {},
};

let host: HTMLElement;
let app: { destroy(): void } | null = null;

/** Resolves once cond() holds, polling every 20 ms; throws after `ms`. */
async function until(cond: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("condition not met");
    await new Promise((r) => setTimeout(r, 20));
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A peer whose getStats returns a media-source level `sent` and an inbound-rtp level `received`. */
function fakePeer(levels: { sent: number; received: number }) {
  return {
    pc: {
      getStats: vi.fn(async () => new Map<string, any>([
        ["m", { type: "media-source", kind: "audio", audioLevel: levels.sent }],
        ["i", { type: "inbound-rtp", kind: "audio", audioLevel: levels.received }],
      ])),
    },
  };
}

/** Puts the mocked spike in call with one peer, then tells the page. */
async function inCall(levels = { sent: 0.25, received: 0.04 }) {
  const peer = fakePeer(levels);
  spike.callSpike.peers.set(9, peer);
  spike.callSpike.status = "in call";
  spike.callSpike.onUpdate();
  return { peer, levels };
}

function meter(id: "sent" | "received"): HTMLElement {
  const el = host.querySelector(`[role=meter][aria-labelledby=call-spike-meter-${id}]`);
  if (!el) throw new Error(`no meter ${id}`);
  return el as HTMLElement;
}

async function open(): Promise<void> {
  const env = { syncService: { chat: { sources: vi.fn(async () => [bench]) } } };
  const comp: any = await mount(CallSpikeComponent as any, host, { env } as any);
  app = comp.__owl__.app;
  await settle();
}

function button(label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
  if (!found) throw new Error(`no button « ${label} »`);
  return found as HTMLButtonElement;
}

describe("call spike page", () => {
  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    // A session whose boot found the probe's switch on
    setProbeActive(true);
    spike.callSpike.status = "idle";
    spike.callSpike.peers = new Map();
    spike.callSpike.audioLevels = real.audioLevels;
  });

  afterEach(() => {
    app?.destroy();
    app = null;
    host.remove();
  });

  it("keeps every label the measuring script names", async () => {
    await open();
    for (const label of ["Call", "Answer last invite", "Hang up", "Routes", "Pause WebView: off (app default)", "PiP"]) {
      expect(button(label)).toBeTruthy();
    }
    expect(button("EARPIECE: Earpiece")).toBeTruthy();
    expect(button("SPEAKER: Speaker")).toBeTruthy();
  });

  it("gives each call action its own class and puts the rest under Diagnostic", async () => {
    await open();
    expect(button("Call").classList).toContain("call-spike__btn--call");
    expect(button("Answer last invite").classList).toContain("call-spike__btn--answer");
    expect(button("Hang up").classList).toContain("call-spike__btn--hangup");
    for (const label of ["Routes", "Pause WebView: off (app default)", "PiP", "EARPIECE: Earpiece"]) {
      expect(button(label).classList).toContain("call-spike__btn--diag");
      expect(button(label).closest(".call-spike__buttons--diag")).not.toBeNull();
    }
    expect(button("Call").closest(".call-spike__buttons--diag")).toBeNull();
    expect(button("SPEAKER: Speaker").classList).toContain("call-spike__route--on");
    expect(button("EARPIECE: Earpiece").classList).not.toContain("call-spike__route--on");
    expect(host.querySelector(".call-spike__heading")?.textContent).toBe("Diagnostic");
  });

  it("names the account by user and server, and takes the channel id as a number", async () => {
    await open();
    const options = [...host.querySelectorAll("#call-spike-account option")].map((o) => o.textContent);
    expect(options).toEqual(["-", "bench_phone @ 192.0.2.10:18443"]);
    expect((host.querySelector("#call-spike-account") as HTMLSelectElement).value).toBe("b");
    const input = host.querySelector("#call-spike-channel") as HTMLInputElement;
    expect(input.type).toBe("number");
    expect(input.getAttribute("inputmode")).toBe("numeric");
    expect(host.querySelector("label[for=call-spike-channel]")?.textContent).toBe("Channel id");
  });

  it("ignores a second Call tap while the first is placing and joining", async () => {
    let joined!: () => void;
    spike.callSpike.join = vi.fn(() => new Promise<void>((r) => (joined = r)));
    plugin.placeCall.mockClear();
    await open();
    const input = host.querySelector("#call-spike-channel") as HTMLInputElement;
    input.value = "4";
    input.dispatchEvent(new Event("input"));
    button("Call").click();
    await settle();
    button("Call").click();
    button("Answer last invite").click();
    await settle();
    expect(plugin.placeCall).toHaveBeenCalledTimes(1);
    expect(spike.callSpike.join).toHaveBeenCalledTimes(1);
    joined();
    await settle();
    button("Call").click();
    await settle();
    expect(plugin.placeCall).toHaveBeenCalledTimes(2);
    joined();
    await settle();
  });

  it("removes a routes listener whose registration lands after unmount", async () => {
    let registered!: (h: { remove: () => Promise<void> }) => void;
    const remove = vi.fn(async () => {});
    plugin.addListener.mockImplementationOnce(() => new Promise((r) => (registered = r)));
    await open();
    app?.destroy();
    app = null;
    registered({ remove });
    await settle();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("colours the status block by state and hides the empty video", async () => {
    await open();
    expect(host.querySelector(".call-spike__status")?.classList).toContain("call-spike__status--idle");
    expect(host.querySelector(".call-spike__status-line")?.textContent).toBe("Status: idle");
    expect(host.querySelector("video")?.classList).toContain("call-spike__video--empty");
    expect(host.querySelector(".call-spike__media-note")).toBeNull();
    spike.callSpike.status = "in call";
    spike.callSpike.onUpdate();
    await settle();
    expect(host.querySelector(".call-spike__status")?.classList).toContain("call-spike__status--connected");
  });
});

describe("call spike PiP layout", () => {
  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    spike.callSpike.status = "idle";
    spike.callSpike.peers = new Map();
    plugin.addListener.mockClear();
    plugin.pip.mockClear();
  });

  afterEach(() => {
    app?.destroy();
    app = null;
    host.remove();
    document.documentElement.classList.remove(PIP_CLASS);
  });

  /** The page's "pipMode" listener, as registered with the plugin. */
  function pipMode(): (r: { active: boolean }) => void {
    const call = (plugin.addListener.mock.calls as unknown as [string, any][]).find(([e]) => e === "pipMode");
    if (!call) throw new Error("no pipMode listener");
    return call[1];
  }

  it("puts the PiP class on <html> while in PiP and removes it on exit", async () => {
    await open();
    const html = document.documentElement;
    expect(html.classList).not.toContain(PIP_CLASS);
    pipMode()({ active: true });
    expect(html.classList).toContain(PIP_CLASS);
    pipMode()({ active: false });
    expect(html.classList).not.toContain(PIP_CLASS);
  });

  it("removes the PiP class on unmount, and a late event does not put it back", async () => {
    const remove = vi.fn(async () => {});
    // The page registers two listeners: routes, then pipMode.
    plugin.addListener.mockImplementationOnce(async () => ({ remove })).mockImplementationOnce(async () => ({ remove }));
    await open();
    const listener = pipMode();
    listener({ active: true });
    app?.destroy();
    app = null;
    expect(document.documentElement.classList).not.toContain(PIP_CLASS);
    expect(remove).toHaveBeenCalledTimes(2);
    listener({ active: true });
    expect(document.documentElement.classList).not.toContain(PIP_CLASS);
  });

  it("asks PiP at the video's size, 0 by 0 before its first frame", async () => {
    await open();
    button("PiP").click();
    await settle();
    expect(plugin.pip).toHaveBeenLastCalledWith({ width: 0, height: 0 });
    const video = host.querySelector("video")!;
    Object.defineProperty(video, "videoWidth", { configurable: true, get: () => 640 });
    Object.defineProperty(video, "videoHeight", { configurable: true, get: () => 480 });
    button("PiP").click();
    await settle();
    expect(plugin.pip).toHaveBeenLastCalledWith({ width: 640, height: 480 });
  });
});

describe("call spike level meter", () => {
  let log: ReturnType<typeof vi.spyOn>;
  let visibility: DocumentVisibilityState;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    spike.callSpike.status = "idle";
    spike.callSpike.peers = new Map();
    spike.callSpike.audioLevels = real.audioLevels;
    log = vi.spyOn(console, "log");
    visibility = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  });

  afterEach(() => {
    app?.destroy();
    app = null;
    host.remove();
    log.mockRestore();
    delete (document as any).visibilityState;
  });

  it("shows no meter and reads no stats out of a call", async () => {
    const peer = fakePeer({ sent: 0.3, received: 0.3 });
    spike.callSpike.peers.set(9, peer);
    await open();
    await sleep(300);
    expect(host.querySelector("[role=meter]")).toBeNull();
    expect(peer.pc.getStats).not.toHaveBeenCalled();
  });

  it("fills the two bars from getStats in call, with their values and accessible attributes", async () => {
    await open();
    await inCall({ sent: 0.25, received: 0.04 });
    await until(() => host.querySelector("[role=meter]")?.getAttribute("aria-valuenow") === "0.25");
    const sent = meter("sent");
    const received = meter("received");
    expect(host.querySelector("#call-spike-meter-sent")?.textContent).toBe("Micro (sent)");
    expect(host.querySelector("#call-spike-meter-received")?.textContent).toBe("Peer (received)");
    for (const m of [sent, received]) {
      expect(m.getAttribute("aria-valuemin")).toBe("0");
      expect(m.getAttribute("aria-valuemax")).toBe("1");
    }
    expect(sent.getAttribute("aria-valuetext")).toBe("0.25, speech");
    expect(received.getAttribute("aria-valuenow")).toBe("0.04");
    expect(received.getAttribute("aria-valuetext")).toBe("0.04, between silence and speech");
    const values = [...host.querySelectorAll(".call-spike__meter-value")].map((e) => e.textContent);
    expect(values).toEqual(["0.25", "0.04"]);
    const width = (m: HTMLElement) => parseFloat((m.querySelector(".call-spike__meter-fill") as HTMLElement).style.width);
    expect(width(sent)).toBeCloseTo(meterFraction(0.25) * 100, 1);
    expect(width(received)).toBeCloseTo(meterFraction(0.04) * 100, 1);
  });

  it("follows a new reading", async () => {
    await open();
    const { levels } = await inCall({ sent: 0.25, received: 0.04 });
    await until(() => host.querySelector("[role=meter]")?.getAttribute("aria-valuenow") === "0.25");
    levels.sent = 0.01;
    await until(() => meter("sent").getAttribute("aria-valuenow") === "0.01");
    expect(meter("sent").getAttribute("aria-valuetext")).toBe("0.01, silence");
  });

  it("marks the silence ceiling and the speech floor on each bar, with their labels", async () => {
    await open();
    await inCall();
    await until(() => host.querySelector("[role=meter]") !== null);
    const silence = meterFraction(SILENCE_CEILING) * 100;
    const speech = meterFraction(SPEECH_FLOOR) * 100;
    for (const id of ["sent", "received"] as const) {
      const ticks = [...meter(id).querySelectorAll(".call-spike__meter-tick")] as HTMLElement[];
      expect(ticks.map((t) => parseFloat(t.style.left))).toEqual([
        expect.closeTo(silence, 1), expect.closeTo(speech, 1),
      ]);
      for (const t of ticks) expect(t.getAttribute("aria-hidden")).toBe("true");
    }
    const marks = [...host.querySelectorAll(".call-spike__meter-mark")] as HTMLElement[];
    expect(marks.map((m) => m.textContent)).toEqual(["silence ≤ 0.02", "speech ≥ 0.05"]);
    expect(parseFloat(marks[0].style.right)).toBeCloseTo(100 - silence, 1);
    expect(parseFloat(marks[1].style.left)).toBeCloseTo(speech, 1);
  });

  it("stops polling and removes the bars on hang-up", async () => {
    await open();
    const { peer } = await inCall();
    await until(() => peer.pc.getStats.mock.calls.length >= 2);
    spike.callSpike.status = "idle";
    spike.callSpike.onUpdate();
    await settle();
    const calls = peer.pc.getStats.mock.calls.length;
    await sleep(500);
    expect(peer.pc.getStats.mock.calls.length).toBe(calls);
    expect(host.querySelector("[role=meter]")).toBeNull();
  });

  it("stops polling on unmount", async () => {
    await open();
    const { peer } = await inCall();
    await until(() => peer.pc.getStats.mock.calls.length >= 2);
    app?.destroy();
    app = null;
    const calls = peer.pc.getStats.mock.calls.length;
    await sleep(500);
    expect(peer.pc.getStats.mock.calls.length).toBe(calls);
  });

  it("pauses while the document is hidden and resumes when visible", async () => {
    await open();
    const { peer } = await inCall();
    await until(() => peer.pc.getStats.mock.calls.length >= 1);
    visibility = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    await sleep(50);
    const calls = peer.pc.getStats.mock.calls.length;
    await sleep(500);
    expect(peer.pc.getStats.mock.calls.length).toBe(calls);
    visibility = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    await until(() => peer.pc.getStats.mock.calls.length > calls);
  });

  it("writes no [spike] line while polling", async () => {
    await open();
    const { peer } = await inCall();
    await until(() => peer.pc.getStats.mock.calls.length >= 3);
    expect(log.mock.calls.some((c) => String(c[0]).startsWith("[spike]"))).toBe(false);
  });
});

describe("call spike helpers", () => {
  it("maps an audioLevel to a bar fraction in decibels over 60 dB", () => {
    expect(meterFraction(null)).toBe(0);
    expect(meterFraction(0)).toBe(0);
    expect(meterFraction(-1)).toBe(0);
    expect(meterFraction(Number.NaN)).toBe(0);
    expect(meterFraction(0.001)).toBeCloseTo(0, 6);
    expect(meterFraction(0.0001)).toBe(0);
    expect(meterFraction(1)).toBe(1);
    expect(meterFraction(2)).toBe(1);
    expect(meterFraction(0.02)).toBeCloseTo(0.434, 3);
    expect(meterFraction(0.05)).toBeCloseTo(0.566, 3);
    expect(meterFraction(0.1)).toBeCloseTo(2 / 3, 6);
  });

  it("names the zone of a level against the m3 thresholds", () => {
    expect(meterZone(null)).toBe("no data");
    expect(meterZone(0.02)).toBe("silence");
    expect(meterZone(0.03)).toBe("between silence and speech");
    expect(meterZone(0.05)).toBe("speech");
  });

  it("maps each CallSpike status to a tone", () => {
    expect(statusTone("idle")).toBe("idle");
    expect(statusTone("no spike")).toBe("idle");
    expect(statusTone("joining")).toBe("pending");
    expect(statusTone("in call")).toBe("connected");
    expect(statusTone("microphone refused")).toBe("error");
    expect(statusTone("join failed")).toBe("error");
    expect(statusTone("SFU call, not supported")).toBe("error");
  });

  it("labels an account by user and host, the raw url when it does not parse", () => {
    expect(accountLabel({ app: { username: "bench_phone", url: "http://192.0.2.10:18069" } } as any))
      .toBe("bench_phone @ 192.0.2.10:18069");
    expect(accountLabel({ app: { username: "u", url: "not a url" } } as any)).toBe("u @ not a url");
  });
});
