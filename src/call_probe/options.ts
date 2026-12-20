// The Options row of the call probe, in a CALL_SPIKE=1 build (vite.config.ts).
import type { OptionsRow } from "../components/options/optionsRegistry";
import { switchProbeOff } from "./boot";
import { OptionsCallProbeComponent } from "./options_call_probe_component";
import { CALL_PROBE_ROUTE } from "./routes";

/**
 * The probe's switch: a developer row, after the others of « À propos ».
 * Turning developer mode off turns the switch off too (onDevModeOff), which
 * the turn-off confirmation says (devModeOffKey). The probe's page is the
 * row's own (pages): behind developer mode, like a route row's.
 */
export const CALL_PROBE_OPTIONS_ROWS: OptionsRow[] = [
  {
    id: "call-probe",
    section: "about",
    titleKey: "options.call_probe",
    keywordsKey: "options.keywords.call-probe",
    icon: "probe",
    kind: "panel",
    component: OptionsCallProbeComponent,
    debugOnly: true,
    purposeKey: "options.purpose.call-probe",
    onDevModeOff: switchProbeOff,
    devModeOffKey: "call_probe.dev_mode_off",
    pages: [CALL_PROBE_ROUTE],
  },
];
