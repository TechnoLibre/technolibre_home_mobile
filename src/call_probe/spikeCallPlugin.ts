// Bridge of the call probe's native plugin (SpikeCallPlugin.java, -PcallSpike builds).
import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export interface SpikeRoute {
  id: string;
  name: string;
  type: string;
}

interface SpikeCallPluginApi {
  /** Registers the self-managed PhoneAccount, places a Telecom call and starts the call service. */
  placeCall(opts: { channelId: number }): Promise<void>;
  /** Reports an incoming call already answered on the page, made active at once, and starts the service. */
  answer(opts: { channelId: number }): Promise<void>;
  /** The audio routes Telecom offers for the current call, and the active one. */
  routes(): Promise<{ routes: SpikeRoute[]; current: string | null }>;
  setRoute(opts: { id: string }): Promise<void>;
  /** Disconnects the Telecom call (LOCAL) and stops the service. */
  end(): Promise<void>;
  /**
   * Enters picture-in-picture with a « Hang up » remote action, at the
   * aspect ratio of width:height (the remote video's size in pixels),
   * clamped to Android's 1:2.39 to 2.39:1; 16:9 when either is absent or 0.
   */
  pip(opts?: { width?: number; height?: number }): Promise<void>;
  /** pause: MainActivity calls WebView.onPause() in its onPause; false is the app's default (no pause). */
  setPauseWebView(opts: { pause: boolean }): Promise<void>;
  /** The probe's switch as stored on the native side (CallProbe.isOn): off until turned on. */
  enabled(): Promise<{ enabled: boolean }>;
  /** Stores the probe's switch; the boot reads it at the next start of the app. */
  setEnabled(opts: { enabled: boolean }): Promise<void>;
  /** The channel id of the launch intent's spike_join extra, once; null when there is none. */
  pendingJoin(): Promise<{ channelId: number | null }>;
  addListener(event: "routes", fn: (r: { routes: SpikeRoute[]; current: string | null }) => void): Promise<PluginListenerHandle>;
  addListener(event: "ended", fn: (r: { cause: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: "pipAction", fn: () => void): Promise<PluginListenerHandle>;
  /** The activity entered (active true) or left picture-in-picture. */
  addListener(event: "pipMode", fn: (r: { active: boolean }) => void): Promise<PluginListenerHandle>;
}

export const SpikeCallPlugin = registerPlugin<SpikeCallPluginApi>("SpikeCallPlugin");
