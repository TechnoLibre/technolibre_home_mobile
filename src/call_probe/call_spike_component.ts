// The page of the phase 0 call probe, in a CALL_SPIKE=1 build only (vite.config.ts).
import { onMounted, onWillUnmount, useRef, useState, xml } from "@odoo/owl";
import type { PluginListenerHandle } from "@capacitor/core";

import { EnhancedComponent } from "../js/enhancedComponent";
import type { ChatSource } from "../services/chat/chatSources";
import { benchSource, callSpike, spikeLog, type AudioLevels } from "./callSpike";
import { SpikeCallPlugin, type SpikeRoute } from "./spikeCallPlugin";
import { probeActive } from "./state";
import "./call_spike_component.scss";

interface SpikeState {
  sources: { configId: string; label: string }[];
  configId: string;
  channelId: string;
  status: string;
  invite: string;
  routes: SpikeRoute[];
  currentRoute: string | null;
  pauseWebView: boolean;
  error: string;
  /** True once a remote video track is attached, until Hang up. */
  hasVideo: boolean;
  /** A playback failure of the remote video, shown small under it. */
  mediaNote: string;
  /** True while the status is « in call »: the level meter is shown. */
  meterOn: boolean;
  /** The meter's last reading, both null before the first poll. */
  levels: AudioLevels;
}

/**
 * Class of <html> while the activity is in picture-in-picture: the page's
 * stylesheet then hides the whole app (shell navigation included) and
 * fills the viewport with the remote video.
 */
export const PIP_CLASS = "call-spike-pip";

/** Highest audioLevel the m3 measurement counts as silence. */
export const SILENCE_CEILING = 0.02;
/** Lowest audioLevel the m3 measurement counts as speech. */
export const SPEECH_FLOOR = 0.05;
/** Level of an empty bar, in dB of full scale; 0 dB fills it. */
const METER_FLOOR_DB = -60;
/** Meter poll period: 5 readings a second. */
const METER_MS = 200;

/**
 * The bar fraction of an audioLevel, 0 to 1, on a decibel scale:
 * 20·log10(level) mapped linearly from METER_FLOOR_DB (empty) to 0 dB
 * (full). audioLevel is a linear amplitude, so a linear bar would hold
 * quiet speech (0.02 to 0.05) in its first 5 %; in decibels the silence
 * ceiling sits at 43 % and the speech floor at 57 %. Null, zero, negative
 * and non-finite levels give 0, levels above 1 give 1.
 */
export function meterFraction(level: number | null): number {
  if (level === null || !Number.isFinite(level) || level <= 0) return 0;
  const db = 20 * Math.log10(level);
  return Math.min(1, Math.max(0, 1 - db / METER_FLOOR_DB));
}

/** The zone of an audioLevel against the m3 thresholds, for the meter's spoken value. */
export function meterZone(level: number | null): string {
  if (level === null) return "no data";
  if (level <= SILENCE_CEILING) return "silence";
  if (level >= SPEECH_FLOOR) return "speech";
  return "between silence and speech";
}

/** A bar fraction as a CSS percentage with two decimals. */
function percent(fraction: number): number {
  return Math.round(fraction * 10000) / 100;
}

/** One bar of the meter, as the template reads it. */
interface MeterView {
  id: string;
  label: string;
  /** The level with two decimals, « - » before any reading. */
  text: string;
  /** aria-valuenow: the level with two decimals, 0 before any reading. */
  now: string;
  valueText: string;
  percent: number;
}

/** Colour family of the status block: idle grey, pending amber, connected green, error red. */
export type SpikeTone = "idle" | "pending" | "connected" | "error";

/** The tone of a CallSpike status string. */
export function statusTone(status: string): SpikeTone {
  if (status === "in call") return "connected";
  if (/refused|failed|not supported|error/i.test(status)) return "error";
  if (/joining|ringing|dialing|calling/i.test(status)) return "pending";
  return "idle";
}

/**
 * The option text of an account: its user and the host of its server with
 * the port ("bench_phone @ 192.0.2.10:18443"), the whole url when it does
 * not parse.
 */
