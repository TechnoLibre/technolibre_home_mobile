#!/usr/bin/env node
/**
 * Lists the libraries the Android app carries besides its web bundle, for
 * Options › Licences:
 *
 *   node scripts/native-licences.mjs <artifacts.json>
 *
 * <artifacts.json> is the Licensee report of the release variant
 * (`./gradlew :app:licenseeAndroidRelease`, written to
 * android/app/build/reports/licensee/androidRelease/artifacts.json), each
 * artifact with its LICENSE when src/assets/licenses/maven/ holds one. To it
 * the script adds the Capacitor plugin projects of android/capacitor.settings.gradle,
 * read from their package.json and LICENSE under node_modules/, and the C++
 * code compiled into or packaged with the app's .so files: whisper.cpp and
 * sentencepiece at the tags of install-android.sh, what sentencepiece links
 * into libmarian_jni.so, and the NDK runtime.
 *
 * Writes src/assets/licenses/native-android.json and prints
 * "<n> native notices". Each warning (missing LICENSE, clone at another
 * version than install-android.sh) and each dependency with no declared
 * licence goes to stderr: an unknown licence is logged, never fatal. Exits 1
 * only when the report or install-android.sh cannot be read.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const JSON_OUT = resolve(ROOT, "src/assets/licenses/native-android.json");

export const GOOGLE_TERMS = "LicenseRef-Google-Terms";
export const UNDECLARED = "LicenseRef-Undeclared";

/** Licence URLs of Google's proprietary SDKs (Play services, ML Kit), listed under Google's terms. */
const GOOGLE_TERMS_URLS = [
    "https://developer.android.com/studio/terms",
    "https://developers.google.com/ml-kit/terms",
];

/**
 * A repository URL a browser opens: "git+" and "git://" become https, a
 * trailing ".git" (repeated or not) is dropped, and the "owner/repo" or
 * "github:owner/repo" shorthand of package.json points to GitHub. null for
 * an empty value.
 */
export function browsableUrl(raw) {
    if (!raw) return null;
    let url = String(raw).trim();
    const shorthand = /^(?:github:)?([\w.-]+\/[\w.-]+)$/.exec(url);
    if (shorthand) url = `https://github.com/${shorthand[1]}`;
    url = url.replace(/^git\+/, "").replace(/^git:\/\//, "https://");
    while (url.endsWith(".git")) url = url.slice(0, -4);
    return url || null;
}

/**
 * The notices of a parsed Licensee artifacts.json, origin "maven": the first
 * SPDX identifier of each artifact, LicenseRef-Google-Terms when its only
 * licences are Google's SDK or ML Kit terms, LicenseRef-Undeclared when
 * nothing else names one. The link is the SCM URL, else the first licence URL.
 */
export function fromLicensee(artifacts) {
    return artifacts.map((a) => {
        const spdx = a.spdxLicenses?.[0]?.identifier;
        const unknown = a.unknownLicenses ?? [];
        const google = unknown.length > 0
            && unknown.every((l) => GOOGLE_TERMS_URLS.some((u) => (l.url ?? "").startsWith(u)));
        return {
            name: `${a.groupId}:${a.artifactId}`,
            version: a.version,
            license: spdx ?? (google ? GOOGLE_TERMS : UNDECLARED),
            url: browsableUrl(a.scm?.url) ?? browsableUrl(unknown.find((l) => l.url)?.url),
            origin: "maven",
        };
    });
}

/**
 * The Maven notices with their own LICENSE added as `text` when
 * `<dir>/<groupId>.<artifactId>.txt` exists (`readText` null or a throw
 * otherwise); the others unchanged. Licensee names a licence, never its
 * text, and an MIT or BSD family text leaves a placeholder where the
 * copyright notice these licences ask to reproduce goes: each such file is
 * the artifact's LICENSE, copied from its jar (LICENSE*, META-INF/LICENSE*)
 * or, when the artifact carries none, from its repository at the
 * artifact's tag.
 */
export function withMavenTexts(notices, dir, readText) {
    return notices.map((n) => {
        if (n.origin !== "maven") return n;
        const text = readOrNull(readText, join(dir, `${n.name.replace(":", ".")}.txt`));
        return text ? { ...n, text } : n;
    });
}

/**
 * The plugin projects of android/capacitor.settings.gradle: each `include`
 * with the directory its `projectDir` line gives and the npm package that
 * directory sits in (the one or two path segments after node_modules/).
 */
export function capacitorProjects(settingsText) {
    const dirs = new Map();
    for (const m of settingsText.matchAll(/project\('([^']+)'\)\.projectDir\s*=\s*new File\('([^']+)'\)/g)) {
        dirs.set(m[1], m[2]);
    }
    const projects = [];
    for (const m of settingsText.matchAll(/^\s*include\s+'([^']+)'/gm)) {
        const dir = dirs.get(m[1]);
        if (!dir) continue;
        const pkg = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(dir)?.[1];
        if (pkg) projects.push({ project: m[1], pkg, dir });
    }
    return projects;
}

