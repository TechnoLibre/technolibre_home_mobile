/**
 * Mute switch for the Android back button. Each `blockBack()` counts one
 * holder and returns its release; back acts again once every holder
 * released. A release called twice counts once, so a screen may release
 * from several paths (unlock, recorder idle, unmount) without unbalancing
 * another holder. No Capacitor import: the root listener passes its
 * navigation in, which keeps this module testable in node.
 */

let blocks = 0;

/** Blocks back until the returned release is called. */
export function blockBack(): () => void {
    blocks++;
    let released = false;
    return () => {
        if (released) return;
        released = true;
        blocks--;
    };
}

/** True while at least one holder blocks back. */
export function isBackBlocked(): boolean {
    return blocks > 0;
}

/**
 * What the Android back button does: nothing while blocked, else one step
 * back in the history, or leaving the app when there is none.
 */
export function androidBack(data: { canGoBack: boolean }, nav: { back(): void; exit(): void }): void {
    if (isBackBlocked()) return;
    if (data.canGoBack) nav.back();
    else nav.exit();
}