export function accountLabel(src: Pick<ChatSource, "app">): string {
  let host = src.app.url;
  try {
    host = new URL(src.app.url).host;
  } catch {
    // Keeps the raw url
  }
  return `${src.app.username} @ ${host}`;
}

/**
 * Replaces the probe page's history entry by /options#call-probe and has
 * the router show it (popstate, as for Back): a Back from there does not
 * land on the page again.
 */
export function leaveProbePage(): void {
  history.replaceState({}, "", "/options#call-probe");
  window.dispatchEvent(new PopStateEvent("popstate"));
}

/**
 * /debug/call-spike: an account (bench_phone by default, none selected when
 * the phone has no such account), a channel id, Call / Answer last invite
 * (on the selected account only) / Hang up, then under « Diagnostic » one
 * button per Telecom route, Routes, the WebView pause switch and PiP, and
 * the first remote video track. While in call, a level meter under the
 * status shows the microphone as sent and the peers as received, read from
 * getStats five times a second. One control per line, every target at
 * least 56 px tall: the page is driven by hand during measurements, and the
 * measuring script names the buttons by their label.
 *
 * While the activity is in picture-in-picture (the plugin's "pipMode"
 * event), PIP_CLASS on <html> leaves only the remote video on screen; it
 * is removed when the activity leaves PiP and when the page unmounts.
 *
 * In a session whose boot left the probe off (probeActive), the page draws
 * nothing and leaves for the probe's row in Options (leaveProbePage).
 */
export class CallSpikeComponent extends EnhancedComponent {
  static template = xml`
    <div t-if="open" class="call-spike">
      <h1 class="call-spike__title">Call spike</h1>
      <div class="call-spike__field">
        <label class="call-spike__label" for="call-spike-account">Account</label>
        <select id="call-spike-account" class="call-spike__control" t-on-change="onAccount">
          <option value="" t-att-selected="!state.configId">-</option>
          <t t-foreach="state.sources" t-as="s" t-key="s.configId">
            <option t-att-value="s.configId" t-att-selected="s.configId === state.configId" t-esc="s.label"/>
          </t>
        </select>
      </div>
      <div class="call-spike__field">
        <label class="call-spike__label" for="call-spike-channel">Channel id</label>
        <input id="call-spike-channel" class="call-spike__control call-spike__control--number"
               type="number" inputmode="numeric" min="1" step="1"
               t-att-value="state.channelId" t-on-input="onChannel"/>
      </div>
      <div t-att-class="'call-spike__status call-spike__status--' + tone()" role="status">
        <div class="call-spike__status-line">Status: <t t-esc="state.status"/></div>
        <div t-if="state.invite" class="call-spike__invite">Invite: <t t-esc="state.invite"/></div>
      </div>
      <div t-if="state.meterOn" class="call-spike__meters">
        <t t-foreach="meters()" t-as="m" t-key="m.id">
          <div class="call-spike__meter">
            <div class="call-spike__meter-head">
              <span t-att-id="'call-spike-meter-' + m.id" class="call-spike__meter-label" t-esc="m.label"/>
              <span class="call-spike__meter-value" t-esc="m.text"/>
            </div>
            <div class="call-spike__meter-track" role="meter" aria-valuemin="0" aria-valuemax="1"
                 t-att-aria-labelledby="'call-spike-meter-' + m.id"
                 t-att-aria-valuenow="m.now" t-att-aria-valuetext="m.valueText">
              <div class="call-spike__meter-fill" t-att-style="'width: ' + m.percent + '%'"/>
              <span class="call-spike__meter-tick call-spike__meter-tick--silence" aria-hidden="true"
                    t-att-style="'left: ' + ticks.silence + '%'"/>
              <span class="call-spike__meter-tick call-spike__meter-tick--speech" aria-hidden="true"
                    t-att-style="'left: ' + ticks.speech + '%'"/>
            </div>
          </div>
        </t>
        <div class="call-spike__meter-scale">
          <span class="call-spike__meter-mark call-spike__meter-mark--silence"
                t-att-style="'right: ' + (100 - ticks.silence) + '%'">silence ≤ 0.02</span>
          <span class="call-spike__meter-mark call-spike__meter-mark--speech"
                t-att-style="'left: ' + ticks.speech + '%'">speech ≥ 0.05</span>
        </div>
      </div>
      <p t-if="state.error" class="call-spike__error" role="alert" t-esc="state.error"/>
      <div class="call-spike__buttons">
        <button type="button" class="call-spike__btn call-spike__btn--call" t-on-click="onCall">Call</button>
        <button type="button" class="call-spike__btn call-spike__btn--answer" t-on-click="onAnswer">Answer last invite</button>
        <button type="button" class="call-spike__btn call-spike__btn--hangup" t-on-click="onHangup">Hang up</button>
      </div>
      <h2 class="call-spike__heading">Diagnostic</h2>
      <div class="call-spike__buttons call-spike__buttons--diag">
        <t t-foreach="state.routes" t-as="r" t-key="r.id">
          <button type="button"
                  t-att-class="'call-spike__btn call-spike__btn--diag call-spike__btn--route' + (r.id === state.currentRoute ? ' call-spike__route--on' : '')"
                  t-att-aria-pressed="r.id === state.currentRoute ? 'true' : 'false'"
                  t-on-click="() => this.onRoute(r.id)" t-esc="r.type + ': ' + r.name"/>
        </t>
        <button type="button" class="call-spike__btn call-spike__btn--diag" t-on-click="onRefreshRoutes">Routes</button>
        <button type="button" class="call-spike__btn call-spike__btn--diag" t-on-click="onTogglePause"
                t-att-aria-pressed="state.pauseWebView ? 'true' : 'false'"
                t-esc="state.pauseWebView ? 'Pause WebView: on (onPause)' : 'Pause WebView: off (app default)'"/>
        <button type="button" class="call-spike__btn call-spike__btn--diag" t-on-click="onPip">PiP</button>
      </div>
      <video t-ref="video" t-att-class="'call-spike__video' + (state.hasVideo ? '' : ' call-spike__video--empty')"
             autoplay="autoplay" playsinline="playsinline" muted="muted" t-on-error="onVideoError"/>
      <p t-if="state.mediaNote" class="call-spike__media-note" t-esc="state.mediaNote"/>
    </div>
  `;

