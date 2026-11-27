import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);

if (process.platform === "darwin" && process.arch === "x64" && ["build", "bundle"].includes(args[0])) {
  const config = JSON.parse(readFileSync(new URL("../src-tauri/tauri.macos.conf.json", import.meta.url), "utf8"));
  const frameworks = config.bundle.macOS.frameworks.filter(path => !path.endsWith("/libggml-metal.1.dylib"));
  const override = ["--config", JSON.stringify({ bundle: { macOS: { frameworks } } })];
  const separator = args.indexOf("--");
  args.splice(separator === -1 ? args.length : separator, 0, ...override);
}

const result = spawnSync(process.execPath, [require.resolve("@tauri-apps/cli/tauri.js"), ...args], { stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