/**
 * The notice of a Capacitor plugin, origin "capacitor", from its parsed
 * package.json: licence (LicenseRef-Undeclared when absent), version and
 * repository URL (string or `{ url }`); `text` is its LICENSE file when given.
 */
export function fromPackageJson(pkg, licenseText) {
    const license = typeof pkg.license === "string" ? pkg.license : pkg.license?.type;
    const repository = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
    const notice = {
        name: pkg.name,
        version: pkg.version,
        license: license || UNDECLARED,
        url: browsableUrl(repository) ?? browsableUrl(pkg.homepage),
        origin: "capacitor",
    };
    if (licenseText) notice.text = licenseText;
    return notice;
}

/**
 * The C++ code the APK carries: what libwhisper_jni.so and libmarian_jni.so
 * keep of the libraries they link (sentencepiece's protobuf-lite runtime with
 * its utf8_range, abseil, the darts-clone header), and the NDK libraries
 * packaged next to them. flatbuffers sits on marian_jni's link line but none
 * of its code reaches the .so; libsais only serves the trainer. `dir` and
 * `licenseFile` are relative to the
 * cpp/ directory for the two clones, to the CMake build directory of the
 * arm64-v8a variant for what sentencepiece fetches (FetchContent puts
 * abseil-cpp under _deps/), and null for the NDK runtime, whose text is the
 * family text. `version` says where the version comes from: a tag of
 * install-android.sh, the GIT_TAG of a FetchContent_Declare of sentencepiece,
 * a copy vendored in sentencepiece's tree, or the NDK revision.
 */
export const NATIVE_CODE_COMPONENTS = [
    {
        name: "whisper.cpp",
        license: "MIT",
        url: "https://github.com/ggml-org/whisper.cpp",
        dir: "whisper",
        licenseFile: "whisper/LICENSE",
        version: "WHISPER_TAG",
    },
    {
        name: "sentencepiece",
        license: "Apache-2.0",
        url: "https://github.com/google/sentencepiece",
        dir: "sentencepiece",
        licenseFile: "sentencepiece/LICENSE",
        version: "SPM_TAG",
    },
    {
        name: "abseil-cpp",
        license: "Apache-2.0",
        url: "https://github.com/abseil/abseil-cpp",
        dir: "_deps/abseil-cpp-src",
        licenseFile: "_deps/abseil-cpp-src/LICENSE",
        version: { fetchContent: "abseil-cpp" },
    },
    {
        name: "protobuf",
        license: "BSD-3-Clause",
        url: "https://github.com/protocolbuffers/protobuf",
        dir: "_deps/protobuf-src",
        licenseFile: "_deps/protobuf-src/LICENSE",
        version: { fetchContent: "protobuf" },
    },
    {
        name: "utf8_range",
        license: "MIT",
        url: "https://github.com/protocolbuffers/protobuf/tree/main/third_party/utf8_range",
        dir: "_deps/protobuf-src/third_party/utf8_range",
        licenseFile: "_deps/protobuf-src/third_party/utf8_range/LICENSE",
        version: { fetchContent: "protobuf" },
    },
    {
        name: "darts-clone",
        license: "BSD-3-Clause",
        url: "https://github.com/s-yata/darts-clone",
        dir: "sentencepiece/third_party/darts_clone",
        licenseFile: "sentencepiece/third_party/darts_clone/LICENSE",
        version: { vendoredIn: "SPM_TAG" },
    },
    {
        name: "libomp",
        license: "Apache-2.0 WITH LLVM-exception",
        url: "https://github.com/llvm/llvm-project/tree/main/openmp",
        dir: null,
        licenseFile: null,
        version: "ndk",
    },
    {
        name: "libc++_shared",
        license: "Apache-2.0 WITH LLVM-exception",
        url: "https://github.com/llvm/llvm-project/tree/main/libcxx",
        dir: null,
        licenseFile: null,
        version: "ndk",
    },
];

