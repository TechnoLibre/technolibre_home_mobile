import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

// rename_android.sh runs on a scratch copy of a minimal Android project, with
// a PATH that holds only the tools it is given: a test removes one by leaving
// it out. rsync is replaced by a cp shim, so no test needs rsync installed.

const SCRIPT = resolve(__dirname, "../../rename_android.sh");
const OLD_ID = "ca.erplibre.home";
const NEW_ID = "org.example.renamed";
const BASE_TOOLS = ["grep", "sed", "perl", "find", "xargs", "mkdir", "rm", "dirname"];

const which = (tool: string): string =>
  execFileSync("bash", ["-c", `type -P ${tool}`], { encoding: "utf-8" }).trim();
const BASH = which("bash");

let root: string;
let project: string;
let bin: string;

const JAVA = "android/app/src/main/java";

function write(path: string, content: string): void {
  mkdirSync(dirname(join(project, path)), { recursive: true });
  writeFileSync(join(project, path), content);
}

// Writes the Android tree as `npx cap add android` leaves it for the id `id`,
// its sources in the package directory `dir`.
function writeProject(id: string, dir: string): void {
  write(
    "android/app/build.gradle",
    `android {\n    namespace = "${id}"\n    defaultConfig {\n        applicationId "${id}"\n    }\n}\n`,
  );
  write(
    "android/app/src/main/res/values/strings.xml",
    `<resources>\n    <string name="app_name">ERPLibre</string>\n    <string name="package_name">${id}</string>\n</resources>\n`,
  );
  write(`${JAVA}/${dir}/MainActivity.java`, `package ${id};\n\npublic class MainActivity {}\n`);
  write(
    `${JAVA}/${dir}/call/CallPlugin.java`,
    `package ${id}.call;\n\nimport ${id}.MainActivity;\n\npublic class CallPlugin {}\n`,
  );
}

const RSYNC_SHIM =
  // Called as `rsync -a SRC/ DST/`: copies the content of SRC into DST.
  `#!${BASH}\nexec ${which("cp")} -a "$2". "$3"\n`;

// Fills the PATH directory with `tools`, plus the rsync shim unless left out.
function provide(tools: string[], withRsync = true): void {
  for (const tool of tools) symlinkSync(which(tool), join(bin, tool));
  if (withRsync) {
    writeFileSync(join(bin, "rsync"), RSYNC_SHIM);
    chmodSync(join(bin, "rsync"), 0o755);
  }
}

// Puts in PATH a `sudo` that runs its arguments, and an `apt` that appends its
// arguments to apt.log, then puts the rsync shim in PATH when `installs`, or
// fails as apt does.
function provideApt(installs: boolean): void {
  const shim = join(root, "rsync.shim");
  writeFileSync(shim, RSYNC_SHIM, { mode: 0o755 });
  writeFileSync(join(bin, "sudo"), `#!${BASH}\nexec "$@"\n`, { mode: 0o755 });
  writeFileSync(
    join(bin, "apt"),
    `#!${BASH}\necho "$*" >> '${join(root, "apt.log")}'\n` +
      (installs ? `exec ${which("cp")} -p '${shim}' '${join(bin, "rsync")}'\n` : "exit 100\n"),
    { mode: 0o755 },
  );
}

const aptLog = (): string => {
  const path = join(root, "apt.log");
  return existsSync(path) ? readFileSync(path, "utf-8") : "";
};

const scriptEnv = () => ({ PATH: bin, LANG: "C.UTF-8" });

function run(newId = NEW_ID) {
  return spawnSync(BASH, [SCRIPT, "Renamed", newId], {
    cwd: project,
    env: scriptEnv(),
    encoding: "utf-8",
    // Not a terminal: the script never offers to install a tool.
    stdio: ["ignore", "pipe", "pipe"],
  });
}

const SCRIPT_CMD = existsSync("/usr/bin/script") ? "/usr/bin/script" : "";

// Runs the script in a pseudo-terminal made by script(1), `answer` typed on
// it; stdout carries the whole terminal output.
function runInTerminal(answer: string, args = ["Renamed", NEW_ID]) {
  const command = [BASH, SCRIPT, ...args].map((a) => `'${a}'`).join(" ");
  return spawnSync(SCRIPT_CMD, ["-qec", command, "/dev/null"], {
    cwd: project,
    env: { ...scriptEnv(), SHELL: BASH },
    encoding: "utf-8",
    input: answer,
    timeout: 20000,
  });
}

// Every file of the project, path -> content.
function snapshot(): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else files[relative(project, path)] = readFileSync(path, "utf-8");
    }
  };
  walk(project);
  return files;
}

