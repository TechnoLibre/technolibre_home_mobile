// The phase 0 call probe, in a CALL_SPIKE=1 build only (vite.config.ts): the
// smallest Odoo 18 P2P voice call the WebView can hold, so the phase 0
// gate measures the platform and not a design. Ported in spirit from
// Odoo 18 mail/static/src/discuss/call/common/peer_to_peer.js (LGPL-3.0).
//
// Every measurable event is one console line `[spike] {"t":…,"kind":…}`;
// debug builds forward the console to logcat (ConsoleLogChromeClient).

import type { OdooRpcClient } from "../services/odoo/odooRpcClient";
import type { ChatSource } from "../services/chat/chatSources";
import { SpikeCallPlugin } from "./spikeCallPlugin";

const DEFAULT_ICE: RTCIceServer[] = [
  { urls: ["stun:stun1.l.google.com:19302", "stun:stun2.l.google.com:19302"] },
];
/** Transceiver kinds in Odoo's order: 0 audio, 1 camera, 2 screen. */
const ORDER: ("audio" | "video")[] = ["audio", "video", "video"];
const BATCH_MS = 100;
const PING_MS = 30000;
const STATS_MS = 10000;
const FIRST_AUDIO_POLL_MS = 250;

/**
 * The console reached through globalThis: the production build drops every
 * `console.*` call (vite esbuild.drop), a `globalThis.console.*` call is
 * kept, so the `[spike]` lines reach logcat from an `npm run build` APK.
 */
const spikeConsole = (globalThis as unknown as { console: Console }).console;

/** Writes one `[spike]` line: the time in ms, the kind, then the extra fields. */
export function spikeLog(kind: string, extra: Record<string, unknown> = {}): void {
  spikeConsole.log(`[spike] ${JSON.stringify({ t: Date.now(), kind, ...extra })}`);
}

interface SpikePeer {
  id: number;
  pc: RTCPeerConnection;
  dc: RTCDataChannel;
  sequence: number;
  isBuildingOffer: boolean;
  isBuildingAnswer: boolean;
  audio: HTMLAudioElement | null;
}

/** The media counters of one `stats` line; see CallSpike.audioCounters. */
interface AudioCounters {
  in: number;
  inE: number;
  out: number;
  lost: number;
  srcLevel: number | null;
  srcE: number | null;
  outE: number | null;
  /** Sum of the inbound-rtp video framesDecoded over the peers, null when no report carries it. */
  videoFramesDecoded: number | null;
}

/** The meter's levels; see CallSpike.audioLevels. */
export interface AudioLevels {
  sent: number | null;
  received: number | null;
}

/** The larger of a running maximum and a stats field: the field when the maximum is null, the maximum when the field is not a number. */
function maxOf(a: number | null, b: unknown): number | null {
  return typeof b === "number" ? Math.max(a ?? b, b) : a;
}

interface Outgoing {
  event: string;
  targets: number[];
  payload?: unknown;
}

export interface SpikeInvite {
  configId: string;
  channelId: number;
  sessionId: number;
}

/** Ids of an Odoo store relation: a list of ids or records, or [["ADD"|"DELETE", ids]] commands. */
function relationIds(value: unknown): { add: number[]; del: number[]; replace: number[] | null } {
  const idOf = (v: any): number => (typeof v === "number" ? v : Number(v?.id));
  const out = { add: [] as number[], del: [] as number[], replace: null as number[] | null };
  if (!Array.isArray(value)) return out;
  if (value.every((c) => Array.isArray(c) && typeof c[0] === "string")) {
    for (const [cmd, ids] of value as [string, unknown[]][]) {
      const list = (Array.isArray(ids) ? ids : [ids]).map(idOf).filter(Number.isFinite);
      if (cmd === "ADD") out.add.push(...list);
      else if (cmd === "DELETE") out.del.push(...list);
    }
    return out;
  }
  out.replace = value.map(idOf).filter(Number.isFinite);
  return out;
}

