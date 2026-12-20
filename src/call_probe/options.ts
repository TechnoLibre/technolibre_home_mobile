// The Options row of the call probe, in a CALL_SPIKE=1 build (vite.config.ts).
import type { OptionsRow } from "../components/options/optionsRegistry";
import { OptionsCallProbeComponent } from "./options_call_probe_component";

/** The probe's switch: a developer row, after the others of « À propos ». */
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
  },
];