  /** Whether this session runs the probe, read once when the page is built. */
  readonly open = probeActive();
  declare state: SpikeState;
  video = useRef("video");
  private sources: ChatSource[] = [];
  private handles: PluginListenerHandle[] = [];
  /** Tick positions of the meter, in percent of the bar. */
  ticks = { silence: percent(meterFraction(SILENCE_CEILING)), speech: percent(meterFraction(SPEECH_FLOOR)) };
  private meterTimer: ReturnType<typeof setInterval> | null = null;
  private meterBusy = false;
  private unmounted = false;
  /** True while a Call or Answer places the native call and joins: a second tap is ignored. */
  private starting = false;
  private onVisibility = () => this.syncMeter();

  setup() {
    if (!this.open) {
      onMounted(() => leaveProbePage());
      return;
    }
    this.state = useState<SpikeState>({
      sources: [], configId: "", channelId: "", status: callSpike?.status ?? "no spike",
      invite: "", routes: [], currentRoute: null, pauseWebView: false, error: "",
      hasVideo: false, mediaNote: "", meterOn: false, levels: { sent: null, received: null },
    });
    onMounted(() => {
      document.addEventListener("visibilitychange", this.onVisibility);
      void this.init();
    });
    onWillUnmount(() => {
      this.unmounted = true;
      document.removeEventListener("visibilitychange", this.onVisibility);
      document.documentElement.classList.remove(PIP_CLASS);
      this.stopMeter();
      if (callSpike) {
        callSpike.onUpdate = null;
        callSpike.onVideo = null;
      }
      for (const h of this.handles) void h.remove();
    });
  }