/**
 * One call at a time. join() asks the microphone, calls join_call and
 * offers to every session already there with one new sequence; offers
 * received from the bus are answered with Odoo's three transceivers; the
 * data channel sends info then broadcast {sequence}; a ping goes every
 * 30 s; leave() closes the peers and calls leave_call.
 *
 * join() and leave() run one at a time on one chain, in call order, so a
 * leave asked during a join (Hang up, Telecom's ended, the server's ended)
 * runs once that join has stopped and undoes all of it. A join that sees a
 * newer request after one of its awaits stops there and leaves what it
 * holds (microphone, server session) to that request. The call's three
 * timers are owned by one call number: startTimers() clears any running
 * set first, reset() clears them and bumps the number, and a timer
 * callback or getStats poll of an older number logs nothing.
 */
export class CallSpike {
  src: ChatSource | null = null;
  channelId: number | null = null;
  selfId: number | null = null;
  lastInvite: SpikeInvite | null = null;
  /** Called on each status change and each remote video track, for the page. */
  onUpdate: (() => void) | null = null;
  onVideo: ((track: MediaStreamTrack) => void) | null = null;
  status = "idle";

  private sessions = new Set<number>();
  private sequences = new Map<number, number>();
  private peers = new Map<number, SpikePeer>();
  private mic: MediaStreamTrack | null = null;
  private iceServers: RTCIceServer[] = DEFAULT_ICE;
  private outgoing = new Map<string, Outgoing>();
  private noteId = 0;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private firstAudioTimer: ReturnType<typeof setInterval> | null = null;
  private inbound: Promise<void> = Promise.resolve();
  /** The chain join and leave run on; its tail never rejects. */
  private ops: Promise<void> = Promise.resolve();
  /** Bumped by each join and leave request: a join seeing another value after an await has been superseded. */
  private requests = 0;
  /** "configId:channelId" of the call the last request asked for, null after leave(): joining it again is a no-op. */
  private wanted: string | null = null;
  /** Number of the running call's timers, bumped by startTimers and reset. */
  private callNo = 0;
  /** True once first_audio is logged for the running call. */
  private firstAudioDone = false;
  private static sequenceCounter = 1;

  constructor(private rpc: OdooRpcClient) {}

  private setStatus(s: string): void {
    this.status = s;
    this.onUpdate?.();
  }

  private call(path: string, params: Record<string, unknown>): Promise<any> {
    const src = this.src;
    if (!src) return Promise.reject(new Error("no account"));
    return this.rpc.callWithAuth(src.creds, (sid) => this.rpc.jsonRoute(src.creds.odooUrl, sid, path, params));
  }

  /**
   * True from a join request until leave(): the call is being joined or
   * held. Telecom's ended listener leaves only then.
   */
  get engaged(): boolean {
    return this.wanted !== null || this.channelId !== null;
  }

  /**
   * Joins the channel's call on the account and offers to every session
   * present. A join of the call already joined or being joined returns the
   * pending chain without a second getUserMedia or join_call.
   */
  join(src: ChatSource, channelId: number): Promise<void> {
    const key = `${src.configId}:${channelId}`;
    if (this.wanted === key) return this.ops;
    this.wanted = key;
    const request = ++this.requests;
    return this.enqueue(() => this.doJoin(src, channelId, key, request));
  }

  /** Leaves the call after any join already asked for; also when idle (only logs left). */
  leave(): Promise<void> {
    this.wanted = null;
    ++this.requests;
    return this.enqueue(() => this.doLeave());
  }

  /** Runs op after every op already queued; the returned promise carries its outcome. */
  private enqueue(op: () => Promise<void>): Promise<void> {
    const run = this.ops.then(op);
    this.ops = run.catch(() => {});
    return run;
  }

