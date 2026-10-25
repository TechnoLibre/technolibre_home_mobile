import type { Application } from "../../models/application";
import type { SyncCredentials } from "../odoo/odooRpcClient";

/** The only Odoo major version the chat speaks. */
export const CHAT_MAJOR = 18;

/** Major number of an Odoo version string ("18.0", "18.0+e", "saas~17.4"), null when there is none. */
export function parseOdooMajor(version: string): number | null {
  const m = /(\d+)\.\d+/.exec(version) ?? /(\d+)/.exec(version);
  return m ? Number(m[1]) : null;
}

/** One Odoo account the chat reads: its config id, application, credentials and short label. */
export interface ChatSource {
  configId: string;
  app: Application;
  creds: SyncCredentials;
  label: string;
}

export type ChoiceMode = "unavailable" | "none" | "chips" | "dropdown";

/** How the user picks a server: nothing to pick (0, 1), chips (2 to 4), a dropdown (5 or more). */
export function serverChoiceMode(n: number): ChoiceMode {
  if (n <= 0) return "unavailable";
  if (n === 1) return "none";
  return n <= 4 ? "chips" : "dropdown";
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * The shortest name of a host as hostOf gives it: its first DNS label
 * ("bureau.example.org:8443" gives "bureau"). An IPv4 or IPv6 literal and
 * localhost have no such label and come back whole, port included when the
 * url gives one ("192.0.2.10:18443"); a first dotted part alone would turn
 * every IPv4 address into its first byte.
 */
function shortHost(host: string): string {
  const name = host.replace(/:\d+$/, "");
  const literal = name.startsWith("[") || /^\d{1,3}(\.\d{1,3}){3}$/.test(name);
  return literal || name.toLowerCase() === "localhost" ? host : host.split(".")[0];
}

/**
 * One short label per source, in input order, distinct from the others.
 * Each source starts with the short name of its host, as shortHost gives
 * it ("https://bureau.example.org" gives "bureau"). A group of sources that
 * share a label is widened, the other sources keeping theirs, one step at a
 * time and each step applied again to the groups still colliding:
 * the full host, then "host/database", then "short name · user" (two
 * accounts of one database).
 */
export function sourceLabels(apps: Pick<Application, "url" | "username" | "database">[]): string[] {
  const hosts = apps.map((a) => hostOf(a.url));
  const steps: ((i: number) => string)[] = [
    (i) => shortHost(hosts[i]),
    (i) => hosts[i],
    (i) => hosts[i] + "/" + apps[i].database,
    (i) => shortHost(hosts[i]) + " · " + apps[i].username,
  ];
  const labels = apps.map((_, i) => steps[0](i));
  let colliding = apps.map((_, i) => i);
  for (let step = 1; step < steps.length; step++) {
    const groups = new Map<string, number[]>();
    for (const i of colliding) groups.set(labels[i], [...(groups.get(labels[i]) ?? []), i]);
    colliding = [];
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      for (const i of group) labels[i] = steps[step](i);
      colliding.push(...group);
    }
  }
  return labels;
}
