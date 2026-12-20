// The boot hook of the call probe, in a CALL_SPIKE=1 build (vite.config.ts).
import type { OdooRpcClient } from "../services/odoo/odooRpcClient";
import { readDevMode } from "../services/options/devMode";
import { startCallSpike } from "./callSpike";
import { SpikeCallPlugin } from "./spikeCallPlugin";
import { setProbeActive } from "./state";

type ChatTap = Parameters<typeof startCallSpike>[1];

/**
 * Reads the probe's switch once and records it (setProbeActive). On, it
 * starts the probe: startCallSpike taps the chat bus and follows the
 * launch intent's spike_join. Off, or without a native side (a browser),
 * it does nothing else: the chat's rtcSink stays null and the plugin is
 * not asked for the pending join, which the native side already dropped.
 * With developer mode off, which hides the switch's row, the probe is off
 * whatever the switch holds, and the switch is not read.
 */
export async function bootCallProbe(
  rpc: OdooRpcClient,
  chat: ChatTap,
  navigate: (url: string) => void,
): Promise<void> {
  let on = false;
  if (await readDevMode()) {
    try {
      on = (await SpikeCallPlugin.enabled()).enabled === true;
    } catch {
      // No native side
    }
  }
  setProbeActive(on);
  if (on) await startCallSpike(rpc, chat, navigate);
}
