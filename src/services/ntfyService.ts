import { assertUrlAllowed } from "./odoo/httpPolicy";

/** One app that listens to a ntfy topic: its sync config id, server, topic and optional access token. */
export interface NtfySubscription {
  configId: string;
  url: string;
  topic: string;
  token?: string;
}

/** Called with the sync config id of each app whose topic received a message event. */
export type NtfyMessageHandler = (configId: string) => void;

/** Waits before each new try of a stream that ended or failed, step by step; the last one repeats. */
export const NTFY_RETRY_DELAYS_MS = [1_000, 2_000, 5_000, 15_000, 30_000, 60_000];
/**
 * Silence after which an open stream counts as dead and is opened again:
 * ntfy sends a keepalive every 45 s by default, and a connection whose
 * network went away can stay open without ever ending.
 */
export const NTFY_STALL_MS = 120_000;
/** Wait before a new try after 401, 403 or 404, or a url the http policy refuses: a setting must change first. */
export const NTFY_AUTH_RETRY_MS = 5 * 60_000;

/** Why a stream could not be read; logged once per kind until the stream opens again. */
type Failure =
  | { kind: "policy" }
  | { kind: "status"; status: number }
  | { kind: "network"; error: unknown };

/** One SSE connection: every topic of the apps that share a server and a token. */
interface Stream {
  key: string;
  base: string;
  token: string;
  /** Sorted; part of the url, so a change reopens the stream. */
  topics: string[];
  /** topic → config ids of the apps on it; replaced in place when only the apps change. */
  routes: Map<string, string[]>;
  abort: AbortController;
  retryTimer: ReturnType<typeof setTimeout> | null;
  /** Index in NTFY_RETRY_DELAYS_MS of the next wait; back to 0 on each open event. */
  attempt: number;
  open: boolean;
  /** Kind of the failure last logged, null again once an open event arrives. */
  logged: string | null;
}

/**
 * Listens to ntfy topics over Server-Sent Events while the app is in the
 * foreground, and calls back the apps whose topic received a message.
 *
 * Odoo POSTs to an app's topic when one of its records changes. Apps
 * sharing a server and a token share one connection on
 * `<url>/<topic1>,<topic2>/sse` (ntfy serves several topics on one
 * stream); each message is routed by its `topic` field, so two apps on the
 * same topic are both called. Only `event: "message"` calls back: `open`,
 * `keepalive` and `poll_request` do not.
 *
 * Every stream goes through the WebView's fetch, with a Bearer header when
 * the app has a token, after the app's http policy (assertUrlAllowed). A
 * stream that ends or fails without being closed here is opened again
 * after 1, 2, 5, 15, 30 then 60 s, the ladder starting over at each `open`
 * event, with `?since=<id of the last message>` so the messages sent
 * meanwhile arrive on reconnect; that id outlives disconnect(), for the
 * same server, token and topics. 401, 403, 404 and a refused http url wait
 * NTFY_AUTH_RETRY_MS instead. An open stream silent for NTFY_STALL_MS,
 * keepalives included, is cut and opened again the same way.
 *
 * The WebView can refuse a stream a native client would read: the CORS
 * preflight of the Authorization header, an http stream from the https
 * page (mixed content), or the http policy. Each failure is logged once
 * per stream, with its cause and the server's origin, never the token nor
 * the topic, until the stream opens again (console, which reaches logcat
 * on a debuggable build). An error's own text is logged only through
 * describeError, since a fetch error can quote the url and its topics.
 * This holds for the lines of the app only: the WebView's own console
 * message for a refused request (CORS, mixed content) quotes its full
 * url, topics included, and reaches logcat the same way.
 */
export class NtfyService {
  private streams = new Map<string, Stream>();
  private onMessage: NtfyMessageHandler = () => {};
  /** Id of the last message per stream signature (server, token, topics), sent as since. */
  private lastIds = new Map<string, string>();
  /** Urls of the last setSubscriptions refused as invalid, already logged. */
  private invalidLogged = new Set<string>();

