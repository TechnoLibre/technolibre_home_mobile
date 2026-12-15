// @vitest-environment jsdom
// The call probe is absent from a build without CALL_SPIKE=1 (the suite's
// build: @call-probe/* resolves to src/call_probe_off/, __CALL_SPIKE__ is
// false), present with it, and in a build with it runs only in a session
// whose boot found its switch on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@odoo/owl", async () => await import("../../node_modules/@odoo/owl/dist/owl.es.js"));

const plugin = vi.hoisted(() => ({
  enabled: vi.fn(async () => ({ enabled: false })),
  setEnabled: vi.fn(async () => {}),
  pendingJoin: vi.fn(async () => ({ channelId: null })),
  addListener: vi.fn(async () => ({ remove: async () => {} })),
}));
vi.mock("../call_probe/spikeCallPlugin", () => ({ SpikeCallPlugin: plugin }));

const started = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock("../call_probe/callSpike", () => ({
  callSpike: null,
  benchSource: () => undefined,
  spikeLog: () => {},
  startCallSpike: vi.fn(async (...args: unknown[]) => {
    started.calls.push(args);
    (args[1] as { rtcSink: unknown }).rtcSink = () => {};
  }),
}));

import { EventBus, mount } from "@odoo/owl";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";
import { StorageConstants } from "../constants/storage";
import { resetDevModeSession } from "../services/options/devMode";
import { Events } from "../constants/events";
import { routes } from "../js/routes";
import { OPTIONS_ROWS } from "../components/options/optionsRegistry";
import { OPTIONS_ICONS } from "../components/options/optionsIcons";
import { CALL_PROBE_FEATURE, FEATURE_TREE, type FeatureNode } from "../data/featureCatalog";
import { CALL_PROBE_TRANSLATIONS as frProbe, translations as fr } from "../i18n/fr";
import { CALL_PROBE_TRANSLATIONS as enProbe, translations as en } from "../i18n/en";
import { bootCallProbe as bootOff } from "../call_probe_off/boot";
import { bootCallProbe } from "../call_probe/boot";
import { CALL_PROBE_ROUTE, CALL_PROBE_ROUTES } from "../call_probe/routes";
import { CALL_PROBE_OPTIONS_ROWS } from "../call_probe/options";
import { probeActive, setProbeActive } from "../call_probe/state";
import { CallSpikeComponent } from "../call_probe/call_spike_component";
import { OptionsCallProbeComponent } from "../call_probe/options_call_probe_component";
import { DeveloperGateComponent, gateDeveloperRoutes } from "../components/options/developer/developer_gate_component";

function ids(nodes: FeatureNode[]): string[] {
  return nodes.flatMap((n) => [n.id, ...ids(n.children ?? [])]);
}

/** A chat service as the boot sees it: no tap yet, one source read. */
function chat() {
  return { rtcSink: null as unknown, sources: vi.fn(async () => []) };
}

/** The secure storage mock's entries, where developer mode keeps its key. */
const store = () => (SecureStoragePlugin as any)._store as Map<string, string>;

beforeEach(() => {
  // Developer mode on, as the probe's row needs it; a case turns it off
  store().set(StorageConstants.DEV_MODE_UNLOCKED_KEY, "true");
  resetDevModeSession();
  setProbeActive(false);
  started.calls = [];
  plugin.enabled.mockClear();
  plugin.setEnabled.mockClear();
  plugin.pendingJoin.mockClear();
});

describe("call probe, build without CALL_SPIKE=1", () => {
  it("has no probe route", () => {
    expect(routes.map((r) => r.pathname)).not.toContain("/debug/call-spike");
  });

  it("has no probe row in Options", () => {
    expect(OPTIONS_ROWS.map((r) => r.id)).not.toContain("call-probe");
  });

  it("has none of the probe's strings", () => {
    for (const key of Object.keys(frProbe)) {
      expect(fr[key], key).toBeUndefined();
      expect(en[key], key).toBeUndefined();
    }
  });

  it("has no probe node in the catalogue", () => {
    expect(ids(FEATURE_TREE)).not.toContain("chat.call-spike");
  });

  it("boots nothing: no switch read, no tap", async () => {
    const c = chat();
    await bootOff({} as any, c, () => {});
    expect(plugin.enabled).not.toHaveBeenCalled();
    expect(c.rtcSink).toBeNull();
  });

  it("has no tool that changes when developer mode goes off", () => {
    expect(OPTIONS_ROWS.filter((r) => r.onDevModeOff || r.devModeOffKey).map((r) => r.id)).toEqual([]);
  });
});

