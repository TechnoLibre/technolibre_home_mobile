// The call probe's routes in a build without it: none.
// vite.config.ts resolves `@call-probe/*` here unless CALL_SPIKE=1.
import type { Route } from "../js/routes";

export const CALL_PROBE_ROUTES: Route[] = [];
