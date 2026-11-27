import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync,
  readFileSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const release = "b12675";
const macAssets = {
  arm64: "70c8f63d7b56477f950b12071d6ea2ef1a0d39a416779359dbb80a1d98da1626",
  x64: "bb7990a00684d6029804c9a37f8752e02d88b71b365882929b7588d6d3165390",
};

if (process.platform === "win32") {
  execFileSync("powershell", [
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
    fileURLToPath(new URL("prepare-local-runtime.ps1", import.meta.url)),
  ], { stdio: "inherit" });
} else if (process.platform === "darwin") {
  await prepareMac();
}

async function prepareMac() {
  const arch = process.arch;
  const digest = macAssets[arch];
  const expectedArch = arch === "arm64" ? "aarch64" : "x86_64";
  const targetArch = process.env.TAURI_ENV_ARCH;
  if (!digest || (targetArch && ![arch, expectedArch].includes(targetArch))) {
    throw new Error("Build Hourchord using native Node and Rust for the same macOS architecture.");
  }

  const libraries = [
    "libggml", "libggml-base", "libggml-blas", "libggml-cpu", "libggml-rpc",
    "libllama", "libllama-common", "libmtmd",
    ...(arch === "arm64" ? ["libggml-metal"] : []),
  ];
  const files = [
    ["llama-server", "llama-server"],
    ["libllama-server-impl.dylib", "libllama-server-impl.dylib"],
    ["LICENSE", "LICENSE-llama.cpp"],
    ...libraries.map(name => [`${name}.1.0.0.dylib`, `${name}.1.dylib`]),
  ];
  const destination = fileURLToPath(new URL("../src-tauri/local-runtime/macos", import.meta.url));
  const marker = join(destination, "runtime-version.txt");
  const sidecar = join(destination, `llama-server-${expectedArch}-apple-darwin`);
  const version = `${release} ${arch} ${digest} bundled-sidecar-v2\n`;
  if (existsSync(marker) && readFileSync(marker, "utf8") === version &&
      existsSync(sidecar) &&
      files.every(([, name]) => existsSync(join(destination, name)))) return;

  mkdirSync(destination, { recursive: true });
  rmSync(marker, { force: true });
  const staging = mkdtempSync(join(tmpdir(), "hourchord-runtime-"));
  try {
    const asset = `llama-${release}-bin-macos-${arch}.tar.gz`;
    const archive = join(staging, asset);
    execFileSync("/usr/bin/curl", [
      "--fail", "--silent", "--show-error", "--location", "--retry", "3",
      "--output", archive,
      `https://github.com/ggml-org/llama.cpp/releases/download/${release}/${asset}`,
    ], { stdio: "inherit" });
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(archive)) hash.update(chunk);
    if (hash.digest("hex") !== digest) throw new Error("llama.cpp macOS archive checksum mismatch");

    const root = `llama-${release}`;
    execFileSync("/usr/bin/tar", [
      "-xf", archive, "-C", staging, ...files.map(([name]) => `${root}/${name}`),
    ], { stdio: "inherit" });
    for (const [source, name] of files) {
      const next = join(destination, `.${name}.next`);
      copyFileSync(join(staging, root, source), next);
      chmodSync(next, name === "llama-server" ? 0o755 : 0o644);
      const updated = name.endsWith(".dylib") && redactMacBuildPaths(next);
      if (name === "llama-server") {
        execFileSync("/usr/bin/install_name_tool", ["-add_rpath", "@executable_path/../Frameworks", next],
          { stdio: "inherit" });
      }
      if (name === "llama-server" || updated) {
        execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", next], { stdio: "inherit" });
      }
      renameSync(next, join(destination, name));
    }
    copyFileSync(join(destination, "llama-server"), sidecar);
    if (arch === "x64") rmSync(join(destination, "libggml-metal.1.dylib"), { force: true });
    writeFileSync(marker, version);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

// The checksum-pinned upstream dylibs contain build paths in diagnostics and
// symbol strings. Replace their exact prefix without moving any Mach-O offsets.
function redactMacBuildPaths(path) {
  const runtime = readFileSync(path);
  if (runtime.length < 32 || runtime.readUInt32LE(0) !== 0xfeedfacf) {
    throw new Error("Unexpected llama.cpp Mach-O header");
  }
  const prefix = Buffer.from(["", "Users", "runner", "work", "llama.cpp", "llama.cpp", ""].join("/"));
  const replacement = Buffer.from("upstream/llama.cpp/".padEnd(prefix.length, "/"));
  const endOfLoadCommands = 32 + runtime.readUInt32LE(20);
  let changed = false;
  for (let offset = runtime.indexOf(prefix); offset !== -1; offset = runtime.indexOf(prefix, offset + prefix.length)) {
    if (offset < endOfLoadCommands) {
      throw new Error("Upstream build path is referenced by a Mach-O load command");
    }
    replacement.copy(runtime, offset);
    changed = true;
  }
  if (changed) writeFileSync(path, runtime);
  return changed;
}