  /**
   * Makes the streams match `subs`: opens the missing ones, closes those
   * no app needs anymore, reopens one whose topics changed, and only
   * reroutes one whose topics stayed. A subscription without url or topic
   * is skipped. So is one whose url does not parse or carries a user name
   * or password, before any fetch: "invalid ntfy url" is logged once for
   * it, again only after a call without it. `onMessage` replaces the
   * previous callback for every stream.
   */
  setSubscriptions(subs: NtfySubscription[], onMessage: NtfyMessageHandler): void {
    this.onMessage = onMessage;
    const wanted = new Map<string, { base: string; token: string; routes: Map<string, string[]> }>();
    const invalid = new Set<string>();
    for (const sub of subs) {
      const base = (sub.url ?? "").trim().replace(/\/+$/, "");
      const topic = (sub.topic ?? "").trim();
      if (!base || !topic) continue;
      if (!usableUrl(base)) {
        invalid.add(base);
        continue;
      }
      const token = sub.token ?? "";
      const key = `${base}\n${token}`;
      const entry = wanted.get(key) ?? { base, token, routes: new Map<string, string[]>() };
      entry.routes.set(topic, [...(entry.routes.get(topic) ?? []), sub.configId]);
      wanted.set(key, entry);
    }
    for (const base of invalid) {
      if (!this.invalidLogged.has(base)) {
        console.warn(`[ntfy] stream to ${originOf(base)} not read: invalid ntfy url`);
      }
    }
    this.invalidLogged = invalid;
    for (const [key, stream] of [...this.streams]) {
      const next = wanted.get(key);
      if (!next || !sameTopics(stream.topics, [...next.routes.keys()])) this.close(key);
    }
    for (const [key, next] of wanted) {
      const current = this.streams.get(key);
      if (current) {
        current.routes = next.routes;
        continue;
      }
      const stream: Stream = {
        key,
        base: next.base,
        token: next.token,
        topics: [...next.routes.keys()].sort(),
        routes: next.routes,
        abort: new AbortController(),
        retryTimer: null,
        attempt: 0,
        open: false,
        logged: null,
      };
      this.streams.set(key, stream);
      void this.run(stream);
    }
  }

  /**
   * Tries at once every stream waiting for its next try, its ladder
   * started over; an open stream is left as it is. For the network coming
   * back, when the wait no longer means anything.
   */
  resetBackoff(): void {
    for (const stream of this.streams.values()) {
      stream.attempt = 0;
      if (!stream.retryTimer) continue;
      clearTimeout(stream.retryTimer);
      stream.retryTimer = null;
      void this.run(stream);
    }
  }

  /** Closes every stream; none opens again before the next setSubscriptions. */
  disconnect(): void {
    for (const key of [...this.streams.keys()]) this.close(key);
  }

  /** Whether at least one stream is open. */
  get isConnected(): boolean {
    return [...this.streams.values()].some((s) => s.open);
  }

  private close(key: string): void {
    const stream = this.streams.get(key);
    if (!stream) return;
    this.streams.delete(key);
    stream.abort.abort();
    if (stream.retryTimer) clearTimeout(stream.retryTimer);
    stream.retryTimer = null;
    stream.open = false;
  }

  /** Whether `stream` is still the one held for its key: neither closed nor replaced. */
  private alive(stream: Stream): boolean {
    return this.streams.get(stream.key) === stream && !stream.abort.signal.aborted;
  }

  /** One connection attempt of `stream`, read to its end, then its next try scheduled. */
  private async run(stream: Stream): Promise<void> {
    const signature = `${stream.key}\n${stream.topics.join(",")}`;
    const since = this.lastIds.get(signature);
    const url = `${stream.base}/${stream.topics.join(",")}/sse`
      + (since ? `?since=${encodeURIComponent(since)}` : "");
    try {
      assertUrlAllowed(url);
    } catch {
      void this.report(stream, { kind: "policy" });
      this.schedule(stream, NTFY_AUTH_RETRY_MS);
      return;
    }
    let slow = false;
    // This attempt's own signal: the watchdog cuts it without closing the stream
    const attempt = new AbortController();
    const cut = () => attempt.abort();
    stream.abort.signal.addEventListener("abort", cut);
    try {
      const headers: Record<string, string> = {};
      if (stream.token) headers.Authorization = `Bearer ${stream.token}`;
      const response = await fetch(url, { headers, signal: attempt.signal });
      if (!this.alive(stream)) return;
      if (!response.ok || !response.body) {
        slow = [401, 403, 404].includes(response.status);
        void this.report(stream, { kind: "status", status: response.status });
      } else {
        stream.open = true;
        await this.read(stream, response.body, signature, cut);
      }
    } catch (e) {
      if (!this.alive(stream)) return;
      // A stream cut after it opened just reconnects; one that never opened says why
      if (!stream.open) await this.report(stream, { kind: "network", error: e });
    } finally {
      stream.open = false;
      stream.abort.signal.removeEventListener("abort", cut);
    }
    if (!this.alive(stream)) return;
    if (slow) {
      this.schedule(stream, NTFY_AUTH_RETRY_MS);
      return;
    }
    const step = Math.min(stream.attempt, NTFY_RETRY_DELAYS_MS.length - 1);
    stream.attempt++;
    this.schedule(stream, NTFY_RETRY_DELAYS_MS[step]);
  }

