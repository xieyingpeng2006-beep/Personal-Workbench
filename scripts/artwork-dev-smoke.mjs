// Run against an otherwise idle `tauri dev` WebView2 with a localhost CDP port.
// Only this script's unique temporary directory and database rows are removed.
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

const port = process.env.WB_TEST_CDP_PORT || "19226";
const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json());
const target = targets.find(t => t.type === "page" && /^http:\/\/localhost:1420\//.test(t.url));
assert(target, "Tauri development WebView must be open");
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, { once: true }); socket.addEventListener("error", reject, { once: true }); });
let sequence = 0;
const pending = new Map();
socket.addEventListener("message", event => {
  const value = JSON.parse(event.data);
  if (!value.id) return;
  const item = pending.get(value.id);
  if (!item) return;
  pending.delete(value.id); clearTimeout(item.timer);
  if (value.error) item.reject(new Error(JSON.stringify(value.error))); else item.resolve(value.result);
});
const send = (method, params) => new Promise((resolve, reject) => {
  const id = ++sequence;
  const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 30000);
  pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }));
});
const evaluate = async expression => {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ": " + result.exceptionDetails.exception?.description);
  return result.result.value;
};
const invoke = (command, args = {}) => evaluate(`window.__wbArtworkSmoke.api.libraryInvoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`);
const waitFor = async (expression, timeout = 10000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Native verification timed out: ${expression}`);
};

function wav() {
  const b = Buffer.alloc(44 + 8000 * 30 * 2);
  b.write("RIFF"); b.writeUInt32LE(b.length - 8, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(b.length - 44, 40); return b;
}
const mode = process.argv[2] || "prepare";
try {
  if (mode === "prepare") {
    await evaluate(`(async()=>{
      const api=await import('/src/lib/music/library.ts'), {player}=await import('/src/lib/player.ts');
      if(player.audio.src||['local','netease','kugou'].some(source=>player.queueFor(source).length))throw Error('Player is in use; native smoke skipped');
      const s=window.__wbArtworkSmoke={api,player,interrupted:false};
      s.input=e=>{if(e.isTrusted)s.interrupted=true;};
      window.addEventListener('pointerdown',s.input,true);window.addEventListener('keydown',s.input,true);
      s.guard=()=>{if(s.interrupted||['local','netease','kugou'].some(source=>s.player.queueFor(source).some(song=>!s.ids?.includes(song.id))))throw Error('User activity detected; stop native smoke');};return true;
    })()`);
    const directory = await mkdtemp(path.join(tmpdir(), "wb-artwork-native-"));
    await evaluate(`window.__wbArtworkSmoke.directory=${JSON.stringify(directory)}`);
    await writeFile(path.join(directory, "中文 封面.wav"), wav()); await writeFile(path.join(directory, "无封面.wav"), wav());
    for (const title of ["中文 封面", "无封面"]) await writeFile(path.join(directory, title + ".lrc"), "[00:00]测试歌词\n[00:10]第二行");
    const png = await evaluate(`(()=>{const canvas=document.createElement('canvas');canvas.width=600;canvas.height=600;const ctx=canvas.getContext('2d');ctx.fillStyle='#126c9c';ctx.fillRect(0,0,600,600);ctx.fillStyle='#f6c666';ctx.fillRect(100,100,400,400);return canvas.toDataURL('image/png').split(',')[1];})()`);
    await writeFile(path.join(directory, "中文 封面.PNG"), Buffer.from(png, "base64"));
    const imported = await invoke("library_import_folder", { path: directory, recursive: false, requestId: randomUUID() });
    assert.equal(imported.added_count, 2); assert.equal(imported.cover_warning_count, 0);
    const tracks = (await invoke("library_list")).tracks.filter(track => path.relative(directory, track.canonical_path.replace(/^\\\\\?\\/, "")).split(path.sep).length === 1);
    assert.equal(tracks.length, 2);
    const covered = tracks.find(track => track.title === "中文 封面"), empty = tracks.find(track => track.title === "无封面");
    assert(covered.cover_key); assert.equal(covered.cover_source, "sidecar"); assert.equal(covered.cover_edited, false); assert.equal(empty.cover_key, null);
    await evaluate(`window.__wbArtworkSmoke.ids=${JSON.stringify(tracks.map(track => track.id))}`);
    const url = await invoke("library_resolve_cover", { trackId: covered.id, requestId: randomUUID() });
    assert.equal(await evaluate(`(async()=>{const image=new Image();image.src=${JSON.stringify(url)};await image.decode();return image.width===512&&image.height===512;})()`), true);
    assert.equal(await invoke("library_resolve_cover", { trackId: empty.id, requestId: randomUUID() }), null);
    const song = await evaluate(`(async()=>{const s=window.__wbArtworkSmoke;s.guard();const {toSong}=await import('/src/lib/music/bridge.ts');const tracks=${JSON.stringify([covered, empty])};await s.player.setQueue(tracks.map(track=>toSong(s.api.libraryTrack(track))),0);s.player.seek(3);s.player.toggle();return {id:s.player.song.id,playing:s.player.playing,src:s.player.audio.src};})()`);
    assert.equal(song.id, covered.id); assert.equal(song.playing, false); assert(song.src.includes("asset"));
    await evaluate(`(()=>{const s=window.__wbArtworkSmoke;s.guard();[...document.querySelectorAll('button')].find(button=>button.textContent==='打开播放器')?.click();return true;})()`);
    await waitFor("!!document.querySelector('.mp-cover-ready')");
    const details = await evaluate(`(()=>{const s=window.__wbArtworkSmoke;const image=document.querySelector('.mp-cover-ready');return {playing:s.player.playing,ready:s.player.audio.readyState,position:s.player.audio.currentTime,cover:!!s.player.coverUrl,image:image?.naturalWidth,audio:document.querySelectorAll('audio').length};})()`);
    assert.equal(details.ready, 4); assert.equal(details.cover, true); assert.equal(details.image, 512); assert(details.position >= 3);
    const rescanned = await invoke("library_import_folder", { path: directory, recursive: false, requestId: randomUUID() }); assert.equal(rescanned.added_count, 0);
    await evaluate(`window.__wbArtworkSmoke.guard();window.__wbArtworkSmoke.player.refreshCover()`); await waitFor("!!document.querySelector('.mp-cover-ready')");
    console.log(JSON.stringify({ pass: "native artwork import, 512px controlled asset, async playback, seek/pause, rescan refresh and default-none", directory, ...details }));
    console.log("Prepared: run system-media-inspect.ps1, then artwork-dev-smoke.mjs cleanup.");
  } else if (mode === "read") {
    console.log(await evaluate(`(()=>{const s=window.__wbArtworkSmoke;if(!s)return null;return {source:s.player.song?.source,cover:!!s.player.coverUrl,coverError:s.player.coverError,playing:s.player.playing,ready:s.player.audio.readyState,interrupted:s.interrupted,ownCurrent:s.ids?.includes(s.player.song?.id)};})()`));
  } else if (mode === "cleanup") {
    const info = await evaluate(`(()=>{const s=window.__wbArtworkSmoke;if(!s)return null;if(s.ids?.includes(s.player.song?.id)&&s.interrupted)throw Error('User is using a smoke fixture; preserve it');for(const id of s.ids??[])s.player.removeLocalTrack(id);window.removeEventListener('pointerdown',s.input,true);window.removeEventListener('keydown',s.input,true);return {directory:s.directory,ids:s.ids};})()`);
    if (info) {
      assert.equal(path.dirname(path.resolve(info.directory)), path.resolve(tmpdir())); assert(path.basename(info.directory).startsWith("wb-artwork-native-"));
      const snapshot = await invoke("library_list");
      const owned = value => { const relative=path.relative(info.directory,value.replace(/^\\\\\?\\/,""));return relative===""||(!relative.startsWith("..")&&!path.isAbsolute(relative)); };
      for (const track of snapshot.tracks.filter(track=>owned(track.canonical_path))) await invoke("library_remove_track", {trackId:track.id});
      for (const root of snapshot.roots.filter(root=>owned(root.canonical_path))) await invoke("library_remove_root", {rootId:root.id});
      await rm(info.directory,{recursive:true}); await evaluate("delete window.__wbArtworkSmoke");
    }
    console.log("PASS cleaned only native artwork fixtures");
  } else throw Error("Use prepare, read or cleanup");
} finally { socket.close(); }
