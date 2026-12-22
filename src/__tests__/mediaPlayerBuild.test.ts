import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// Build files of the media player: what the removed video player plugin
// and its Cast setup used to touch, and the Media3 dependencies, service
// and permission that replace them. Each test reads them from the app root
// as text.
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

/** The `<service>` element whose android:name is `name`, up to its closing tag. */
function serviceBlock(text: string, name: string): string {
	const at = text.indexOf(`android:name="${name}"`);
	expect(at).toBeGreaterThan(0);
	const start = text.lastIndexOf("<service", at);
	const end = text.indexOf("</service>", at);
	expect(start).toBeGreaterThanOrEqual(0);
	expect(end).toBeGreaterThan(at);
	return text.slice(start, end);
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

	it("Media3 is pinned once", () => {
		expect(read("android/variables.gradle")).toContain("media3Version = '1.11.2'");
		const gradle = read("android/app/build.gradle");
		expect(gradle).toContain("androidx.media3:media3-exoplayer:$media3Version");
		expect(gradle).toContain("androidx.media3:media3-session:$media3Version");
		expect(gradle).not.toContain("androidx.media3:media3-cast");
		expect(gradle).toContain("com.google.guava:guava:33.3.1-android");
		expect(gradle.match(/androidx\.media3:/g)?.length).toBe(3);
	});

	it("the video view comes from Media3 UI at the same version", () => {
		expect(read("android/app/build.gradle")).toContain("androidx.media3:media3-ui:$media3Version");
	});

	it("the playback service is a mediaPlayback foreground service", () => {
		const xml = read(MANIFEST);
		const service = serviceBlock(xml, ".media.MediaPlaybackService");
		expect(service).toContain('android:foregroundServiceType="mediaPlayback"');
		expect(service).toContain('android:exported="true"');
		expect(service).toContain("androidx.media3.session.MediaSessionService");
		expect(xml).toContain('<uses-permission android:name="android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK" />');
	});

	it("the main activity may enter picture-in-picture", () => {
		const xml = read(MANIFEST);
		const at = xml.indexOf('android:name=".MainActivity"');
		expect(at).toBeGreaterThan(0);
		const activity = xml.slice(xml.lastIndexOf("<activity", at), xml.indexOf(">", at) + 1);
		expect(activity).toContain('android:supportsPictureInPicture="true"');
		expect(activity).toMatch(/android:configChanges="[^"]*screenSize[^"]*smallestScreenSize[^"]*screenLayout/);
	});

	it("a headset or the media card can resume the last queue", () => {
		const xml = read(MANIFEST);
		const service = serviceBlock(xml, ".media.MediaPlaybackService");
		expect(service).toContain('<action android:name="android.media.browse.MediaBrowserService" />');
		const at = xml.indexOf('android:name=".media.PlayerButtonReceiver"');
		expect(at).toBeGreaterThan(0);
		const receiver = xml.slice(xml.lastIndexOf("<receiver", at), xml.indexOf("</receiver>", at));
		expect(receiver).toContain('android:exported="true"');
		expect(receiver).toContain('<action android:name="android.intent.action.MEDIA_BUTTON" />');
		expect(xml).not.toContain('<receiver android:name="androidx.media3.session.MediaButtonReceiver"');
		expect(xml).not.toContain('android:name="androidx.media3.session.MediaButtonReceiver"');
	});
});
