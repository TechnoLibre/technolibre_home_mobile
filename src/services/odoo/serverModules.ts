/**
 * The Odoo models the app uses only where the server has their module,
 * each with the i18n key of the module's name as the user knows it, and
 * the one line that says what a recheck of them found.
 */

import { t } from "../../i18n";
import { GEO_TRACK_MODEL } from "../map/trackOdoo";
import { SYNC_LINK_MODEL } from "../syncTrace";
import type { RecheckResult } from "./capabilityService";

export interface OptionalModule {
  model: string;
  labelKey: string;
}

/**
 * In the order the recheck probes them and the summary names them:
 * project (tasks), crm (opportunities), account (invoices), geo_track (GPS
 * tracks) and erplibre_mobile_sync (the trace of who syncs each record).
 */
export const OPTIONAL_MODULES: readonly OptionalModule[] = [
  { model: "project.task", labelKey: "server_recheck.module.project" },
  { model: "crm.lead", labelKey: "server_recheck.module.crm" },
  { model: "account.move", labelKey: "server_recheck.module.invoicing" },
  { model: GEO_TRACK_MODEL, labelKey: "server_recheck.module.geo_track" },
  { model: SYNC_LINK_MODEL, labelKey: "server_recheck.module.sync_link" },
];

export const OPTIONAL_MODELS: readonly string[] = OPTIONAL_MODULES.map((m) => m.model);

/**
 * One line, in the current language: the modules found, those missing,
 * and those unchecked (nothing known: a server error on a cache cleared
 * or never filled), each group left out when empty, then the server's
 * error when it refused (RecheckResult.stopped). A server that answered
 * no probe reads « refused » with its error when it refused, else
 * « unreachable », whatever the cache holds.
 */
export function recheckSummary(result: RecheckResult): string {
  const refused = result.stopped === "refused" ? t("server_recheck.refused", { error: result.error ?? "" }) : "";
  if (!result.reached) return refused || t("server_recheck.unreachable");
  const groups: Record<"found" | "missing" | "unchecked", string[]> = { found: [], missing: [], unchecked: [] };
  for (const m of OPTIONAL_MODULES) {
    const cap = result.caps[m.model] ?? null;
    groups[cap === null ? "unchecked" : cap.exists ? "found" : "missing"].push(t(m.labelKey));
  }
  return [
    ...(["found", "missing", "unchecked"] as const)
      .filter((g) => groups[g].length > 0)
      .map((g) => t(`server_recheck.${g}`, { list: groups[g].join(", ") })),
    ...(refused ? [refused] : []),
  ].join(" ");
}
