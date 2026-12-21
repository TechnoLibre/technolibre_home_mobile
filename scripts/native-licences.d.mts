// Types of the helpers scripts/native-licences.mjs exports, for the tests
// that import them.

/** Same shape as NativeNotice of src/services/licences/nativeLicences.ts. */
export interface NativeNotice {
    name: string;
    version: string;
    license: string;
    url: string | null;
    origin: "maven" | "capacitor" | "native-code";
    text?: string;
}

export const GOOGLE_TERMS: "LicenseRef-Google-Terms";
export const UNDECLARED: "LicenseRef-Undeclared";

/** One Licensee artifacts.json entry. */
export interface LicenseeArtifact {
    groupId: string;
    artifactId: string;
    version: string;
    name?: string;
    spdxLicenses?: { identifier: string; name?: string; url?: string }[];
    unknownLicenses?: { name?: string | null; url?: string | null }[];
    scm?: { url?: string };
}

export interface CapacitorProject {
    project: string;
    pkg: string;
    dir: string;
}

export type NativeCodeVersion = "WHISPER_TAG" | "SPM_TAG" | "ndk" | { fetchContent: string } | { vendoredIn: "SPM_TAG" };

export interface NativeCodeComponent {
    name: string;
    license: string;
    url: string;
    dir: string | null;
    licenseFile: string | null;
    version: NativeCodeVersion;
}

export function browsableUrl(raw: string | null | undefined): string | null;
export function fromLicensee(artifacts: LicenseeArtifact[]): NativeNotice[];
export function withMavenTexts(
    notices: NativeNotice[],
    dir: string,
    readText: (path: string) => string | null,
): NativeNotice[];
export function capacitorProjects(settingsText: string): CapacitorProject[];
export function fromPackageJson(
    pkg: { name: string; version: string; license?: string | { type?: string }; repository?: string | { type?: string; url?: string }; homepage?: string },
    licenseText: string | null,
): NativeNotice;
export const NATIVE_CODE_COMPONENTS: NativeCodeComponent[];
export function nativeCode(
    context: { cppRoot: string; fetchRoot: string | null; installScriptText: string; ndkRevision: string | null },
    readText: (path: string) => string | null,
    describeClone: (dir: string) => string | null,
): { notices: NativeNotice[]; warnings: string[] };