  /** Clears the wanted call after a failed join, unless a newer request replaced it. */
  private dropWanted(key: string): void {
    if (this.wanted === key) this.wanted = null;
  }

  private async doJoin(src: ChatSource, channelId: number, key: string, request: number): Promise<void> {
    const superseded = () => request !== this.requests;
    if (this.channelId !== null) await this.doLeave();
    if (superseded()) return;
    this.src = src;
    this.channelId = channelId;
    this.setStatus("joining");
    spikeLog("join_start", { channelId });
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      this.mic = stream.getAudioTracks()[0] ?? null;
      if (this.mic) watchMic(this.mic);
    } catch (e) {
      if (superseded()) return;
      spikeLog("mic_refused", { error: String(e) });
      this.dropWanted(key);
      this.reset();
      this.setStatus("microphone refused");
      return;
    }
    if (superseded()) return; // The next request stops the microphone
    let data: any;
    try {
      data = await this.call("/mail/rtc/channel/join_call", {
        channel_id: channelId,
        check_rtc_session_ids: [],
        camera: false,
      });
    } catch (e) {
      if (superseded()) return;
      spikeLog("join_failed", { error: String(e) });
      this.dropWanted(key);
      this.stopMic();
      this.reset();
      this.setStatus("join failed");
      return;
    }
    const rtc = data?.Rtc ?? {};
    // Set before the superseded check: the next request's leave_call
    // then removes the session join_call just made.
    this.selfId = Number(rtc.selfSession);
    if (superseded()) return;
    if (rtc.serverInfo) {
      spikeLog("sfu_refused");
      this.dropWanted(key);
      await this.doLeave();
      this.setStatus("SFU call, not supported");
      return;
    }
    this.iceServers = Array.isArray(rtc.iceServers) && rtc.iceServers.length ? rtc.iceServers : DEFAULT_ICE;
    this.applyStore(data);
    spikeLog("joined", { channelId, self: this.selfId, sessions: [...this.sessions] });
    const sequence = CallSpike.sequenceCounter++;
    for (const id of this.sessions) {
      if (id !== this.selfId) this.createPeer(id, sequence);
    }
    this.startTimers();
    this.setStatus("in call");
  }

  /** Starts the call's ping, stats and first-audio timers under a new call number, after clearing any running set. */
  private startTimers(): void {
    this.stopTimers();
    const call = ++this.callNo;
    this.firstAudioDone = false;
    this.pingTimer = setInterval(() => void this.ping(call), PING_MS);
    this.statsTimer = setInterval(() => void this.logStats(call), STATS_MS);
    this.firstAudioTimer = setInterval(() => void this.watchFirstAudio(call), FIRST_AUDIO_POLL_MS);
  }

  private stopTimers(): void {
    for (const t of [this.pingTimer, this.statsTimer, this.firstAudioTimer]) if (t) clearInterval(t);
    this.pingTimer = this.statsTimer = this.firstAudioTimer = null;
  }

  /**
   * Answers the last invitation the bus brought, only when it came on the
   * selected account: an invitation of another account is left alone and
   * false is returned.
   */
  async answerLastInvite(selected: ChatSource | undefined): Promise<boolean> {
    const inv = this.lastInvite;
    if (!inv || !selected || inv.configId !== selected.configId) return false;
    await this.join(selected, inv.channelId);
    return true;
  }

  /**
   * Closes the peers, posts leave_call for the session held, stops the
   * microphone and resets. selfId is cleared before leave_call is awaited:
   * the server's ended echo of that session, which can arrive during the
   * await, then matches no live session in onBus.
   */
  private async doLeave(): Promise<void> {
    const channelId = this.channelId;
    const self = this.selfId;
    this.selfId = null;
    for (const id of [...this.peers.keys()]) this.closePeer(id);
    if (channelId !== null && self !== null) {
      try {
        await this.call("/mail/rtc/channel/leave_call", { channel_id: channelId });
      } catch (e) {
        spikeLog("leave_failed", { error: String(e) });
      }
    }
    this.stopMic();
    this.reset();
    spikeLog("left", { channelId });
    this.setStatus("idle");
  }

  private stopMic(): void {
    this.mic?.stop();
    this.mic = null;
  }

  private reset(): void {
    this.stopTimers();
    this.callNo++;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    this.outgoing.clear();
    this.sessions.clear();
    this.sequences.clear();
    this.channelId = null;
    this.selfId = null;
  }

  // ─── Bus ──────────────────────────────────────────────────────────────────

  /**
   * The raw bus notifications of an account, from ChatService.rtcSink.
   * Only the call's account (this.src) reaches the peers, the ended and the
   * sfu_hot_swap branches; mail.record/insert records the invitations of
   * every account, for answerLastInvite to pick the selected one.
   */
  onBus(configId: string, type: string, payload: any): void {
    if (type === "discuss.channel.rtc.session/peer_notification") {
      if (configId !== this.src?.configId) return;
      const sender = Number(payload?.sender);
      for (const content of payload?.notifications ?? []) {
        this.inbound = this.inbound.then(() => this.handleNotification(sender, content)).catch((e) =>
          spikeLog("notification_error", { error: String(e) }));
      }
    } else if (type === "mail.record/insert") {
      for (const ch of payload?.["discuss.channel"] ?? []) {
        if (ch?.rtcInvitingSession) {
          const sessionId = Number(ch.rtcInvitingSession?.id ?? ch.rtcInvitingSession);
          this.lastInvite = { configId, channelId: Number(ch.id), sessionId };
          spikeLog("invite", { channelId: Number(ch.id), session: sessionId });
          this.onUpdate?.();
        }
      }
      if (configId === this.src?.configId) this.applyStore(payload);
    } else if (type === "discuss.channel.rtc.session/ended") {
      if (configId !== this.src?.configId) return;
      // Acts only on the live session: doLeave clears selfId before its
      // leave_call, so the echo of a session being left matches nothing,
      // even when a join queued behind that leave has set wanted again.
      if (this.wanted !== null && Number(payload?.sessionId) === this.selfId) {
        spikeLog("ended_by_server");
        void this.leave().then(() => SpikeCallPlugin.end().catch(() => {}));
      }
    } else if (type === "discuss.channel.rtc.session/sfu_hot_swap") {
      if (configId !== this.src?.configId) return;
      if (this.channelId !== null) {
        spikeLog("sfu_refused");
        void this.leave().then(() => SpikeCallPlugin.end().catch(() => {}));
      }
    }
  }

  /** Follows the rtcSessions of the call's channel in store data; a session gone closes its peer. */
  private applyStore(data: any): void {
    for (const ch of data?.["discuss.channel"] ?? []) {
      if (Number(ch?.id) !== this.channelId || !("rtcSessions" in ch)) continue;
      const r = relationIds(ch.rtcSessions);
      if (r.replace) {
        for (const id of [...this.sessions]) if (!r.replace.includes(id)) r.del.push(id);
        r.add.push(...r.replace);
      }
      for (const id of r.add) this.sessions.add(id);
      for (const id of r.del) {
        this.sessions.delete(id);
        if (this.peers.has(id)) {
          spikeLog("session_gone", { session: id });
          this.closePeer(id);
        }
      }
    }
  }

  private async handleNotification(sender: number, content: string): Promise<void> {
    const { event, channelId, payload } = JSON.parse(content);
    if (channelId !== this.channelId || this.selfId === null) return;
    let peer = this.peers.get(sender);
    if (event !== "offer" && !peer) return;
    switch (event) {
      case "offer": {
        const known = this.sequences.get(sender) ?? 0;
        if (!(payload.sequence >= known)) {
          spikeLog("offer_rejected", { from: sender, sequence: payload.sequence });
          return;
        }
        if (!peer) peer = this.createPeer(sender, payload.sequence);
        const pc = peer.pc;
        if (pc.signalingState === "have-remote-offer") return;
        const isStable = pc.signalingState === "stable" || peer.isBuildingAnswer;
        const collision = !isStable || peer.isBuildingOffer;
        if (collision && sender > this.selfId) {
          spikeLog("rollback", { from: sender });
          await pc.setLocalDescription({ type: "rollback" });
        }
        await pc.setRemoteDescription(payload.sdp);
        if (pc.getTransceivers().length === 0) {
          for (const kind of ORDER) pc.addTransceiver(kind);
        }
        const transceivers = pc.getTransceivers();
        for (let i = 0; i < ORDER.length && i < transceivers.length; i++) {
          const track = i === 0 ? this.mic : null;
          await transceivers[i].sender.replaceTrack(track);
          transceivers[i].direction = track ? "sendrecv" : "recvonly";
        }
        peer.isBuildingAnswer = true;
        try {
          await pc.setLocalDescription(await pc.createAnswer());
        } finally {
          peer.isBuildingAnswer = false;
        }
        spikeLog("answer_sent", { to: sender, mlines: transceivers.length });
        this.queue("answer", [sender], { sdp: pc.localDescription });
        break;
      }
      case "answer": {
        const pc = peer!.pc;
        if (pc.signalingState === "stable" || pc.signalingState === "have-remote-offer") return;
        await pc.setRemoteDescription(payload.sdp);
        spikeLog("answer_received", { from: sender });
        break;
      }
      case "ice-candidate":
        try {
          await peer!.pc.addIceCandidate(payload.candidate);
        } catch (e) {
          spikeLog("ice_candidate_error", { error: String(e) });
        }
        break;
      case "disconnect":
        spikeLog("peer_disconnect", { from: sender });
        this.closePeer(sender);
        break;
      case "broadcast":
      case "info":
        this.onDataMessage(sender, event, payload);
        break;
    }
  }

  // ─── Peers ────────────────────────────────────────────────────────────────

  private createPeer(id: number, sequence: number): SpikePeer {
    this.closePeer(id);
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const dc = pc.createDataChannel("notifications", { negotiated: true, id: 1 });
    const peer: SpikePeer = { id, pc, dc, sequence, isBuildingOffer: false, isBuildingAnswer: false, audio: null };
    this.peers.set(id, peer);
    pc.addEventListener("icecandidate", (e) => {
      if (e.candidate && this.peers.get(id) === peer) this.queue("ice-candidate", [id], { candidate: e.candidate });
    });
    pc.addEventListener("negotiationneeded", async () => {
      peer.isBuildingOffer = true;
      try {
        await pc.setLocalDescription(await pc.createOffer());
      } catch (e) {
        spikeLog("offer_error", { to: id, error: String(e) });
        return;
      } finally {
        peer.isBuildingOffer = false;
      }
      if (this.peers.get(id) !== peer) return;
      spikeLog("offer_sent", { to: id, sequence: peer.sequence });
      this.queue("offer", [id], { sdp: pc.localDescription, sequence: peer.sequence });
    });
    pc.addEventListener("iceconnectionstatechange", () =>
      spikeLog("ice_state", { peer: id, state: pc.iceConnectionState }));
    pc.addEventListener("track", ({ track, transceiver }) => {
      if (this.peers.get(id) !== peer) return;
      const index = pc.getTransceivers().indexOf(transceiver);
      spikeLog("track", { peer: id, kind: track.kind, index });
      if (track.kind === "audio") {
        // One element per peer: the previous track's element stops playing.
        detachAudio(peer.audio);
        const audio = new Audio();
        audio.autoplay = true;
        audio.srcObject = new MediaStream([track]);
        void audio.play().catch((e) => spikeLog("audio_play_error", { error: String(e) }));
        peer.audio = audio;
      } else if (track.kind === "video") {
        this.onVideo?.(track);
      }
    });
    dc.addEventListener("open", () => {
      if (dc.readyState !== "open") return;
      dc.send(JSON.stringify({
        event: "info",
        channelId: this.channelId,
        payload: {
          isSelfMuted: false, isRaisingHand: false, isDeaf: false,
          isTalking: false, isCameraOn: false, isScreenSharingOn: false,
        },
      }));
      dc.send(JSON.stringify({ event: "broadcast", channelId: this.channelId, payload: { sequence: peer.sequence } }));
      spikeLog("datachannel_open", { peer: id });
    });
    dc.addEventListener("message", (e) => {
      try {
        const { event, channelId, payload } = JSON.parse(String(e.data));
        if (channelId === this.channelId) this.onDataMessage(id, event, payload);
      } catch {
        // Not a JSON message: ignored
      }
    });
    return peer;
  }

  private onDataMessage(from: number, event: string, payload: any): void {
    if (event === "broadcast" && typeof payload?.sequence === "number") {
      if ((this.sequences.get(from) ?? 0) < payload.sequence) this.sequences.set(from, payload.sequence);
    } else if (event === "info") {
      spikeLog("peer_info", { peer: from, muted: Boolean(payload?.isSelfMuted) });
    }
  }

  private closePeer(id: number): void {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    detachAudio(peer.audio);
    peer.audio = null;
    try {
      peer.dc.close();
      peer.pc.close();
    } catch {
      // Already closed
    }
  }

  // ─── Outgoing notifications, ping, stats ─────────────────────────────────

  /** Queues one peer notification; offers keep only the latest per target. Sent in a 100 ms batch. */
  private queue(event: string, targets: number[], payload?: unknown): void {
    const key = event === "offer" ? `offer:${targets[0]}` : String(++this.noteId);
    this.outgoing.set(key, { event, targets, payload });
    if (!this.flushTimer) this.flushTimer = setTimeout(() => void this.flush(), BATCH_MS);
  }

  private async flush(): Promise<void> {
    this.flushTimer = null;
    if (this.selfId === null || this.outgoing.size === 0) return;
    const batch = [...this.outgoing.entries()];
    this.outgoing.clear();
    const peer_notifications = batch.map(([, n]) => [
      this.selfId,
      n.targets,
      JSON.stringify({ event: n.event, channelId: this.channelId, payload: n.payload }),
    ]);
    try {
      await this.call("/mail/rtc/session/notify_call_members", { peer_notifications });
    } catch (e) {
      spikeLog("notify_failed", { error: String(e), count: batch.length });
      for (const [k, n] of batch) if (!this.outgoing.has(k)) this.outgoing.set(k, n);
      if (!this.flushTimer) this.flushTimer = setTimeout(() => void this.flush(), 1000);
    }
  }

  private async ping(call: number): Promise<void> {
    if (call !== this.callNo || this.channelId === null || this.selfId === null) return;
    spikeLog("ping");
    try {
      const data = await this.call("/discuss/channel/ping", {
        channel_id: this.channelId,
        rtc_session_id: this.selfId,
        check_rtc_session_ids: [...this.sessions],
      });
      if (call === this.callNo) this.applyStore(data);
    } catch (e) {
      spikeLog("ping_failed", { error: String(e) });
    }
  }

  /**
   * Sums the audio counters of every peer: inbound packets, energy and
   * losses, outbound packets. The uplink fields read the microphone before
   * the encoder: srcLevel and srcE are the highest `media-source` audioLevel
   * and totalAudioEnergy over the peers (every peer sends the same track),
   * outE sums the outbound-rtp totalAudioEnergy the browser may add. Each
   * uplink field is null when no report carries it. videoFramesDecoded
   * sums the inbound-rtp video framesDecoded (the peer's camera as decoded
   * here), null when no report carries it. A peer whose getStats rejects,
   * closed between two polls, is skipped.
   */
  private async audioCounters(): Promise<AudioCounters> {
    const sum: AudioCounters = {
      in: 0, inE: 0, out: 0, lost: 0, srcLevel: null, srcE: null, outE: null, videoFramesDecoded: null,
    };
    for (const peer of [...this.peers.values()]) {
      let report: RTCStatsReport;
      try {
        report = await peer.pc.getStats();
      } catch {
        continue;
      }
      report.forEach((s: any) => {
        if (s.kind === "video" && s.type === "inbound-rtp" && typeof s.framesDecoded === "number") {
          sum.videoFramesDecoded = (sum.videoFramesDecoded ?? 0) + s.framesDecoded;
        }
        if (s.kind !== "audio") return;
        if (s.type === "inbound-rtp") {
          sum.in += s.packetsReceived ?? 0;
          sum.inE += s.totalAudioEnergy ?? 0;
          sum.lost += s.packetsLost ?? 0;
        } else if (s.type === "outbound-rtp") {
          sum.out += s.packetsSent ?? 0;
          if (typeof s.totalAudioEnergy === "number") sum.outE = (sum.outE ?? 0) + s.totalAudioEnergy;
        } else if (s.type === "media-source") {
          sum.srcLevel = maxOf(sum.srcLevel, s.audioLevel);
          sum.srcE = maxOf(sum.srcE, s.totalAudioEnergy);
        }
      });
    }
    return sum;
  }

  /**
   * The two levels of the page's meter, each 0 to 1 (linear amplitude,
   * 1 = full scale) or null when no report carries one: `sent` is the
   * highest `media-source` audio audioLevel over the peers (the microphone
   * before the encoder), `received` the highest `inbound-rtp` audio
   * audioLevel (what a peer's track plays). A peer whose getStats rejects,
   * closed between two polls, is skipped. Reads getStats only, logs
   * nothing: the page polls it several times a second.
   */
  async audioLevels(): Promise<AudioLevels> {
    const out: AudioLevels = { sent: null, received: null };
    for (const peer of [...this.peers.values()]) {
      let report: RTCStatsReport;
      try {
        report = await peer.pc.getStats();
      } catch {
        continue;
      }
      report.forEach((s: any) => {
        if (s.kind !== "audio") return;
        if (s.type === "media-source") out.sent = maxOf(out.sent, s.audioLevel);
        else if (s.type === "inbound-rtp") out.received = maxOf(out.received, s.audioLevel);
      });
    }
    return out;
  }

  /**
   * The 10 s `stats` line: the audio counters and videoFramesDecoded,
   * then the microphone track's muted, enabled and readyState (null
   * without a track). Dropped when the call `call` ended while getStats
   * ran.
   */
  private async logStats(call: number): Promise<void> {
    const counters = await this.audioCounters();
    if (call !== this.callNo) return;
    const mic = this.mic;
    spikeLog("stats", {
      ...counters,
      micMuted: mic ? mic.muted : null,
      micEnabled: mic ? mic.enabled : null,
      micState: mic ? mic.readyState : null,
    });
  }

  /**
   * One poll for the call's first inbound audio packet: logs first_audio
   * once per call and stops the poll. Polls overlap when getStats is
   * slower than the poll period; the check after the await keeps the line
   * to the first of them, and to the call that started the poll.
   */
  private async watchFirstAudio(call: number): Promise<void> {
    if (call !== this.callNo || this.firstAudioDone) return;
    const counters = await this.audioCounters();
    if (call !== this.callNo || this.firstAudioDone || counters.in <= 0) return;
    this.firstAudioDone = true;
    if (this.firstAudioTimer) clearInterval(this.firstAudioTimer);
    this.firstAudioTimer = null;
    spikeLog("first_audio");
  }
}

