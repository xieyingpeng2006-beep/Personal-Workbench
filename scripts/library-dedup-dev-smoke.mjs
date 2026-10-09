// Native P4.2 metadata dedup regression. Only runs with an idle player and owns every fixture.
// Start tauri dev with a localhost CDP port; no debugging setting is persisted.
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

const port = process.env.WB_TEST_CDP_PORT || "19225";
const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json());
const target = targets.find(item => item.type === "page" && item.url.startsWith("http://localhost:1420/"));
assert(target, "Development WebView is required");
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, { once: true }); socket.addEventListener("error", reject, { once: true }); });
let sequence = 0;
const pending = new Map();
socket.addEventListener("message", event => {
  const message = JSON.parse(event.data), waiter = pending.get(message.id);
  if (!waiter) return;
  pending.delete(message.id); clearTimeout(waiter.timer);
  if (message.error) waiter.reject(new Error(JSON.stringify(message.error))); else waiter.resolve(message.result);
});
const send = (method, params) => new Promise((resolve, reject) => {
  const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(new Error(`Timeout: ${method}`)); }, 20000);
  pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }));
});
const evaluate = async expression => {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
};
const invoke = (command, args = {}) => evaluate(`window.__wbExperience.api.libraryInvoke(${JSON.stringify(command)},${JSON.stringify(args)})`);
const waitFor = async expression => {
  const until = Date.now() + 15000;
  while (Date.now() < until) {
    if (await evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Condition not met: ${expression}`);
};

const fixtureTitle = `WB duplicate ${randomUUID()}`;
const wav = (album, seconds = 1) => {
  const audio = Buffer.alloc(44 + 16000 * seconds);
  audio.write("RIFF"); audio.write("WAVEfmt ", 8); audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22); audio.writeUInt32LE(8000, 24); audio.writeUInt32LE(16000, 28);
  audio.writeUInt16LE(2, 32); audio.writeUInt16LE(16, 34); audio.write("data", 36); audio.writeUInt32LE(16000 * seconds, 40);
  const chunks = [["INAM", fixtureTitle], ["IART", "WB Artist"], ["IPRD", album]].map(([key, value]) => {
    const data = Buffer.from(value + "\0", "utf8");
    const chunk = Buffer.alloc(8 + data.length + data.length % 2);
    chunk.write(key); chunk.writeUInt32LE(data.length, 4); data.copy(chunk, 8); return chunk;
  });
  const info = Buffer.concat([Buffer.from("INFO"), ...chunks]);
  const header = Buffer.alloc(8); header.write("LIST"); header.writeUInt32LE(info.length, 4);
  const bytes = Buffer.concat([audio, header, info]); bytes.writeUInt32LE(bytes.length - 8, 4);
  return bytes;
};
let directory, ready = false;
const owned = value => {
  if (!directory) return false;
  const relative = path.relative(directory, value.replace(/^\\\\\?\\/, ""));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};
try {
  await evaluate(`(async()=>{
    const api=await import('/src/lib/music/library.ts'), {player}=await import('/src/lib/player.ts');
    if(player.audio.src||['local','netease','kugou'].some(source=>player.queueFor(source).length)) throw Error('Player is in use; native smoke skipped');
    window.__wbExperience={api,player};return true;
  })()`);
  ready = true;
  directory = await mkdtemp(path.join(tmpdir(), "wb-library-dedup-"));
  const original = path.join(directory, "XXX.wav"), copy = path.join(directory, "XXX (1).wav");
  const bytes = wav("Studio");
  await writeFile(original, bytes);
  const args = () => ({ path: directory, recursive: true, requestId: randomUUID() });
  const first = await invoke("library_import_folder", args()); assert.equal(first.added_count, 1);
  let tracks = (await invoke("library_list")).tracks.filter(item => owned(item.canonical_path));
  assert.equal(tracks.length, 1); assert.equal(tracks[0].title, fixtureTitle); assert.deepEqual(tracks[0].artists, ["WB Artist"]);
  const originalId = tracks[0].id;
  await writeFile(copy, bytes);
  const copied = await invoke("library_import_folder", args());
  assert.equal(copied.added_count, 0); assert.equal(copied.duplicate_count, 2);
  tracks = (await invoke("library_list")).tracks.filter(item => owned(item.canonical_path));
  assert.equal(tracks.length, 1); assert.equal(tracks[0].id, originalId);
  await writeFile(path.join(directory, "Live.wav"), wav("Live"));
  await writeFile(path.join(directory, "Long.wav"), wav("Studio", 2));
  const versions = await invoke("library_import_folder", args()); assert.equal(versions.added_count, 2);
  tracks = (await invoke("library_list")).tracks.filter(item => owned(item.canonical_path));
  assert.equal(tracks.length, 3); assert(tracks.some(item => item.album === "Live")); assert(tracks.some(item => item.duration_ms === 2000));
  await evaluate(`(()=>{
    const s=window.__wbExperience;
    s.guard=()=>{if(s.player.audio.src||['local','netease','kugou'].some(source=>s.player.queueFor(source).length))throw Error('User playback detected; stop UI automation');};
    s.guard();
    [...document.querySelectorAll('button')].find(button=>button.textContent==='打开播放器')?.click();
    [...document.querySelectorAll('.mp-tab')].find(button=>button.textContent==='本地曲库')?.click();
    [...document.querySelectorAll('.mp-library-actions button')].find(button=>button.textContent==='刷新')?.click();return true;
  })()`);
  await waitFor(`[...document.querySelectorAll('.mp-library-root')].some(row=>row.textContent.includes(${JSON.stringify(directory)}))`);
  await evaluate(`(()=>{window.__wbExperience.guard();const row=[...document.querySelectorAll('.mp-library-root')].find(row=>row.textContent.includes(${JSON.stringify(directory)}));[...row.querySelectorAll('button')].find(button=>button.textContent==='重新扫描').click();return true;})()`);
  await waitFor("document.querySelector('.mp-library-dialog')?.textContent.includes('检测到 4 首重复歌曲，已自动跳过')");
  await evaluate("document.querySelector('.mp-library-dialog button').click()");
  assert.equal((await invoke("library_list")).tracks.filter(item => owned(item.canonical_path)).length, 3);
  assert.deepEqual(await readFile(original), bytes); assert.deepEqual(await readFile(copy), bytes);
  console.log("PASS native tagged renamed-copy dedup, stable original UUID, album/duration version boundaries and duplicate success popup");
} finally {
  try {
    if (ready) {
      if (directory) {
        const snapshot = await invoke("library_list");
        for (const track of snapshot.tracks.filter(item => owned(item.canonical_path))) await invoke("library_remove_track", { trackId: track.id });
        for (const root of snapshot.roots.filter(item => owned(item.canonical_path))) await invoke("library_remove_root", { rootId: root.id });
      }
      await evaluate("(()=>{const s=window.__wbExperience;if(!s.player.audio.src&&!['local','netease','kugou'].some(source=>s.player.queueFor(source).length)){[...document.querySelectorAll('.mp-library-actions button')].find(button=>button.textContent==='刷新')?.click();}delete window.__wbExperience;return true;})()");
    }
    if (directory) {
      assert.equal(path.dirname(path.resolve(directory)), path.resolve(tmpdir()));
      assert(path.basename(directory).startsWith("wb-library-dedup-"));
      await rm(directory, { recursive: true });
    }
  } finally { socket.close(); }
}
