import { Capacitor, registerPlugin } from "@capacitor/core";

/**
 * Bridge of MediaLibraryPlugin.java (android/app/src/main/java/ca/erplibre/home/media/).
 *
 * pickRoot() opens Android's folder picker, local folders only, and keeps
 * the folder chosen by a persistable grant: read and write, or read only
 * when the provider refuses write (writable: false). It answers
 * { root: null } when the picker is closed, and rejects with code
 * "no_picker" when no picker exists, "not_persisted" when no read grant
 * can be kept. uri is the tree URI exactly as the grant holds it.
 * releaseRoot({ uri }) gives the grant back; one not held is no error.
 */
export interface PickedRoot {
    uri: string;
    name: string;
    writable: boolean;
}

export interface MediaLibraryPluginApi {
    pickRoot(): Promise<{ root: PickedRoot | null }>;
    releaseRoot(o: { uri: string }): Promise<void>;
}

export const MediaLibrary = registerPlugin<MediaLibraryPluginApi>("MediaLibrary");

/** Whether the native plugin exists: Android only. */
export function mediaLibraryAvailable(): boolean {
    return Capacitor.getPlatform() === "android";
}
