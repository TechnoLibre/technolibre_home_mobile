// The call probe's boot hook in a build without it: nothing to start.
// vite.config.ts resolves `@call-probe/*` here unless CALL_SPIKE=1.
import type { OdooRpcClient } from "../services/odoo/odooRpcClient";

export async function bootCallProbe(
  _rpc: OdooRpcClient,
  _chat: unknown,
  _navigate: (url: string) => void,
): Promise<void> {}
