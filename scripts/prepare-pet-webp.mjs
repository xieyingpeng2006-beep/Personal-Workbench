import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const ffmpeg = process.argv[2] || "ffmpeg";
const root = fileURLToPath(new URL("../public/whale/", import.meta.url));
const source = join(root, "anim");
const destination = join(root, "anim-webp");
const run = promisify(execFile);
mkdirSync(destination, { recursive: true });
const entries = readdirSync(source).filter(name => name.endsWith(".webm")).sort();
const durations = new Map(entries.map(entry => [entry.slice(0, -5), 0]));
let index = 0;
async function worker() {
  while (index < entries.length) await convert(entries[index++]);
}
await Promise.all(Array.from({ length: Math.min(6, availableParallelism()) }, worker));
writeFileSync(fileURLToPath(new URL("../src/lib/petWebpDurations.json", import.meta.url)),
  JSON.stringify(Object.fromEntries(durations), null, 2) + "\n");

async function convert(entry) {
  const name = entry.slice(0, -5);
  const output = join(destination, `${name}.webp`);
  await run(ffmpeg, [
    "-hide_banner", "-loglevel", "error", "-y", "-filter_threads", "1",
    "-threads", "2", "-c:v", "libvpx-vp9",
    "-i", join(source, entry), "-an", "-vf", "fps=12,scale=320:180:flags=lanczos",
    "-threads", "1", "-c:v", "libwebp_anim", "-pix_fmt", "yuva420p", "-quality", "54",
    "-compression_level", "4", "-loop", "0", output,
  ]);
  const webp = readFileSync(output);
  let duration = 0;
  let frames = 0;
  for (let offset = 12; offset + 8 <= webp.length;) {
    const chunk = webp.toString("ascii", offset, offset + 4);
    const size = webp.readUInt32LE(offset + 4);
    if (chunk === "ANMF" && size >= 16) {
      duration += webp.readUIntLE(offset + 8 + 12, 3);
      frames++;
    }
    offset += 8 + size + (size % 2);
  }
  if (frames < 2 || duration <= 0 || !(webp[20] & 0x10)) {
    throw new Error(`Expected an animated WebP with alpha for ${name}`);
  }
  durations.set(name, duration);
}
