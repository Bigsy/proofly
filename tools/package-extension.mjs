// Invoked by package-store.sh after vendor verification. No network access.
import { execFileSync } from "node:child_process";
import {
  cpSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";

const [mode, ...assets] = process.argv.slice(2);
const readJSON = (path) => JSON.parse(readFileSync(path, "utf8"));
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

function releaseCommit(version) {
  if (git("rev-parse", "--is-shallow-repository") === "true") {
    throw new Error("The version check needs full Git history. Fetch it with git fetch --unshallow.");
  }
  const dirty = git("status", "--porcelain", "--untracked-files=all", "--", ...assets, "package.json", "package-lock.json");
  if (dirty) throw new Error("Commit the release files first or run npm run pack:dev.\n" + dirty);

  // Use the first commit on this branch to introduce the version. This
  // survives a fresh clone or an empty dist/, and permits later docs/tests.
  const pattern = `"version"[[:space:]]*:[[:space:]]*"${version.replaceAll(".", "[.]")}"`;
  const [commit] = git("log", "--first-parent", "--reverse", "--format=%H", "-G", pattern,
    "--", "manifest.json").split("\n");
  if (!commit) throw new Error(`No release commit found for ${version}.`);
  if (git("diff", "--name-only", commit, "HEAD", "--", ...assets)) {
    throw new Error(`Version ${version} already belongs to ${commit.slice(0, 12)}. Bump the version or run npm run pack:dev.`);
  }
  const legacy = readdirSync("dist").find((file) => file === `proofly-v${version}.zip`
    || file === `proofly-${version}.zip` || (file.startsWith(`proofly-${version}-`) && file.endsWith(".zip")));
  if (legacy) throw new Error(`An older upload already exists at dist/${legacy}. Bump the version or run npm run pack:dev.`);
  return commit;
}

function developmentZip(stage, file, manifest) {
  const work = join(stage, "work");
  mkdirSync(work);
  for (const asset of assets) {
    cpSync(asset, join(work, asset), {
      recursive: true,
      filter: (path) => !basename(path).startsWith(".") && !lstatSync(path).isSymbolicLink(),
    });
  }
  const dev = { ...manifest, name: `${manifest.name} (Development)`, version_name: `${manifest.version} dev` };
  writeFileSync(join(work, "manifest.json"), JSON.stringify(dev, null, 2) + "\n");
  execFileSync("zip", ["-qr", resolve(file), ...assets], { cwd: work });
}

function pack() {
  if (!["--store", "--dev"].includes(mode) || !assets.length) throw new Error("Use npm run pack:store or npm run pack:dev.");
  const manifest = readJSON("manifest.json");
  const { version } = manifest;
  const lock = readJSON("package-lock.json");
  if (!/^\d+\.\d+\.\d+$/.test(version)
    || [readJSON("package.json").version, lock.version, lock.packages[""].version].some((v) => v !== version)) {
    throw new Error("Version mismatch. Update manifest.json, package.json and package-lock.json together.");
  }

  const store = mode === "--store";
  const folder = join("dist", store ? "store" : "dev");
  mkdirSync(folder, { recursive: true });
  const commit = store ? releaseCommit(version) : null;
  const stage = mkdtempSync(join(folder, ".build-"));
  const file = join(stage, "package.zip");
  const name = store ? `proofly-v${version}.zip`
    : `proofly-dev-${version}-${Date.now()}-${stage.slice(-6)}.zip`;
  const output = join(folder, name);
  try {
    if (store) {
      // Git includes the source commit in the ZIP comment. Packaging from
      // the commit also excludes ignored files and concurrent local edits.
      execFileSync("git", ["archive", "--format=zip", "-9", "--output=" + file, commit, "--", ...assets],
        { env: { ...process.env, TZ: "UTC" } });
    } else {
      developmentZip(stage, file, manifest);
    }
    execFileSync("unzip", ["-tqq", file]);
    // Publish a complete archive without overwriting a prior upload, even
    // if two processes race. An identical rebuild simply returns its path.
    try {
      linkSync(file, output);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (!store || !lstatSync(output).isFile() || !readFileSync(output).equals(readFileSync(file))) {
        throw new Error(`Refusing to overwrite ${output} with different contents.`, { cause: error });
      }
    }
    console.log(output);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

try {
  pack();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