/** The value of `NAME="…"` in a shell script, null when absent. */
function shellVar(text, name) {
    return new RegExp(`^\\s*${name}="([^"]*)"`, "m").exec(text)?.[1] ?? null;
}

/** The GIT_TAG of `FetchContent_Declare(<name> …)` in a CMake file, null when absent. */
function fetchContentTag(cmakeText, name) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
    const block = new RegExp(`FetchContent_Declare\\(\\s*${escaped}\\s([^)]*)\\)`).exec(cmakeText ?? "");
    return block ? /GIT_TAG\s+(\S+)/.exec(block[1])?.[1] ?? null : null;
}

/** readText that answers null instead of throwing. */
function readOrNull(readText, path) {
    try {
        return readText(path) ?? null;
    } catch {
        return null;
    }
}

/**
 * The notices of NATIVE_CODE_COMPONENTS, origin "native-code", and the
 * warnings found on the way; never throws. `readText(path)` reads a file
 * (null or a throw when missing) and `describeClone(dir)` gives
 * `git describe --tags` of a clone, null when unknown. A missing LICENSE
 * leaves the notice without `text` and warns with its path; a clone whose
 * describe differs from the install-android.sh tag warns with both
 * versions, the notice keeping the pinned tag, which is what the build
 * script clones. A fetched component reads "<GIT_TAG> (sentencepiece
 * <SPM_TAG>)" and a vendored one "sentencepiece <SPM_TAG>", so their
 * version follows the sentencepiece tag that declares them.
 */
export function nativeCode({ cppRoot, fetchRoot, installScriptText, ndkRevision }, readText, describeClone) {
    const notices = [];
    const warnings = [];
    const tags = {
        WHISPER_TAG: shellVar(installScriptText ?? "", "WHISPER_TAG"),
        SPM_TAG: shellVar(installScriptText ?? "", "SPM_TAG"),
    };
    const spmCmake = readOrNull(readText, join(cppRoot, "sentencepiece/CMakeLists.txt"));
    for (const c of NATIVE_CODE_COMPONENTS) {
        const fetched = typeof c.version === "object" && "fetchContent" in c.version;
        const base = fetched ? fetchRoot : cppRoot;
        let version;
        if (c.version === "ndk") {
            version = `NDK ${ndkRevision ?? "?"}`;
        } else if (fetched) {
            const tag = fetchContentTag(spmCmake, c.version.fetchContent);
            if (!tag) warnings.push(`${c.name}: no FetchContent_Declare GIT_TAG in ${join(cppRoot, "sentencepiece/CMakeLists.txt")}`);
            version = `${tag ?? "?"} (sentencepiece ${tags.SPM_TAG ?? "?"})`;
        } else if (typeof c.version === "object" && "vendoredIn" in c.version) {
            version = `sentencepiece ${tags.SPM_TAG ?? "?"}`;
        } else {
            const pinned = tags[c.version];
            if (!pinned) warnings.push(`${c.name}: no ${c.version} in install-android.sh`);
            version = pinned ?? "?";
            const described = describeClone(join(cppRoot, c.dir));
            if (described == null) {
                warnings.push(`${c.name}: cannot tell the version of ${join(cppRoot, c.dir)}, install-android.sh pins ${pinned}`);
            } else if (described !== pinned) {
                warnings.push(`${c.name}: the clone ${join(cppRoot, c.dir)} is at ${described}, install-android.sh pins ${pinned}`);
            }
        }
        const notice = { name: c.name, version, license: c.license, url: c.url, origin: "native-code" };
        if (c.licenseFile) {
            const path = base ? join(base, c.licenseFile) : c.licenseFile;
            const text = base ? readOrNull(readText, path) : null;
            if (text) notice.text = text;
            else warnings.push(`${c.name}: no licence text at ${path}`);
        }
        notices.push(notice);
    }
    return { notices, warnings };
}

