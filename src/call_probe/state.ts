// Whether the call probe runs in this session of the app.
//
// The probe's switch (Options › Call probe (bench)) is stored on the
// native side, where the launch intent reads it too (CallProbe.java).
// bootCallProbe reads it once at boot and records the answer here: the
// page's route, the catalog demo and the boot hook all follow that one
// reading, so turning the switch on or off takes effect at the next start.

let active = false;

/** True when the boot of this session found the switch on; false before the boot reads it. */
export function probeActive(): boolean {
  return active;
}

/** Records the boot's reading of the switch (bootCallProbe; tests). */
export function setProbeActive(on: boolean): void {
  active = on;
}