  /**
   * Reads SSE `data:` lines until the stream ends, each one a ntfy JSON
   * event; calls `cut` after NTFY_STALL_MS without a byte, which ends the read.
   */
  private async read(
    stream: Stream,
    body: ReadableStream<Uint8Array>,
    signature: string,
    cut: () => void
  ): Promise<void> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let watchdog: ReturnType<typeof setTimeout> | null = null;
    const arm = () => {
      if (watchdog) clearTimeout(watchdog);
      watchdog = setTimeout(cut, NTFY_STALL_MS);
    };
    try {
      arm();
      while (true) {
        const { done, value } = await reader.read();
        if (done) return;
        arm();
        buffer = this.parse(stream, buffer + decoder.decode(value, { stream: true }), signature);
      }
    } finally {
      if (watchdog) clearTimeout(watchdog);
    }
  }

  /** Handles the complete lines of `text`; returns its unfinished last line. */
  private parse(stream: Stream, text: string, signature: string): string {
    const lines = text.split("\n");
    const rest = lines.pop() ?? "";
    for (const raw of lines) {
      const line = raw.replace(/\r$/, "");
      if (!line.startsWith("data:")) continue;
      let data: { id?: unknown; event?: unknown; topic?: unknown } | null;
      try {
        data = JSON.parse(line.slice(5).trim());
      } catch {
        continue;
      }
      if (!data || typeof data !== "object") continue;
      if (data.event === "open") {
        stream.attempt = 0;
        stream.logged = null;
        continue;
      }
      if (data.event !== "message") continue;
      if (typeof data.id === "string" && data.id) this.lastIds.set(signature, data.id);
      // Every ntfy message names its topic; one without is for every app of the stream
      const targets = typeof data.topic === "string"
        ? stream.routes.get(data.topic) ?? []
        : [...stream.routes.values()].flat();
      for (const configId of targets) {
        try {
          this.onMessage(configId);
        } catch (e) {
          console.warn(`[ntfy] message handler failed: ${describeError(e, secretsOf(stream))}`);
        }
      }
    }
    return rest;
  }

  private schedule(stream: Stream, delayMs: number): void {
    if (!this.alive(stream)) return;
    stream.retryTimer = setTimeout(() => {
      stream.retryTimer = null;
      if (this.alive(stream)) void this.run(stream);
    }, delayMs);
  }

  /** Logs why `stream` could not be read, unless this kind of failure was the last one logged. */
  private async report(stream: Stream, failure: Failure): Promise<void> {
    const kind = failure.kind === "status" ? `status:${failure.status}` : failure.kind;
    if (stream.logged === kind) return;
    stream.logged = kind;
    let cause: string;
    if (failure.kind === "policy") {
      cause = "http refused by the app's http policy (Options › Odoo sync › allow http)";
    } else if (failure.kind === "status") {
      cause = failure.status === 401 || failure.status === 403
        ? `HTTP ${failure.status}: token refused, or topic not readable with it`
        : failure.status === 404
          ? "HTTP 404: no ntfy stream at this url"
          : `HTTP ${failure.status}`;
    } else {
      cause = await this.diagnose(stream, failure.error);
      if (!this.alive(stream)) return;
    }
    console.warn(`[ntfy] stream to ${originOf(stream.base)} not read: ${cause}`);
  }

  /**
   * Names the cause of a fetch that threw: the WebView gives a CORS
   * refusal, mixed content and an unreachable host the same TypeError. A
   * no-cors request to `<url>/v1/health`, without the token, is never
   * refused by CORS: when it succeeds the server is reachable and CORS
   * refused the stream. When it fails, an http server seen from an https
   * page is mixed content (or unreachable), anything else unreachable.
   */
  private async diagnose(stream: Stream, error: unknown): Promise<string> {
    const what = describeError(error, secretsOf(stream));
    let reachable = false;
    try {
      await fetch(`${stream.base}/v1/health`, { mode: "no-cors", signal: stream.abort.signal });
      reachable = true;
    } catch {
      // Unreachable, or blocked before the network
    }
    if (reachable) {
      const preflight = stream.token ? ", preflight of the Authorization header" : "";
      return `CORS refusal: the server answers, the WebView may not read its stream${preflight} (${what})`;
    }
    const pageHttps = globalThis.location?.protocol === "https:";
    if (pageHttps && /^http:\/\//i.test(stream.base)) {
      return `mixed content: the https WebView blocks an http stream, or the server is unreachable (${what})`;
    }
    return `server unreachable (${what})`;
  }
}

function sameTopics(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const sorted = [...b].sort();
  return a.every((t, i) => t === sorted[i]);
}

/**
 * Whether `base` parses as a url without user name nor password: a url
 * with userinfo would put a credential in fetch's errors and in the
 * WebView's own logs.
 */
function usableUrl(base: string): boolean {
  try {
    const url = new URL(base);
    return !url.username && !url.password;
  } catch {
    return false;
  }
}

/** The topics and the token of `stream`, which no log line may carry. */
function secretsOf(stream: Stream): string[] {
  return [...stream.topics, stream.token].filter(Boolean);
}

/**
 * `error`, safe to log: its name, then its message with every url
 * replaced by "[url]". The message is dropped, the name alone kept, when
 * it still contains one of `secrets` once the urls are gone.
 */
function describeError(error: unknown, secrets: string[]): string {
  const name = error instanceof Error ? error.name || "Error" : typeof error;
  const raw = error instanceof Error ? error.message : String(error);
  const message = (raw ?? "").replace(/\S+:\/\/\S+/g, "[url]").trim();
  if (!message || secrets.some((secret) => message.includes(secret))) return name;
  return `${name}: ${message}`;
}

function originOf(base: string): string {
  try {
    return new URL(base).origin;
  } catch {
    return "(invalid url)";
  }
}
