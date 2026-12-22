import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The permissions of the media library in the app's manifest: the audio
 * and video read permissions of Android 13 and later, storage only up to
 * Android 12, and never a broad storage, image or playback-service one.
 */
const MANIFEST = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "android/app/src/main/AndroidManifest.xml");
const manifest = readFileSync(MANIFEST, "utf-8");

/** The uses-permission element naming permission, or null. */
function permissionLine(permission: string): string | null {
    const match = manifest.match(new RegExp(`<uses-permission[^>]*android:name="android\\.permission\\.${permission}"[^>]*>`));
    return match ? match[0] : null;
}

describe("media library manifest", () => {
    it("asks the audio and video read permissions, storage only up to Android 12", () => {
        const audio = permissionLine("READ_MEDIA_AUDIO");
        const video = permissionLine("READ_MEDIA_VIDEO");
        expect(audio).not.toBeNull();
        expect(video).not.toBeNull();
        expect(audio).not.toContain("maxSdkVersion");
        expect(video).not.toContain("maxSdkVersion");
        expect(permissionLine("READ_EXTERNAL_STORAGE")).toContain('android:maxSdkVersion="32"');
    });

    it("never a broad storage or image permission", () => {
        expect(manifest).not.toContain("MANAGE_EXTERNAL_STORAGE");
        expect(manifest).not.toContain("READ_MEDIA_IMAGES");
        expect(manifest).not.toContain("FOREGROUND_SERVICE_MEDIA_PLAYBACK");
    });
});