describe("call probe, build with CALL_SPIKE=1", () => {
  it("adds the probe page's route", () => {
    expect(CALL_PROBE_ROUTES).toEqual([{ pathname: "/debug/call-spike", component: CallSpikeComponent }]);
  });

  it("puts the probe page's route behind developer mode, as its row's page", () => {
    expect(CALL_PROBE_OPTIONS_ROWS[0].pages).toEqual([CALL_PROBE_ROUTE]);
    const [gated] = gateDeveloperRoutes(CALL_PROBE_ROUTES, [...OPTIONS_ROWS, ...CALL_PROBE_OPTIONS_ROWS]);
    expect(gated.component.prototype).toBeInstanceOf(DeveloperGateComponent);
    expect(gated.component.page).toBe(CallSpikeComponent);
  });

  it("adds one developer row, with its titles and an icon of its own", () => {
    expect(CALL_PROBE_OPTIONS_ROWS.map((r) => [r.id, r.section, r.kind, r.debugOnly])).toEqual([
      ["call-probe", "about", "panel", true],
    ]);
    const row = CALL_PROBE_OPTIONS_ROWS[0];
    expect(Object.keys(enProbe).sort()).toEqual(Object.keys(frProbe).sort());
    for (const dict of [frProbe, enProbe]) {
      expect(dict[row.titleKey]?.trim()).toBeTruthy();
      expect(dict[row.keywordsKey]?.trim()).toBeTruthy();
      expect(dict[row.purposeKey!]?.trim()).toBeTruthy();
    }
    expect(OPTIONS_ICONS[row.icon]).toMatch(/^M/);
    expect(OPTIONS_ROWS.map((r) => r.icon)).not.toContain(row.icon);
  });

  it("places the catalogue node under chat and adds the strings when the define is true", async () => {
    vi.resetModules();
    vi.stubGlobal("__CALL_SPIKE__", true);
    try {
      const { FEATURE_TREE: tree } = await import("../data/featureCatalog");
      const chatNode = tree.find((n) => n.id === "chat");
      expect(chatNode?.children?.map((n) => n.id)).toContain("chat.call-spike");
      const { translations } = await import("../i18n/fr");
      expect(translations["options.call_probe"]).toBe(frProbe["options.call_probe"]);
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});

describe("call probe, switch read at boot", () => {
  it("off: no boot hook, the chat tap untouched, the pending join not asked", async () => {
    plugin.enabled.mockResolvedValueOnce({ enabled: false });
    const c = chat();
    await bootCallProbe({} as any, c, () => {});
    expect(plugin.enabled).toHaveBeenCalledTimes(1);
    expect(started.calls).toEqual([]);
    expect(c.rtcSink).toBeNull();
    expect(plugin.pendingJoin).not.toHaveBeenCalled();
    expect(probeActive()).toBe(false);
  });

  it("without a native side: off", async () => {
    plugin.enabled.mockRejectedValueOnce(new Error("not implemented"));
    const c = chat();
    await bootCallProbe({} as any, c, () => {});
    expect(started.calls).toEqual([]);
    expect(probeActive()).toBe(false);
  });

  it("on: starts the probe with the boot's rpc, chat and navigate", async () => {
    plugin.enabled.mockResolvedValueOnce({ enabled: true });
    const c = chat();
    const rpc = {} as any;
    const navigate = () => {};
    await bootCallProbe(rpc, c, navigate);
    expect(started.calls).toEqual([[rpc, c, navigate]]);
    expect(c.rtcSink).toBeTypeOf("function");
    expect(probeActive()).toBe(true);
  });

  it("developer mode off: the probe stays off, its switch not read but turned off", async () => {
    store().delete(StorageConstants.DEV_MODE_UNLOCKED_KEY);
    const c = chat();
    await bootCallProbe({} as any, c, () => {});
    expect(plugin.enabled).not.toHaveBeenCalled();
    expect(plugin.setEnabled.mock.calls).toEqual([[{ enabled: false }]]);
    expect(started.calls).toEqual([]);
    expect(c.rtcSink).toBeNull();
    expect(probeActive()).toBe(false);
  });

  it("developer mode off, switch refused: logged, the probe off all the same", async () => {
    store().delete(StorageConstants.DEV_MODE_UNLOCKED_KEY);
    plugin.setEnabled.mockRejectedValueOnce(new Error("not implemented"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const c = chat();
      await bootCallProbe({} as any, c, () => {});
      expect(warn).toHaveBeenCalledTimes(1);
      expect(started.calls).toEqual([]);
      expect(probeActive()).toBe(false);
    } finally {
      warn.mockRestore();
    }
  });

  it("developer mode on: the switch is read, never written", async () => {
    plugin.enabled.mockResolvedValueOnce({ enabled: false });
    await bootCallProbe({} as any, chat(), () => {});
    expect(plugin.setEnabled).not.toHaveBeenCalled();
  });

  it("its row turns the switch off with developer mode, and says so in both dictionaries", async () => {
    const row = CALL_PROBE_OPTIONS_ROWS[0];
    await row.onDevModeOff!();
    expect(plugin.setEnabled.mock.calls).toEqual([[{ enabled: false }]]);
    expect(row.devModeOffKey).toBe("call_probe.dev_mode_off");
    for (const dict of [frProbe, enProbe]) expect(dict[row.devModeOffKey!]?.trim()).toBeTruthy();
    expect(frProbe[row.devModeOffKey!]).not.toBe(enProbe[row.devModeOffKey!]);
  });

  it("gives the catalogue node its route demo only while the probe runs", () => {
    expect(CALL_PROBE_FEATURE.demo?.kind).toBe("none");
    setProbeActive(true);
    expect(CALL_PROBE_FEATURE.demo).toEqual({ kind: "route", url: "/debug/call-spike" });
  });
});

describe("call probe page, probe off this session", () => {
  let host: HTMLElement;
  let app: { destroy(): void } | null = null;

  afterEach(() => {
    app?.destroy();
    app = null;
    host.remove();
  });

  it("draws nothing and replaces its entry by the probe's Options row", async () => {
    history.replaceState({}, "", "/debug/call-spike");
    const pops: string[] = [];
    const onPop = () => pops.push(location.pathname + location.hash);
    window.addEventListener("popstate", onPop);
    host = document.createElement("div");
    document.body.appendChild(host);
    const length = history.length;
    const comp: any = await mount(CallSpikeComponent as any, host, { env: {} } as any);
    app = comp.__owl__.app;
    await new Promise((r) => setTimeout(r, 20));
    window.removeEventListener("popstate", onPop);
    expect(host.querySelector(".call-spike")).toBeNull();
    expect(location.pathname + location.hash).toBe("/options#call-probe");
    expect(history.length).toBe(length);
    expect(pops).toEqual(["/options#call-probe"]);
  });
});

describe("call probe Options row", () => {
  let host: HTMLElement;
  let app: { destroy(): void } | null = null;

  /** Waits, up to a second, until `selector` is in the row: a render under load may take longer than one tick. */
  async function rendered(selector: string): Promise<void> {
    for (let i = 0; i < 100 && !host.querySelector(selector); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  afterEach(() => {
    app?.destroy();
    app = null;
    host.remove();
  });

  it("describes its box by both help lines", async () => {
    history.replaceState({}, "", "/options");
    host = document.createElement("div");
    document.body.appendChild(host);
    const comp: any = await mount(OptionsCallProbeComponent as any, host, { env: {}, props: {} } as any);
    app = comp.__owl__.app;
    comp.state.expanded = true;
    await rendered("#call-probe-enabled");
    const box = host.querySelector<HTMLInputElement>("#call-probe-enabled")!;
    const ids = box.getAttribute("aria-describedby")!.split(" ");
    const lines = ids.map((id) => host.querySelector<HTMLElement>(`#${id}`));
    expect(lines.every((p) => p?.classList.contains("options-check__hint"))).toBe(true);
    expect(lines.map((p) => p!.textContent!.trim().length > 0)).toEqual([true, true]);
  });

  it("folds on the common header and closes when another row opens", async () => {
    history.replaceState({}, "", "/options");
    host = document.createElement("div");
    document.body.appendChild(host);
    const eventBus = new EventBus();
    const comp: any = await mount(OptionsCallProbeComponent as any, host, { env: { eventBus }, props: {} } as any);
    app = comp.__owl__.app;
    const header = host.querySelector<HTMLElement>("#call-probe > .options-fold__header")!;
    expect(header.getAttribute("aria-controls")).toBe("options-call-probe__body");
    expect(header.querySelector(".options-fold__chevron svg")).not.toBeNull();
    const row = host.querySelector<HTMLElement>("#call-probe")!;
    const scroll = vi.fn();
    (row as any).scrollIntoView = scroll;
    header.click();
    await rendered("#options-call-probe__body");
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: "start" }));
    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(row.classList.contains("options-fold--open")).toBe(true);
    eventBus.dispatchEvent(new CustomEvent(Events.OPTIONS_FOLD_OPENED, { detail: { id: "sync" } }));
    for (let i = 0; i < 100 && host.querySelector("#options-call-probe__body"); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(host.querySelector("#options-call-probe__body")).toBeNull();
    expect(header.getAttribute("aria-expanded")).toBe("false");
  });

  /** Mounts the row unfolded, its router bus recording each navigation. */
  async function mountRow(): Promise<{ urls: string[] }> {
    history.replaceState({}, "", "/options");
    host = document.createElement("div");
    document.body.appendChild(host);
    const eventBus = new EventBus();
    const urls: string[] = [];
    eventBus.addEventListener(Events.ROUTER_NAVIGATION, (ev: Event) => {
      urls.push((ev as CustomEvent).detail.url);
    });
    const comp: any = await mount(OptionsCallProbeComponent as any, host, { env: { eventBus }, props: {} } as any);
    app = comp.__owl__.app;
    comp.state.expanded = true;
    await rendered("#call-probe-enabled");
    return { urls };
  }

  it("probe running: its Open button is enabled and opens the probe's page", async () => {
    setProbeActive(true);
    const { urls } = await mountRow();
    const button = host.querySelector<HTMLButtonElement>("#call-probe-open")!;
    expect(button.tagName).toBe("BUTTON");
    expect(button.type).toBe("button");
    expect(button.classList.contains("options-camera-stream__button")).toBe(true);
    expect(button.disabled).toBe(false);
    expect(button.hasAttribute("aria-describedby")).toBe(false);
    expect(host.querySelector("#call-probe-open-hint")).toBeNull();
    expect(button.textContent!.trim()).toBe("call_probe.open");
    button.click();
    expect(CALL_PROBE_ROUTE).toBe("/debug/call-spike");
    expect(urls).toEqual(["/debug/call-spike"]);
  });

  it("probe stopped: its Open button is disabled and described by the line saying why", async () => {
    const { urls } = await mountRow();
    const button = host.querySelector<HTMLButtonElement>("#call-probe-open")!;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-describedby")).toBe("call-probe-open-hint");
    const hint = host.querySelector<HTMLElement>("#call-probe-open-hint")!;
    expect(hint.classList.contains("options-camera-stream__setting-hint")).toBe(true);
    expect(hint.textContent!.trim()).toBe("call_probe.open_hint");
    button.click();
    expect(urls).toEqual([]);
  });

  it("names its Open button and its line in both dictionaries", () => {
    for (const dict of [frProbe, enProbe]) {
      expect(dict["call_probe.open"]).toContain("/debug/call-spike");
      expect(dict["call_probe.open_hint"]?.trim()).toBeTruthy();
    }
    expect(frProbe["call_probe.open_hint"]).not.toBe(enProbe["call_probe.open_hint"]);
  });
});
