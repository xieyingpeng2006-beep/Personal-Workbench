import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";

const [runtimePath, modelPath, mode] = process.argv.slice(2);
assert(runtimePath && modelPath && (!mode || mode === "--metal"), "Expected llama-server path, GGUF path and optionally --metal");
const runtime = resolve(runtimePath);
const model = resolve(modelPath);
const cwd = dirname(runtime);
const env = { ...process.env };
delete env.GGML_BACKEND_PATH;
const device = mode ? execFileSync(runtime, ["--list-devices"], {
  cwd, env, encoding: "utf8", timeout: 10000, windowsHide: true,
}).match(/^\s*(MTL\d+):/m)?.[1] : "none";
assert(device, "Metal device is required for this run");

const socket = createServer();
socket.listen(0, "127.0.0.1");
await once(socket, "listening");
const { port } = socket.address();
await new Promise((done, reject) => socket.close(error => error ? reject(error) : done()));
const token = randomUUID();
const headers = { Authorization: `Bearer ${token}` };
const endpoint = `http://127.0.0.1:${port}`;
const child = spawn(runtime, [
  "--model", model, "--host", "127.0.0.1", "--port", String(port),
  "--api-key", token, "--ctx-size", "256", "--parallel", "1", "--threads", "2",
  "--no-webui", "--no-warmup", "--fit", "off", "--device", device, "--n-gpu-layers", mode ? "all" : "0",
  ...(mode ? ["--log-verbosity", "5"] : []),
], { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
let startupError;
const exit = new Promise(done => {
  child.once("error", error => { startupError = error; done(); });
  child.once("exit", done);
});
let output = "";
let offloaded = false;
const metalAssignment = mode && new RegExp(
  `(?:load_tensors|resolve_fused_ops):[^\n]*layer\\s+\\d+\\s+(?:is\\s+)?assigned to device ${device}\\b`,
  "i",
);
for (const stream of [child.stdout, child.stderr]) {
  let previous = "";
  stream.on("data", data => {
    const chunk = data.toString();
    const evidence = previous + chunk;
    if (metalAssignment && !offloaded) {
      offloaded = /offloaded [1-9]\d*\/\d+ layers to GPU/i.test(evidence) || metalAssignment.test(evidence);
    }
    previous = evidence.slice(-512);
    output = (output + chunk).slice(-12000);
  });
}
try {
  console.log(`Starting the bundled llama-server inference check on ${mode ? device : "CPU"}`);
  let ready = false;
  const deadline = Date.now() + 120_000;
  while (!ready && Date.now() < deadline) {
    if (startupError) throw startupError;
    if (child.exitCode !== null || child.signalCode !== null) throw new Error("llama-server exited during startup");
    ready = await fetch(`${endpoint}/health`, { headers, signal: AbortSignal.timeout(1000) })
      .then(response => response.ok, () => false);
    if (!ready) await setTimeout(250);
  }
  assert(ready, "llama-server did not become ready");
  const response = await fetch(`${endpoint}/completion`, {
    method: "POST", headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "Once upon a time", n_predict: 12, temperature: 0 }),
    signal: AbortSignal.timeout(60000),
  });
  assert(response.ok, `Inference returned HTTP ${response.status}`);
  const result = await response.json();
  assert.equal(typeof result.content, "string");
  assert(result.content.trim().length > 0, "Expected generated text from the actual inference runtime");
  if (mode) {
    assert(offloaded, "The Metal smoke run must assign model layers to the GPU");
  }
  console.log(`Native llama-server inference passed on ${mode ? device : "CPU"}`);
} catch (error) {
  console.error(output);
  throw error;
} finally {
  child.kill();
  await Promise.race([exit, setTimeout(3000)]);
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
}
