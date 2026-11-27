import { execFileSync } from "node:child_process";
import { lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";

const [mode, ...roots] = process.argv.slice(2);
if (!["source", "payload"].includes(mode) || (mode === "payload" && !roots.length)) {
  throw new Error("Usage: node scripts/check-release-privacy.mjs source | payload <path>...");
}

const project = process.cwd();
const findings = new Set();
const sensitiveName = /(?:^|\/)(?:\.env(?:\..+)?|auth\.json|secrets?\.dat|id_(?:ed25519|rsa)|(?:business[-_])?backups?|[^/]+\.(?:db(?:-wal|-shm)?|sqlite3?|pem|key|p12|pfx|mobileprovision|log|map|pdb|gguf))(?:\/|$)/i;
const knownKeys = /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----\r?\n(?:[A-Za-z0-9+/=]+\r?\n){1,200}-----END (?:[A-Z ]+ )?PRIVATE KEY-----|(?<![a-zA-Z\d_-])(?:(?:ghp_|gho_|github_pat_|gitee_pat_)[a-zA-Z\d_]{24,}|sk-(?:proj-|ant-)?[a-zA-Z\d_-]{28,}|AKIA[A-Z\d]{16}|eyJ[a-zA-Z\d_-]{12,}\.eyJ[a-zA-Z\d_-]{12,}\.[a-zA-Z\d_-]{16,})(?![a-zA-Z\d_-])/g;
const normalizedPaths = [homedir(), process.env.HOURCHORD_PRIVATE_ROOT]
  .filter(Boolean)
  .map(value => value.replaceAll("\\", "/").toLowerCase());
const identityPattern = /\b[a-z]:\/(?:users\/(?:\d{5,}|[^/\s]+\/(?:appdata|desktop|documents|downloads|\.codex))|personal workbench)(?:\/|(?=\s|$))|\/users\/(?:\d{5,}|[^/\s]+\/(?:desktop|documents|downloads|\.codex))\//i;
let count = 0;

function inspect(path, top) {
  const name = relative(top, path).replaceAll("\\", "/") || ".";
  const record = reason => findings.add(name + " [" + reason + "]");
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) {
    if (mode === "payload" && name === "Applications" && readlinkSync(path) === "/Applications") return;
    return record("unexpected link");
  }
  if (sensitiveName.test(name)) record("private data or debug file name");
  if (stat.isDirectory()) {
    for (const leaf of readdirSync(path)) inspect(join(path, leaf), top);
    return;
  }
  if (!stat.isFile()) return record("unexpected file type");
  count++;
  // PDB pointers and absolute paths in native executables can appear as either ASCII or UTF-16.
  const bytes = readFileSync(path);
  const corpus = [bytes.toString("utf8")];
  if (mode === "payload" && /\.(?:exe|dll|dylib|dmg|ico|icns)$/i.test(name)) {
    corpus.push(bytes.toString("utf16le"), bytes.subarray(1).toString("utf16le"));
  }
  for (const text of corpus) {
    // The gate contains the credential format markers themselves.
    if (name !== "scripts/check-release-privacy.mjs" && [...text.matchAll(knownKeys)].some(([value]) =>
      !/fixture|synthetic|placeholder|example|fake|redacted|test|0{8,}|x{8,}/i.test(value)
    )) record("credential-shaped content");
    const paths = text.replace(/\\+/g, "/").toLowerCase();
    if (normalizedPaths.some(root => paths.includes(root + "/")) || identityPattern.test(paths)) {
      record("machine-specific path");
    }
  }
}

if (mode === "source") {
  const files = execFileSync("git", ["ls-files", "-z", "-c", "-o", "--exclude-standard"], {
    encoding: "utf8", maxBuffer: 4 * 1024 * 1024,
  }).split("\0");
  for (const name of new Set(files.filter(Boolean))) {
    if (!readdirSync(resolve(project, name, "..")).includes(name.split("/").at(-1))) continue;
    inspect(resolve(project, name), project);
  }
} else {
  for (const root of roots) {
    const path = resolve(root);
    inspect(path, lstatSync(path).isDirectory() ? path : resolve(path, ".."));
  }
}
if (findings.size) {
  console.error([...findings].sort().join("\n"));
  process.exitCode = 1;
}
console.log("Inspected " + count + " files (" + mode + "), " + findings.size + " finding(s).");
