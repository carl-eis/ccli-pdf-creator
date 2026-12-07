// The app version lives in package.json. tauri.conf.json reads it from there
// ("version": "../package.json"); this script copies it into Cargo.toml and
// Cargo.lock, which can't point at another file.
//
//   node scripts/sync-version.mjs            write package.json's version into Cargo.*
//   node scripts/sync-version.mjs --check    fail if anything disagrees
//   node scripts/sync-version.mjs --check --tag v1.2.3
//                                            ...and also with a release tag
//
// `npm version <x.y.z>` runs this automatically (see the "version" script).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const paths = {
  pkg: join(root, "package.json"),
  conf: join(root, "src-tauri", "tauri.conf.json"),
  toml: join(root, "src-tauri", "Cargo.toml"),
  lock: join(root, "src-tauri", "Cargo.lock"),
};
const CRATE = "ccli-downloader";

const args = process.argv.slice(2);
const check = args.includes("--check");
const tagIdx = args.indexOf("--tag");
const tag = tagIdx >= 0 ? args[tagIdx + 1] : undefined;

const version = JSON.parse(readFileSync(paths.pkg, "utf8")).version;
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  // MSI (WiX) only accepts plain numeric versions.
  fail(`package.json version "${version}" must be plain MAJOR.MINOR.PATCH`);
}

// The `version = "..."` line inside Cargo.toml's [package] table.
const tomlRe = /(\[package\][^[]*?\nversion\s*=\s*")([^"]*)(")/;
// The `version = "..."` line of our crate's [[package]] entry in Cargo.lock.
const lockRe = new RegExp(
  `(\\[\\[package\\]\\]\\r?\\nname = "${CRATE}"\\r?\\nversion = ")([^"]*)(")`,
);

const problems = [];
const conf = JSON.parse(readFileSync(paths.conf, "utf8"));
if (conf.version !== "../package.json") {
  problems.push(
    `tauri.conf.json "version" should be "../package.json", is "${conf.version}"`,
  );
}

for (const [name, re] of [
  ["toml", tomlRe],
  ["lock", lockRe],
]) {
  const text = readFileSync(paths[name], "utf8");
  const m = text.match(re);
  if (!m) fail(`couldn't find the ${CRATE} version in ${paths[name]}`);
  if (m[2] === version) continue;
  if (check) {
    problems.push(`${paths[name]} has ${m[2]}, package.json has ${version}`);
  } else {
    writeFileSync(paths[name], text.replace(re, `$1${version}$3`));
    console.log(`${paths[name]}: ${m[2]} -> ${version}`);
  }
}

if (tag !== undefined && tag !== `v${version}`) {
  problems.push(`tag "${tag}" doesn't match package.json version v${version}`);
}

if (problems.length) fail(problems.join("\n"));
if (check) console.log(`version ${version} is consistent`);

function fail(msg) {
  console.error(`sync-version: ${msg}`);
  process.exit(1);
}