  private async init(): Promise<void> {
    // Only the bench account is offered: a manual Call or Answer never
    // reaches a real Odoo server from this page.
    const bench = benchSource(await this.chatService.sources({ online: false }));
    this.sources = bench ? [bench] : [];
    this.state.sources = this.sources.map((s) => ({ configId: s.configId, label: accountLabel(s) }));
    this.state.configId = benchSource(this.sources)?.configId ?? "";
    if (callSpike) {
      callSpike.onUpdate = () => this.refresh();
      callSpike.onVideo = (track) => {
        const el = this.video.el as HTMLVideoElement | null;
        if (el && !el.srcObject) {
          el.srcObject = new MediaStream([track]);
          this.state.hasVideo = true;
          this.state.mediaNote = "";
          void el.play().catch((e) => {
            // An AbortError only says Hang up detached the stream first.
            if (!(e instanceof DOMException && e.name === "AbortError")) this.state.mediaNote = `video: ${String(e)}`;
          });
        }
      };
      if (callSpike.channelId !== null) this.state.channelId = String(callSpike.channelId);
    }
    this.refresh();
    await this.listen(() => SpikeCallPlugin.addListener("routes", (r) => {
      this.state.routes = r.routes;
      this.state.currentRoute = r.current;
    }));
    await this.listen(() => SpikeCallPlugin.addListener("pipMode", ({ active }) => this.setPipLayout(active)));
    void this.onRefreshRoutes();
  }

  /** Registers one plugin listener, removed on unmount; none without a native side. */
  private async listen(add: () => Promise<PluginListenerHandle>): Promise<void> {
    try {
      const handle = await add();
      // Unmounted during the await: onWillUnmount has already removed the others.
      if (this.unmounted) void handle.remove();
      else this.handles.push(handle);
    } catch {
      // No native side
    }
  }

  /**
   * Puts PIP_CLASS on <html> while the activity is in picture-in-picture
   * and removes it after; logs pip_layout {active, hasVideo}. Ignored
   * once the page is unmounted.
   */
  setPipLayout(active: boolean): void {
    if (this.unmounted) return;
    document.documentElement.classList.toggle(PIP_CLASS, active);
    spikeLog("pip_layout", { active, hasVideo: this.state.hasVideo });
  }

  private refresh(): void {
    this.state.status = callSpike?.status ?? "no spike";
    const inv = callSpike?.lastInvite;
    this.state.invite = inv ? `channel ${inv.channelId}, session ${inv.sessionId}` : "";
    this.syncMeter();
  }

  /**
   * Starts or stops the meter's poll after a status or visibility change:
   * it runs while the status is « in call », the page is mounted and the
   * document is not hidden. Out of a call the bars go and their reading is
   * cleared; a hidden document only pauses the poll.
   */
  private syncMeter(): void {
    const live = !this.unmounted && this.state.status === "in call";
    if (this.state.meterOn !== live) this.state.meterOn = live;
    if (!live) this.state.levels = { sent: null, received: null };
    const run = live && document.visibilityState !== "hidden";
    if (run && !this.meterTimer) {
      this.meterTimer = setInterval(() => void this.pollMeter(), METER_MS);
    } else if (!run) {
      this.stopMeter();
    }
  }

  private stopMeter(): void {
    if (this.meterTimer) clearInterval(this.meterTimer);
    this.meterTimer = null;
  }

  /**
   * One meter reading from CallSpike.audioLevels. A poll still waiting for
   * getStats makes the next tick skip, and a reading that lands after the
   * poll stopped is dropped, so a hang-up never leaves stale bars.
   */
  private async pollMeter(): Promise<void> {
    if (this.meterBusy || !callSpike) return;
    this.meterBusy = true;
    try {
      const levels = await callSpike.audioLevels();
      if (this.meterTimer) this.state.levels = levels;
    } catch {
      // No reading this tick
    } finally {
      this.meterBusy = false;
    }
  }

