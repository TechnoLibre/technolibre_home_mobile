// The boot hook of the call probe, in a CALL_SPIKE=1 build (vite.config.ts).
import type { OdooRpcClient } from "../services/odoo/odooRpcClient";
import { readDevMode } from "../services/options/devMode";
import { startCallSpike } from "./callSpike";
import { SpikeCallPlugin } from "./spikeCallPlugin";
import { setProbeActive } from "./state";

type ChatTap = Parameters<typeof startCallSpike>[1];

/**
 * Turns the probe's switch off on the native side, where the launch intent
 * reads it (CallProbe.isOn): the bench's spike_join launches are refused
 * from then on, and the next boot starts no probe. Rejects when the plugin
 * refuses or is absent (a browser).
 */
export async function switchProbeOff(): Promise<void> {
  await SpikeCallPlugin.setEnabled({ enabled: false });
}

/**
 * Reads the probe's switch once and records it (setProbeActive). On, it
 * starts the probe: startCallSpike taps the chat bus and follows the
 * launch intent's spike_join. Off, or without a native side (a browser),
 * it does nothing else: the chat's rtcSink stays null and the plugin is
 * not asked for the pending join, which the native side already dropped.
 *
 * With developer mode off, which hides the switch's row, the probe is off
 * whatever the switch holds: the switch is not read but turned off
 * (switchProbeOff), because the native side cannot read developer mode,
 * kept in the page's secure storage or set by a development build. A
 * refusal is logged and changes nothing else.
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
  } else {
    await switchProbeOff().catch((e) => console.warn("[call probe] switch not turned off:", e));
  }
  setProbeActive(on);
  if (on) await startCallSpike(rpc, chat, navigate);
}
