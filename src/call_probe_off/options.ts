// The call probe's Options rows in a build without it: none.
// vite.config.ts resolves `@call-probe/*` here unless CALL_SPIKE=1.
import type { OptionsRow } from "../components/options/optionsRegistry";

export const CALL_PROBE_OPTIONS_ROWS: OptionsRow[] = [];
