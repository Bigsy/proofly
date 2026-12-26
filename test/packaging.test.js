// @vitest-environment node
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

// Package a tiny repository with the real release scripts. The vendor hashes
// themselves are covered by harper-vendor.test.js, against the full assets.
let dir;
const path = (name) => join(dir, name);
const write = (file, content) => writeFileSync(path(file), content);
const run = (command, ...args) => execFileSync(command, args, { cwd: dir, encoding: "utf8", stdio: "pipe" }).trim();
const git = (...args) => run("git", "-c", "user.name=Package Test", "-c", "user.email=test@example.test",
  "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args);
const pack = (...args) => run("bash", "tools/package-store.sh", ...args);
const readEntry = (zip, name) => run("unzip", "-p", zip, name);

function setVersion(version) {
  write("manifest.json", JSON.stringify({ name: "Proofly", manifest_version: 3, version }));
  write("package.json", JSON.stringify({ version }));
  write("package-lock.json", JSON.stringify({ version, packages: { "": { version } } }));
}

function refused(reason, ...args) {
  const result = spawnSync("bash", ["tools/package-store.sh", ...args], { cwd: dir, encoding: "utf8" });
  expect(result.status).not.toBe(0);
  expect(result.stdout).toBe("");
  expect(result.stderr).toMatch(reason);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "proofly-package-"));
  git("init", "--quiet");
  for (const folder of ["tools", "icons", "lib", "ui", "page", "popup", "options", "vendor"]) {
    mkdirSync(path(folder));
    write(folder + "/example", folder);
  }
  for (const file of ["background.js", "offscreen.html", "offscreen.js", "sidepanel.html", "sidepanel.js",
    "sidepanel.css", "rewrite.js", "LICENSE", "THIRD_PARTY_NOTICES.md", "PRIVACY.md"]) write(file, file);
  for (const name of ["package-store.sh", "package-extension.mjs"]) {
    copyFileSync(new URL("../tools/" + name, import.meta.url), path("tools/" + name));
  }
  write("tools/vendor-harper.sh", '[[ "$1" = --check ]] || exit 1\necho "Vendor checked"\n');
  write(".gitignore", "dist/\n.DS_Store\n");
  write("README.md", "development only");
  write("lib/.DS_Store", "hidden");
  setVersion("1.2.3");
  git("add", ".");
  git("commit", "-qm", "Release 1.2.3");
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("returns one immutable store ZIP from the version commit, even after a docs change", () => {
  const commit = git("rev-parse", "HEAD");
  const zip = pack();
  expect(zip).toBe("dist/store/proofly-v1.2.3.zip");
  expect(run("unzip", "-z", zip)).toContain(commit);
  const entries = run("unzip", "-Z1", zip).split("\n");
  expect(entries).toEqual(expect.arrayContaining(["manifest.json", "THIRD_PARTY_NOTICES.md", "vendor/example"]));
  expect(entries.some((name) => /tools|package\.json|README|DS_Store/.test(name))).toBe(false);
  const bytes = readFileSync(path(zip));
  write("README.md", "updated docs");
  git("commit", "-qam", "Update docs");
  expect(pack()).toBe(zip);
  expect(readFileSync(path(zip))).toEqual(bytes);
  expect(readdirSync(path("dist/store"))).toEqual(["proofly-v1.2.3.zip"]);
});

it("keeps working-tree changes in labelled development builds only", () => {
  write("lib/extra.js", "new file");
  refused(/pack:dev/);
  write("background.js", "work in progress");
  const zip = pack("--dev");
  expect(zip).toMatch(/^dist\/dev\/proofly-dev-1\.2\.3-.*\.zip$/);
  expect(JSON.parse(readEntry(zip, "manifest.json"))).toMatchObject({
    name: "Proofly (Development)", version_name: "1.2.3 dev", version: "1.2.3",
  });
  expect(readEntry(zip, "background.js")).toBe("work in progress");
  expect(readEntry(zip, "lib/extra.js")).toBe("new file");
  expect(JSON.parse(readFileSync(path("manifest.json"), "utf8")).name).toBe("Proofly");
  git("add", "lib/extra.js", "background.js");
  refused(/pack:dev/);
});

it("refuses different committed payloads for a released version even with no local ZIP", () => {
  write("background.js", "different release");
  git("commit", "-qam", "Change extension without a version bump");
  refused(/already belongs/);
  setVersion("1.2.4");
  git("commit", "-qam", "Release 1.2.4");
  const zip = pack();
  expect(zip).toBe("dist/store/proofly-v1.2.4.zip");
  expect(readEntry(zip, "background.js")).toBe("different release");
});

it("never overwrites an existing ZIP or creates a second upload alongside a legacy ZIP", () => {
  mkdirSync(path("dist/store"), { recursive: true });
  const existing = "dist/store/proofly-v1.2.3.zip";
  write(existing, "different archive");
  refused(/Refusing to overwrite/);
  expect(readFileSync(path(existing), "utf8")).toBe("different archive");
  write("dist/proofly-1.2.3-20261214-141500.zip", "older timestamped build");
  refused(/older upload/);
});

it("rejects inconsistent metadata and verifies vendor assets for both build modes", () => {
  write("package.json", JSON.stringify({ version: "1.2.4" }));
  refused(/Version mismatch/);
  setVersion("1.2.3");
  write("tools/vendor-harper.sh", 'echo "Bad vendor" >&2\nexit 1\n');
  refused(/Bad vendor/);
  refused(/Bad vendor/, "--dev");
  refused(/Usage/, "--unknown");
});
