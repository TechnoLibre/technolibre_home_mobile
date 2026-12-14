import { describe, expect, it, vi } from "vitest";

import { OptionsToggleBiometryComponent } from "../components/options/options_toggle_biometry_component.ts/options_toggle_biometry_component";

/** A stand-in for the row: its state, the pending read of the stored choice, and both dialogs. */
function row(stored: boolean | undefined, read: Promise<boolean>) {
    return {
        state: { hasUserEnabledBiometry: stored },
        enabledRead: read,
        onEnableBiometryClick: vi.fn(),
        onDisableBiometryClick: vi.fn(),
    };
}

const click = (r: ReturnType<typeof row>) => OptionsToggleBiometryComponent.prototype.onBiometryClick.call(r as any);

describe("biometry row", () => {
    it("offers to disable a biometry already on when touched before its choice is read", async () => {
        const r = row(undefined, Promise.resolve(true));
        await click(r);
        expect(r.onDisableBiometryClick).toHaveBeenCalledTimes(1);
        expect(r.onEnableBiometryClick).not.toHaveBeenCalled();
    });

    it("offers to enable a biometry that is off", async () => {
        const r = row(false, Promise.resolve(false));
        await click(r);
        expect(r.onEnableBiometryClick).toHaveBeenCalledTimes(1);
    });
});