/** Stops a remote audio element and releases its stream; null is ignored. */
function detachAudio(audio: HTMLAudioElement | null): void {
  if (!audio) return;
  audio.pause();
  audio.srcObject = null;
}

/**
 * Logs the microphone track's mute, unmute and ended events as
 * `track_mute`, `track_unmute` and `track_ended`: the source stops
 * delivering frames while muted, and ended does not fire on the app's own
 * stop().
 */
export function watchMic(track: MediaStreamTrack): void {
  const kinds = { mute: "track_mute", unmute: "track_unmute", ended: "track_ended" };
  for (const [type, kind] of Object.entries(kinds)) {
    track.addEventListener(type, () => spikeLog(kind, { state: track.readyState }));
  }
}

/**
 * Logs each page visibility change as `visibility` {state, event}: the
 * document's visibilityState after a visibilitychange, a pagehide or a
 * pageshow; the last two add the event's persisted flag.
 */
export function watchVisibility(
  doc: EventTarget & { visibilityState: string },
  win: EventTarget,
): void {
  doc.addEventListener("visibilitychange", () =>
    spikeLog("visibility", { state: doc.visibilityState, event: "visibilitychange" }));
  for (const type of ["pagehide", "pageshow"]) {
    win.addEventListener(type, (e) =>
      spikeLog("visibility", {
        state: doc.visibilityState,
        event: type,
        persisted: Boolean((e as { persisted?: boolean }).persisted),
      }));
  }
}

