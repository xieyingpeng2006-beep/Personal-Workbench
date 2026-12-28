// @vitest-environment node
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { expect, it } from "vitest";

const project = resolve(import.meta.dirname, "..");
const pkg = JSON.parse(readFileSync(join(project, "package.json"), "utf8"));
const config = JSON.parse(readFileSync(join(project, "src-tauri/tauri.conf.json"), "utf8"));

it.each(["release", "tauri"])("the actual %s entry rejects frontend failure even with stale dist", (entry) => {
  const fixture = mkdtempSync(join(tmpdir(), "wb-release-gate-"));
  let failed = false;
  try {
    mkdirSync(join(fixture, "dist"));
    mkdirSync(join(fixture, "scripts"));
    mkdirSync(join(fixture, "src-tauri/src"), { recursive: true });
    symlinkSync(join(project, "node_modules"), join(fixture, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    copyFileSync(join(project, "scripts/tauri.mjs"), join(fixture, "scripts/tauri.mjs"));
    copyFileSync(join(project, "src-tauri/tauri.macos.conf.json"), join(fixture, "src-tauri/tauri.macos.conf.json"));
    writeFileSync(join(fixture, "dist/index.html"), "STALE DIST MUST NOT BE PACKAGED");
    writeFileSync(join(fixture, "package.json"), JSON.stringify({ name: "release-gate-test", version: "0.1.0", scripts: {
      release: pkg.scripts.release, tauri: pkg.scripts.tauri, build: "node fail-build.cjs",
    } }));
    writeFileSync(join(fixture, "fail-build.cjs"), 'require("node:fs").writeFileSync("build-attempted", "yes"); console.error("FRONTEND_BUILD_FAILED"); process.exit(42);');
    writeFileSync(join(fixture, "src-tauri/tauri.conf.json"), JSON.stringify(config));
    writeFileSync(join(fixture, "src-tauri/Cargo.toml"), '[package]\nname = "release-gate-test"\nversion = "0.1.0"\nedition = "2021"\n');
    writeFileSync(join(fixture, "src-tauri/src/main.rs"), 'fn main() { panic!("must not compile"); }');
    const npmCli = process.env.npm_execpath;
    expect(npmCli, "run this check through npm test").toBeTruthy();
    const args = [npmCli!, "run", entry, "--", ...(entry === "tauri" ? ["build"] : [])];
    // The real CLI invokes Cargo metadata and a nested npm run. On a busy Windows
    // host the previous 30s deadline killed npm before its child released cwd.
    const result = spawnSync(process.execPath, args, { cwd: fixture, encoding: "utf8", timeout: 90000, windowsHide: true,
      env: { ...process.env, PATH: join(project, "node_modules/.bin") + delimiter + (process.env.PATH ?? ""), CI: "true", NO_COLOR: "1", CARGO_NET_OFFLINE: "true" },
    });
    const output = result.stdout + result.stderr;
    expect(result.error, output).toBeUndefined();
    expect(result.status, output).not.toBe(0);
    expect(existsSync(join(fixture, "build-attempted")), output).toBe(true);
    expect(output).toContain("FRONTEND_BUILD_FAILED");
    expect(output).toMatch(/beforeBuildCommand.*(failed|non-zero|exit)/i);
    expect(existsSync(join(fixture, "src-tauri/target"))).toBe(false);
    expect(readFileSync(join(fixture, "dist/index.html"), "utf8")).toBe("STALE DIST MUST NOT BE PACKAGED");
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    const target = resolve(fixture);
    if (dirname(target) !== resolve(tmpdir()) || !basename(target).startsWith("wb-release-gate-")) {
      throw new Error("Refusing to remove an unexpected fixture path");
    }
    try {
      rmSync(target, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
    } catch (error) {
      // Do not mask the actual subprocess failure with a secondary cleanup error.
      if (!failed) throw error;
      console.warn("Could not remove release test fixture", error);
    }
  }
}, 105000);