  /** The two bars: the microphone as sent, then what the peers send. */
  meters(): MeterView[] {
    const bar = (id: string, label: string, level: number | null): MeterView => ({
      id,
      label,
      text: level === null ? "-" : level.toFixed(2),
      now: (level ?? 0).toFixed(2),
      valueText: level === null ? "no data" : `${level.toFixed(2)}, ${meterZone(level)}`,
      percent: percent(meterFraction(level)),
    });
    return [
      bar("sent", "Micro (sent)", this.state.levels.sent),
      bar("received", "Peer (received)", this.state.levels.received),
    ];
  }

  tone(): SpikeTone {
    return statusTone(this.state.status);
  }

  /**
   * A playback error of the remote video element, as a small line: shown
   * only while a track is attached, an empty element has nothing to play.
   */
  onVideoError() {
    const el = this.video.el as HTMLVideoElement | null;
    if (!el?.srcObject) return;
    this.state.mediaNote = `video: ${el.error?.message || `error ${el.error?.code ?? "?"}`}`;
  }

  private source(): ChatSource | undefined {
    return this.sources.find((s) => s.configId === this.state.configId);
  }

  onAccount(ev: Event) {
    this.state.configId = (ev.target as HTMLSelectElement).value;
  }

  onChannel(ev: Event) {
    this.state.channelId = (ev.target as HTMLInputElement).value;
  }

  /** Runs a Call or Answer unless one is already running. */
  private async start(fn: () => Promise<void>): Promise<void> {
    if (this.starting) return;
    this.starting = true;
    try {
      await fn();
    } finally {
      this.starting = false;
    }
  }

  onCall(): Promise<void> {
    return this.start(() => this.call());
  }

  onAnswer(): Promise<void> {
    return this.start(() => this.answer());
  }

  private async call(): Promise<void> {
    const src = this.source();
    const channelId = Number(this.state.channelId);
    if (!callSpike || !src || !Number.isInteger(channelId) || channelId <= 0) {
      this.state.error = "account and channel id needed";
      return;
    }
    this.state.error = "";
    await this.native(() => SpikeCallPlugin.placeCall({ channelId }));
    await callSpike.join(src, channelId);
    void this.onRefreshRoutes();
  }

  private async answer(): Promise<void> {
    const inv = callSpike?.lastInvite;
    if (!callSpike || !inv) {
      this.state.error = "no invitation";
      return;
    }
    if (inv.configId !== this.state.configId) {
      this.state.error = "invitation of another account";
      return;
    }
    this.state.error = "";
    this.state.channelId = String(inv.channelId);
    await this.native(() => SpikeCallPlugin.answer({ channelId: inv.channelId }));
    if (!(await callSpike.answerLastInvite(this.source()))) this.state.error = "invitation of another account";
    void this.onRefreshRoutes();
  }

  async onHangup() {
    await callSpike?.leave();
    await this.native(() => SpikeCallPlugin.end());
    const el = this.video.el as HTMLVideoElement | null;
    if (el) el.srcObject = null;
    this.state.hasVideo = false;
    this.state.mediaNote = "";
  }

  async onRoute(id: string) {
    await this.native(() => SpikeCallPlugin.setRoute({ id }));
    spikeLog("route_requested", { route: id });
  }

  async onRefreshRoutes() {
    try {
      const r = await SpikeCallPlugin.routes();
      this.state.routes = r.routes;
      this.state.currentRoute = r.current;
    } catch {
      this.state.routes = [];
    }
  }

  async onTogglePause() {
    const pause = !this.state.pauseWebView;
    await this.native(() => SpikeCallPlugin.setPauseWebView({ pause }));
    this.state.pauseWebView = pause;
    spikeLog("pause_webview", { pause });
  }

  /** Enters PiP at the remote video's aspect ratio; width and height are 0 before its first frame. */
  async onPip() {
    const el = this.video.el as HTMLVideoElement | null;
    const width = el?.videoWidth ?? 0;
    const height = el?.videoHeight ?? 0;
    await this.native(() => SpikeCallPlugin.pip({ width, height }));
  }

  private async native(fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (e) {
      this.state.error = e instanceof Error ? e.message : String(e);
      spikeLog("native_error", { error: this.state.error });
    }
  }
}
