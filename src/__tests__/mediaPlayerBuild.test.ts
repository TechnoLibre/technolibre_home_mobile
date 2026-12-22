import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// Build files that the removed video player plugin and its Cast setup used
// to touch. Each test reads them from the app root as text.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (path: string): string => readFileSync(resolve(ROOT, path), "utf8");

const MANIFEST = "android/app/src/main/AndroidManifest.xml";
const PLUGIN = "@chrismclarke/capacitor-video-player";

interface LicenceEntry {
	name: string;
}

/** The trimmed line right above the first line that contains `needle`. */
function lineAbove(text: string, needle: string): string {
	const lines = text.split("\n");
	const at = lines.findIndex((line) => line.includes(needle));
	expect(at).toBeGreaterThan(0);
	return lines[at - 1].trim();
}

/** The first line that contains `needle`. */
function lineWith(text: string, needle: string): string {
	const line = text.split("\n").find((l) => l.includes(needle));
	expect(line).toBeDefined();
	return line ?? "";
}

describe("media player build", () => {
	it("the unused video player plugin is gone", () => {
		const pkg = JSON.parse(read("package.json")) as { dependencies: Record<string, string> };
		expect(Object.keys(pkg.dependencies)).not.toContain(PLUGIN);
		expect(read("android/capacitor.settings.gradle")).not.toContain("chrismclarke");
		expect(read("android/app/capacitor.build.gradle")).not.toContain("chrismclarke");
		const licences = JSON.parse(read("src/assets/licenses/native-android.json")) as LicenceEntry[];
		const leftovers = licences
			.map((entry) => entry.name)
			.filter((name) => name === PLUGIN || name.startsWith("com.google.android.exoplayer"));
		expect(leftovers).toEqual([]);
	});

	it("nothing sets Cast up any more", () => {
		expect(read("android/app/build.gradle")).not.toContain("play-services-cast");
		expect(read(MANIFEST)).not.toContain("OPTIONS_PROVIDER_CLASS_NAME");
		expect(read("android/app/src/main/java/ca/erplibre/home/MainActivity.java")).not.toContain("CastContext");
		expect(read("android/app/proguard-rules.pro")).not.toContain("exoplayer2");
	});

	it("the root page keeps no wrapper for the old player", () => {
		expect(read("src/components/root/root_component.ts")).not.toContain("video-player__wrapper");
		expect(read("src/components/root/root_component.scss")).not.toContain("video-player__wrapper");
	});

	it("the storage permissions name what still uses them", () => {
		const xml = read(MANIFEST);
		const readPerm = 'android:name="android.permission.READ_EXTERNAL_STORAGE"';
		const writePerm = 'android:name="android.permission.WRITE_EXTERNAL_STORAGE"';
		expect(lineAbove(xml, readPerm)).toBe("<!-- Media library « All phone media », Android 12 and earlier -->");
		expect(lineAbove(xml, writePerm)).toBe(
			"<!-- @capacitor/filesystem and @capacitor/camera, public folders on Android 12 and earlier -->",
		);
		expect(lineWith(xml, readPerm)).toContain('android:maxSdkVersion="32"');
		expect(lineWith(xml, writePerm)).toContain('android:maxSdkVersion="32"');
		expect(xml).not.toContain("CapacitorVideoPlayer");
		expect(xml).not.toContain("video player");
	});
});
