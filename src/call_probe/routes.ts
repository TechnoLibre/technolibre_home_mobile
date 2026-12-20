// The routes of the call probe, in a CALL_SPIKE=1 build (vite.config.ts).
import type { Route } from "../js/routes";
import { CallSpikeComponent } from "./call_spike_component";

/**
 * The probe's page, opened by the Options row's button. The catalogue demo
 * writes the same path as a literal, so the plain bundle never imports this
 * module. The row lists it in its pages, which puts it behind developer
 * mode (gateDeveloperRoutes).
 */
export const CALL_PROBE_ROUTE = "/debug/call-spike";

export const CALL_PROBE_ROUTES: Route[] = [
  { pathname: CALL_PROBE_ROUTE, component: CallSpikeComponent },
];