const read = (path: string): string => readFileSync(join(project, path), "utf-8");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "rename-android-"));
  project = join(root, "app");
  bin = join(root, "bin");
  mkdirSync(project);
  mkdirSync(bin);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("rename_android.sh", () => {
  it("names a missing rsync and its install command, and changes no file", () => {
    writeProject(OLD_ID, "ca/erplibre/home");
    provide(BASE_TOOLS, false);
    const before = snapshot();

    const result = run();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("rsync");
    expect(result.stderr).toContain("sudo apt install rsync");
    expect(snapshot()).toEqual(before);
  });

  it("groups the missing tools by the package that provides them", () => {
    writeProject(OLD_ID, "ca/erplibre/home");
    provide(BASE_TOOLS.filter((t) => t !== "find" && t !== "xargs"));

    const result = run();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("find xargs");
    expect(result.stderr).toContain("sudo apt install findutils");
    expect(result.stderr).not.toContain("findutils findutils");
  });

  it("checks only the tools with --check-tools", () => {
    writeProject(OLD_ID, "ca/erplibre/home");
    provide(BASE_TOOLS, false);
    const before = snapshot();

    const missing = spawnSync(BASH, [SCRIPT, "--check-tools"], {
      cwd: project,
      env: scriptEnv(),
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("sudo apt install rsync");

    writeFileSync(join(bin, "rsync"), RSYNC_SHIM, { mode: 0o755 });
    const present = spawnSync(BASH, [SCRIPT, "--check-tools"], {
      cwd: project,
      env: scriptEnv(),
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    expect(present.status).toBe(0);
    expect(present.stdout + present.stderr).toBe("");
    expect(snapshot()).toEqual(before);
  });

  describe.skipIf(!SCRIPT_CMD)("in a terminal, rsync missing", () => {
    it("runs no apt and changes no file when the answer is no", () => {
      writeProject(OLD_ID, "ca/erplibre/home");
      provide(BASE_TOOLS, false);
      provideApt(true);
      const before = snapshot();

      const result = runInTerminal("n\n");

      expect(result.status).toBe(1);
      expect(result.stdout).toContain("[o/N]");
      expect(aptLog()).toBe("");
      expect(snapshot()).toEqual(before);
    });

    it("installs rsync when the answer is yes, then renames", () => {
      writeProject(OLD_ID, "ca/erplibre/home");
      provide(BASE_TOOLS, false);
      provideApt(true);

      const result = runInTerminal("o\n");

      expect(result.status).toBe(0);
      expect(aptLog()).toBe("install rsync\n");
      expect(existsSync(join(project, JAVA, "org/example/renamed/MainActivity.java"))).toBe(true);
      expect(existsSync(join(project, JAVA, "ca"))).toBe(false);
    });

    it("says no file changed when the installation fails", () => {
      writeProject(OLD_ID, "ca/erplibre/home");
      provide(BASE_TOOLS, false);
      provideApt(false);
      const before = snapshot();

      const result = runInTerminal("o\n");

      expect(result.status).toBe(1);
      expect(aptLog()).toBe("install rsync\n");
      expect(result.stdout).toContain("installation failed, no file changed");
      expect(snapshot()).toEqual(before);
    });
  });

  it("moves the sources to the new package directory", () => {
    writeProject(OLD_ID, "ca/erplibre/home");
    provide(BASE_TOOLS);

    const result = run();

    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(read("android/app/build.gradle")).toContain(`applicationId "${NEW_ID}"`);
    expect(read(`${JAVA}/org/example/renamed/MainActivity.java`)).toMatch(/^package org\.example\.renamed;$/m);
    expect(read(`${JAVA}/org/example/renamed/call/CallPlugin.java`)).toMatch(
      /^package org\.example\.renamed\.call;$/m,
    );
    expect(existsSync(join(project, JAVA, "ca"))).toBe(false);
  });

  it("finishes the move of a run stopped after rewriting the ids", () => {
    // build.gradle and the package lines already name the new id; the
    // sources are still in the old directory.
    writeProject(NEW_ID, "ca/erplibre/home");
    provide(BASE_TOOLS);

    const result = run();

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("interrupted previous run");
    expect(existsSync(join(project, JAVA, "org/example/renamed/MainActivity.java"))).toBe(true);
    expect(existsSync(join(project, JAVA, "org/example/renamed/call/CallPlugin.java"))).toBe(true);
    expect(existsSync(join(project, JAVA, "ca"))).toBe(false);
  });

  it("removes the empty package directory a run for another id left", () => {
    // A run for org.test.foo stopped after creating its directory: the ids
    // name it, the sources are still in the old directory.
    writeProject("org.test.foo", "ca/erplibre/home");
    mkdirSync(join(project, JAVA, "org/test/foo"), { recursive: true });
    provide(BASE_TOOLS);

    const result = run();

    expect(result.status).toBe(0);
    expect(existsSync(join(project, JAVA, "org/example/renamed/MainActivity.java"))).toBe(true);
    expect(existsSync(join(project, JAVA, "org/test"))).toBe(false);
    expect(existsSync(join(project, JAVA, "ca"))).toBe(false);
  });

  it("takes the old directory as the source when a copy stopped before removing it", () => {
    writeProject(NEW_ID, "ca/erplibre/home");
    write(`${JAVA}/org/example/renamed/MainActivity.java`, `package ${NEW_ID};\n`);
    provide(BASE_TOOLS);

    const result = run();

    expect(result.status).toBe(0);
    expect(read(`${JAVA}/org/example/renamed/MainActivity.java`)).toContain("public class MainActivity");
    expect(existsSync(join(project, JAVA, "ca"))).toBe(false);
  });

  it("refuses a new package inside the old one, before any change", () => {
    writeProject(OLD_ID, "ca/erplibre/home");
    provide(BASE_TOOLS);
    const before = snapshot();

    const result = run(`${OLD_ID}.sub`);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("is inside");
    expect(snapshot()).toEqual(before);
  });

  it("refuses two candidate source directories, before any change", () => {
    writeProject(OLD_ID, "ca/erplibre/home");
    write(`${JAVA}/net/example/other/MainActivity.java`, "package net.example.other;\n");
    provide(BASE_TOOLS);
    const before = snapshot();

    const result = run();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("several MainActivity");
    expect(snapshot()).toEqual(before);
  });
});
