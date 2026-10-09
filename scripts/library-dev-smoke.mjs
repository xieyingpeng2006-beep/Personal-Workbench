// Run against an otherwise idle `tauri dev` WebView2 with a localhost CDP port.
// Only this script's unique temporary directory and database rows are removed.
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

const port = process.env.WB_TEST_CDP_PORT || "19222";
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
const invoke = (command, args = {}) => evaluate(`window.__wbLibrarySmoke.api.libraryInvoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`);
const waitFor = async (expression, timeout = 10000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Native verification timed out: ${expression}`);
};
function wav(seconds = 6) {
  const rate = 8000, dataSize = rate * seconds * 2;
  const b = Buffer.alloc(44 + dataSize);
  b.write("RIFF"); b.writeUInt32LE(36 + dataSize, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < rate * seconds; i++) b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / rate) * 300), 44 + 2 * i);
  return b;
}
const directory = await mkdtemp(path.join(tmpdir(), "wb-library-native-"));
const owned = value => {
  const normal = value.replace(/^\\\\\?\\/, "");
  const relative = path.relative(directory, normal);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};
const file = path.join(directory, "中文 歌曲.wav");
let fixtureIds = [];
let ready = false;
try {
  await writeFile(file, wav());
  await writeFile(path.join(directory, "中文 歌曲.lrc"), "[00:00.00]测试第一行\n[00:02.00]测试第二行\n[00:04.00]测试第三行\n");
  await writeFile(path.join(directory, "无歌词.wav"), wav());
  await evaluate(`(async () => {
    const api = await import('/src/lib/music/library.ts');
    const { player } = await import('/src/lib/player.ts');
    const { toSong } = await import('/src/lib/music/bridge.ts');
    if (player.audio.src || ['netease','kugou','local'].some(source => player.queueFor(source).length)) throw Error('Use an idle development player with empty queues for this test');
    window.__wbLibrarySmoke = { api, player, toSong, audio: player.audio };
    return true;
  })()`);
  ready = true;
  const initial = await invoke("library_list");
  const importArgs = () => ({ path: directory, recursive: true, requestId: randomUUID() });
  const imported = await invoke("library_import_folder", importArgs());
  assert.equal(imported.persisted, true); assert.equal(imported.track_count, 2);
  const first = await invoke("library_list");
  const tracks = first.tracks.filter(t => owned(t.canonical_path)); fixtureIds = tracks.map(t => t.id);
  assert.equal(tracks.length, 2); assert(tracks.every(t => t.duration_ms === 6000));
  const withLyrics = tracks.find(t => t.lyric_path);
  assert(withLyrics && owned(withLyrics.lyric_path));
  await invoke("library_import_folder", importArgs());
  const repeated = await invoke("library_list");
  assert.deepEqual(repeated.tracks.filter(t => owned(t.canonical_path)).map(t => t.id).sort(), fixtureIds.slice().sort());
  assert.equal(repeated.roots.filter(r => owned(r.canonical_path)).length, 1);
  await writeFile(path.join(directory, "坏文件.mp3"), "not an audio file");
  await assert.rejects(invoke("library_import_folder", importArgs()));
  assert.deepEqual(await invoke("library_list"), repeated, "Failed import must preserve all official rows");
  await rm(path.join(directory, "坏文件.mp3"));
  const cancelled = importArgs(); await invoke("library_cancel_scan", { requestId: cancelled.requestId });
  await assert.rejects(invoke("library_import_folder", cancelled));
  assert.deepEqual(await invoke("library_list"), repeated);
  console.log("PASS native import, stable reimport IDs, metadata, failure and cancellation preserve database");
  const resource = await invoke("library_resolve_playback", { trackId:withLyrics.id, requestId:randomUUID() });
  assert.deepEqual(await evaluate(`(async () => { const r=await fetch(${JSON.stringify(resource.url)}, {headers:{Range:'bytes=0-43'}}); return {status:r.status,length:(await r.arrayBuffer()).byteLength}; })()`), { status:206,length:44 });
  await evaluate(`(async () => {
    const s = window.__wbLibrarySmoke;
    document.querySelector('.music-head')?.click();
    [...document.querySelectorAll('button')].find(b => b.textContent.includes('打开播放器'))?.click();
    [...document.querySelectorAll('.mp-tab')].find(b => b.textContent === '本地曲库')?.click();
    await s.player.setQueue([s.toSong(s.api.libraryTrack(${JSON.stringify(withLyrics)}))], 0);
    return true;
  })()`);
  await waitFor("window.__wbLibrarySmoke.player.audio.readyState >= 2 && window.__wbLibrarySmoke.player.lyrics.includes('测试第二行')");
  await evaluate("(() => { const p = window.__wbLibrarySmoke.player; if (!p.audio.paused) p.toggle(); p.seek(2.3); return true; })()");
  await waitFor("document.querySelector('.mp-line.on')?.textContent === '测试第二行'");
  const media = await evaluate("(() => { const s = window.__wbLibrarySmoke; return { duration:s.player.audio.duration, time:s.player.audio.currentTime, same:s.audio===s.player.audio, paused:s.player.audio.paused, url:s.player.audio.src }; })()");
  assert.equal(media.duration, 6); assert(Math.abs(media.time - 2.3) < .2); assert(media.same && media.paused);
  const range = () => evaluate(`(async () => { const r = await fetch(${JSON.stringify(media.url)}, {headers:{Range:'bytes=0-43'}}); return {status:r.status,length:(await r.arrayBuffer()).byteLength,range:r.headers.get('Content-Range')}; })()`);
  assert.deepEqual(await range(), { status:206, length:44, range:"bytes 0-43/96044" });
  await evaluate("window.__wbLibrarySmoke.player.toggle()");
  await waitFor("!window.__wbLibrarySmoke.player.audio.paused");
  await evaluate("window.__wbLibrarySmoke.player.toggle()");
  assert.equal(await evaluate("window.__wbLibrarySmoke.player.audio.src"), media.url);
  assert.equal(await evaluate("window.__wbLibrarySmoke.audio === window.__wbLibrarySmoke.player.audio"), true);
  const noLyrics = tracks.find(t => !t.lyric_path);
  await evaluate(`window.__wbLibrarySmoke.player.setQueue([window.__wbLibrarySmoke.toSong(window.__wbLibrarySmoke.api.libraryTrack(${JSON.stringify(noLyrics)}))],0)`);
  await waitFor("window.__wbLibrarySmoke.player.audio.readyState >= 2 && !window.__wbLibrarySmoke.player.lyricsLoading && window.__wbLibrarySmoke.player.lyrics === ''", 60000);
  assert(await evaluate("document.querySelector('.mp-lyric-empty')?.textContent.includes('暂无歌词')"));
  // Reproduce a sidecar generated after the MP3/WAV has already been imported.
  const lateLrc = path.join(directory, "无歌词.LrC");
  await evaluate("(() => { const p=window.__wbLibrarySmoke.player; if(!p.audio.paused)p.toggle(); p.seek(2.3); return true; })()");
  const beforeRescan = await evaluate("(() => { const p=window.__wbLibrarySmoke.player; return {src:p.audio.src,time:p.audio.currentTime}; })()");
  await writeFile(lateLrc, "[00:00]后加初稿\n[00:02]初稿高亮\n");
  const lateResult = await invoke("library_lyric", {trackId:noLyrics.id,requestId:randomUUID()});
  assert.equal(lateResult.status, "available"); assert(lateResult.lrc.includes("初稿高亮"));
  assert.equal((await invoke("library_list")).tracks.find(t=>t.id===noLyrics.id).lyric_path, null, "Playback probing must not write the library");
  await evaluate("window.__wbLibrarySmoke.player.refreshLocalLyrics()");
  await waitFor("document.querySelector('.mp-line.on')?.textContent === '初稿高亮'");
  await writeFile(lateLrc, "[00:00]重扫新歌词\n[00:02]重扫高亮\n");
  await waitFor(`[...document.querySelectorAll('.mp-library-root')].some(row=>row.textContent.includes(${JSON.stringify(directory)}))`);
  const pendingLyrics = await evaluate(`(() => {
    const row=[...document.querySelectorAll('.mp-library-root')].find(row=>row.textContent.includes(${JSON.stringify(directory)}));
    [...row.querySelectorAll('button')].find(button=>button.textContent==='重新扫描').click();
    return window.__wbLibrarySmoke.player.lyrics;
  })()`);
  assert(pendingLyrics.includes("初稿高亮"), "Starting a rescan must retain existing lyrics");
  await waitFor("document.querySelector('.mp-line.on')?.textContent === '重扫高亮'");
  const afterRescan = await evaluate("(() => { const s=window.__wbLibrarySmoke; return {src:s.player.audio.src,time:s.player.audio.currentTime,paused:s.player.audio.paused,same:s.audio===s.player.audio}; })()");
  assert.equal(afterRescan.src,beforeRescan.src); assert.equal(afterRescan.time,beforeRescan.time); assert(afterRescan.paused && afterRescan.same);
  assert((await invoke("library_list")).tracks.find(t=>t.id===noLyrics.id).lyric_path.endsWith("无歌词.LrC"));
  console.log("PASS native post-import LRC discovery and UI rescan commit refresh preserve old lyrics, Audio, seek and pause");
  await evaluate(`(() => { const p = window.__wbLibrarySmoke.player; if (!p.audio.paused) p.toggle(); p.addToQueue({id:'wb-native-test',name:'在线队列验证',artist:'测试',source:'netease'}); return true; })()`);
  await evaluate("document.querySelector('button[title=列表]')?.click()");
  await waitFor("document.querySelector('.mp-list-head')?.textContent.includes('本地 · 播放队列（1）')");
  assert.equal(await evaluate("document.querySelector('.mp-list-name')?.textContent"), noLyrics.title);
  await evaluate("[...document.querySelectorAll('.mp-tab')].find(b => b.textContent === '网易云')?.click()");
  await waitFor("document.querySelector('.mp-list-head')?.textContent.includes('在线 · 网易云 · 播放队列（1）')");
  assert.equal(await evaluate("document.querySelector('.mp-list-name')?.textContent"), "在线队列验证");
  assert(await evaluate("window.__wbLibrarySmoke.player.queueFor('netease').every(song => song.id === 'wb-native-test')"), "User queue changed during verification; stop UI actions");
  await evaluate("[...document.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === '清空在线 · 网易云队列')?.click()");
  await waitFor("window.__wbLibrarySmoke.player.queueFor('netease').length === 0");
  await evaluate("[...document.querySelectorAll('.mp-tab')].find(b => b.textContent === '本地曲库')?.click()");
  await waitFor("document.querySelector('.mp-list-head')?.textContent.includes('本地 · 播放队列（1）')");
  assert.deepEqual(await evaluate("(() => { const p = window.__wbLibrarySmoke.player; return [p.queueFor('local').length,p.queueFor('netease').length]; })()"), [1,0]);
  assert.equal(await evaluate("window.__wbLibrarySmoke.player.queueFor('local').length"), 1);
  console.log("PASS native asset Range/seek, LRC highlight, no-LRC state, singleton resume and isolated queues");
  await invoke("library_remove_track", { trackId: withLyrics.id });
  assert.equal((await range()).status, 403, "Deleted track must lose native asset authorization");
  await invoke("library_import_folder", importArgs());
  const readded = (await invoke("library_list")).tracks.find(t => owned(t.canonical_path) && t.lyric_path);
  assert.notEqual(readded.id, withLyrics.id);
  await invoke("library_resolve_playback", { trackId:readded.id, requestId:randomUUID() });
  assert.equal((await range()).status, 206, "Same path may be authorized after a new registered import");
  console.log("PASS native deletion revocation and same-path reauthorization");
  assert.equal((await invoke("library_list")).tracks.filter(t => !owned(t.canonical_path)).length, initial.tracks.length);
} catch (error) {
  console.error(error);
  if (ready) console.error(await evaluate("(() => { const p=window.__wbLibrarySmoke?.player; return p && {error:p.error,ready:p.audio.readyState,mediaError:p.audio.error?.message,queueSource:p.queueSource}; })()"));
  throw error;
} finally {
  try {
    if (ready) {
    const snapshot = await invoke("library_list");
    for (const track of snapshot.tracks.filter(t => owned(t.canonical_path))) {
      await invoke("library_remove_track", { trackId: track.id }); fixtureIds.push(track.id);
    }
    for (const root of snapshot.roots.filter(r => owned(r.canonical_path))) await invoke("library_remove_root", { rootId:root.id });
    await evaluate(`(() => { const s = window.__wbLibrarySmoke; if (!s) return; for (const id of ${JSON.stringify(fixtureIds)}) s.player.removeLocalTrack(id); const queue = s.player.queueFor('netease'); for (let i=queue.length-1;i>=0;i--) if (queue[i].id === 'wb-native-test') s.player.removeFromQueue(i,'netease'); delete window.__wbLibrarySmoke; })()`);
    }
  } finally {
    socket.close();
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(tmpdir()));
    assert(path.basename(directory).startsWith("wb-library-native-"));
    await rm(directory, { recursive:true, force:true });
  }
}