/** The login of the bench's phone account, the only one the spike calls from on its own. */
export const BENCH_USERNAME = "bench_phone";

/** The bench_phone chat source, or undefined: never another account. */
export function benchSource(sources: ChatSource[]): ChatSource | undefined {
  return sources.find((s) => s.app.username === BENCH_USERNAME);
}

/** The spike of the running app, made by startCallSpike at boot. */
export let callSpike: CallSpike | null = null;

/**
 * Taps the chat bus (ChatService.rtcSink), logs the page visibility
 * (watchVisibility), ends the call when Telecom disconnects it, and joins
 * the launch intent's spike_join channel, which the native side keeps
 * only in a debuggable build (CallProbeIntents), on the bench_phone chat
 * source only: navigate opens the page, the native call is placed before
 * join_call. Without that source the join is refused and
 * logged as join_refused, so a launch extra never calls join_call on
 * another account's server.
 */
export async function startCallSpike(
  rpc: OdooRpcClient,
  chat: { rtcSink: ((configId: string, type: string, payload: any) => void) | null; sources(o?: { online?: boolean }): Promise<ChatSource[]> },
  navigate: (url: string) => void,
): Promise<void> {
  const spike = new CallSpike(rpc);
  callSpike = spike;
  if (typeof document !== "undefined" && typeof window !== "undefined") watchVisibility(document, window);
  chat.rtcSink = (configId, type, payload) => spike.onBus(configId, type, payload);
  await SpikeCallPlugin.addListener("ended", ({ cause }) => {
    spikeLog("telecom_ended", { cause });
    if (spike.engaged) void spike.leave();
  }).catch(() => {});
  await SpikeCallPlugin.addListener("pipAction", () => {
    spikeLog("pip_action");
    void spike.leave().then(() => SpikeCallPlugin.end().catch(() => {}));
  }).catch(() => {});
  let channelId: number | null = null;
  try {
    channelId = (await SpikeCallPlugin.pendingJoin()).channelId ?? null;
  } catch {
    return; // No native side (web build)
  }
  if (channelId === null) return;
  const src = benchSource(await chat.sources({ online: true }));
  if (!src) {
    spikeLog("join_refused", { reason: "no_bench_source" });
    return;
  }
  spikeLog("boot_join", { channelId });
  navigate("/debug/call-spike");
  await SpikeCallPlugin.placeCall({ channelId }).catch((e) => spikeLog("telecom_failed", { error: String(e) }));
  await spike.join(src, channelId);
}