/** The first LICENSE / LICENCE / COPYING file of a package directory, null when none. */
function packageLicence(dir) {
    let names;
    try {
        names = readdirSync(dir);
    } catch {
        return null;
    }
    const name = names.sort().find((n) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(n));
    return name ? readFileSync(join(dir, name), "utf8") : null;
}

/** The arm64-v8a CMake build directory of the newest native build, null when none. */
function cmakeBuildDir() {
    const cxx = resolve(ROOT, "android/app/.cxx");
    const found = [];
    for (const variant of ["Debug", "RelWithDebInfo", "Release"]) {
        let hashes;
        try {
            hashes = readdirSync(join(cxx, variant));
        } catch {
            continue;
        }
        for (const h of hashes) {
            const dir = join(cxx, variant, h, "arm64-v8a");
            if (existsSync(join(dir, "CMakeCache.txt"))) found.push(dir);
        }
    }
    return found[0] ?? null;
}

/** Pkg.Revision of the NDK the app builds with (android.ndkVersion or AGP's default, the newest installed otherwise). */
function ndkRevision() {
    const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(process.env.HOME ?? "", "Android/Sdk");
    const cache = cmakeBuildDir() && readOrNull((p) => readFileSync(p, "utf8"), join(cmakeBuildDir(), "CMakeCache.txt"));
    const fromCache = /^CMAKE_ANDROID_NDK:\w+=(.+)$/m.exec(cache ?? "")?.[1]
        ?? /^ANDROID_NDK:\w+=(.+)$/m.exec(cache ?? "")?.[1];
    const dirs = fromCache ? [fromCache] : (() => {
        try {
            return readdirSync(join(sdk, "ndk")).sort().reverse().map((d) => join(sdk, "ndk", d));
        } catch {
            return [];
        }
    })();
    for (const d of dirs) {
        const props = readOrNull((p) => readFileSync(p, "utf8"), join(d, "source.properties"));
        const rev = /^Pkg\.Revision\s*=\s*(\S+)/m.exec(props ?? "")?.[1];
        if (rev) return rev;
    }
    return null;
}

function main(argv) {
    const reportPath = argv[0];
    let artifacts;
    let installScriptText;
    try {
        artifacts = JSON.parse(readFileSync(resolve(reportPath ?? ""), "utf8"));
        installScriptText = readFileSync(resolve(ROOT, "install-android.sh"), "utf8");
    } catch (e) {
        console.error(`native-licences: ${e.message}`);
        console.error("usage: node scripts/native-licences.mjs <android/app/build/reports/licensee/androidRelease/artifacts.json>");
        return 1;
    }
    const warnings = [];
    const notices = withMavenTexts(fromLicensee(artifacts), resolve(ROOT, "src/assets/licenses/maven"), (p) => readFileSync(p, "utf8"));

    const android = resolve(ROOT, "android");
    const settings = readOrNull((p) => readFileSync(p, "utf8"), join(android, "capacitor.settings.gradle")) ?? "";
    for (const { pkg } of capacitorProjects(settings)) {
        const dir = resolve(ROOT, "node_modules", pkg);
        try {
            notices.push(fromPackageJson(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")), packageLicence(dir)));
        } catch (e) {
            warnings.push(`${pkg}: ${e.message}`);
        }
    }

    const native = nativeCode(
        {
            cppRoot: join(android, "app/src/main/cpp"),
            fetchRoot: cmakeBuildDir(),
            installScriptText,
            ndkRevision: ndkRevision(),
        },
        (p) => readFileSync(p, "utf8"),
        (dir) => {
            try {
                return execFileSync("git", ["-C", dir, "describe", "--tags"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
            } catch {
                return null;
            }
        },
    );
    notices.push(...native.notices);
    warnings.push(...native.warnings);

    notices.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
    writeFileSync(JSON_OUT, `${JSON.stringify(notices, null, 2)}\n`);
    console.log(`${notices.length} native notices`);
    for (const w of warnings) console.error(`warning: ${w}`);
    for (const n of notices.filter((x) => x.license === UNDECLARED)) {
        console.error(`undeclared licence: ${n.name} ${n.version}${n.url ? ` (${n.url})` : ""}`);
    }
    return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
    process.exit(main(process.argv.slice(2)));
}
