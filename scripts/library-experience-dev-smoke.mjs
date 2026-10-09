// Native P4.2 regression. Only runs with an idle player and owns every fixture.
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
const press = async (key, code, virtual, text) => {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: virtual, ...(text ? { text } : {}) });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: virtual });
};
const wav = () => {
  const dataSize = 320000, bytes = Buffer.alloc(44 + dataSize);
  bytes.write("RIFF"); bytes.writeUInt32LE(36 + dataSize, 4); bytes.write("WAVEfmt ", 8); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(16000, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write("data", 36); bytes.writeUInt32LE(dataSize, 40);
  return bytes;
};
let directory, trackId, ready = false;
const owned = value => {
  if (!directory) return false;
  const relative = path.relative(directory, value.replace(/^\\\\\?\\/, ""));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};
try {
  await evaluate(`(async()=>{
    const api=await import('/src/lib/music/library.ts'), {player}=await import('/src/lib/player.ts'), {toSong}=await import('/src/lib/music/bridge.ts');
    if(player.audio.src||['local','netease','kugou'].some(source=>player.queueFor(source).length)) throw Error('Player is in use; native smoke skipped');
    window.__wbExperience={api,player,toSong,audio:player.audio,theme:document.documentElement.getAttribute('data-theme'),muted:player.audio.muted};
    return true;
  })()`);
  ready = true;
  directory = await mkdtemp(path.join(tmpdir(), "wb-library-experience-"));
  const file = path.join(directory, "P4 中文 空格.wav"); const bytes = wav();
  await writeFile(file, bytes); await writeFile(path.join(directory, "P4 中文 空格.lrc"), "[00:00]第一行\n[00:03]第二行");
  const importArgs = () => ({ path: directory, recursive: true, requestId: randomUUID() });
  const imported = await invoke("library_import_folder", importArgs());
  assert.equal(imported.added_count, 1); assert.equal(imported.duplicate_count, 0);
  const snapshot = await invoke("library_list"); const track = snapshot.tracks.find(item => owned(item.canonical_path));
  assert(track); trackId = track.id;
  await evaluate(`(()=>{
    const s=window.__wbExperience;
    s.trackId=${JSON.stringify(trackId)};
    s.guard=()=>{if(['local','netease','kugou'].some(source=>s.player.queueFor(source).some(song=>song.id!==s.trackId)))throw Error('User queue detected; stop automation');};
    s.guard();
    [...document.querySelectorAll('button')].find(button=>button.textContent==='打开播放器')?.click();
    [...document.querySelectorAll('.mp-tab')].find(button=>button.textContent==='本地曲库')?.click();
    [...document.querySelectorAll('.mp-library-actions button')].find(button=>button.textContent==='刷新')?.click();
    return true;
  })()`);
  await waitFor(`[...document.querySelectorAll('.mp-library-root')].some(row=>row.textContent.includes(${JSON.stringify(directory)})) && !!document.querySelector('[aria-label="编辑歌曲信息P4 中文 空格"]')`);
  await evaluate(`(async()=>{const s=window.__wbExperience;s.guard();s.player.audio.muted=true;await s.player.setQueue([s.toSong(s.api.libraryTrack(${JSON.stringify(track)}))],0);if(!s.player.audio.paused)s.player.toggle();s.player.seek(4);return true;})()`);
  await waitFor("window.__wbExperience.player.audio.readyState>=2");
  const before = await evaluate("(()=>{const p=window.__wbExperience.player;return {src:p.audio.src,time:p.audio.currentTime,paused:p.audio.paused}})()");
  await evaluate(`(()=>{window.__wbExperience.guard();document.querySelector('[aria-label="编辑歌曲信息P4 中文 空格"]').click();return true;})()`);
  await waitFor("document.activeElement?.id==='library-title'");
  await evaluate("(()=>{const e=document.querySelector('#library-title');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'');e.dispatchEvent(new Event('input',{bubbles:true}));return true;})()");
  await send("Input.insertText", { text: "P4" });
  await press(" ", "Space", 32, " "); await send("Input.insertText", { text: "人工标题" });
  await press("ArrowLeft", "ArrowLeft", 37); await press("ArrowRight", "ArrowRight", 39);
  assert.deepEqual(await evaluate("(()=>{const p=window.__wbExperience.player;return {value:document.querySelector('#library-title').value,focus:document.activeElement.id,src:p.audio.src,time:p.audio.currentTime,paused:p.audio.paused}})()"), { value: "P4 人工标题", focus: "library-title", ...before });
  await evaluate(`(()=>{const artists=document.querySelector('#library-artists');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(artists,${JSON.stringify("歌手 A\n歌手 B")});artists.dispatchEvent(new Event('input',{bubbles:true}));const album=document.querySelector('#library-album');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(album,'新专辑');album.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`);
  await evaluate("(()=>{window.__wbExperience.guard();document.querySelector('[role=dialog] button[type=submit]').click();return true;})()");
  await waitFor("!document.querySelector('[role=dialog]') && window.__wbExperience.player.displaySong?.name==='P4 人工标题'");
  let saved = (await invoke("library_list")).tracks.find(item => item.id === trackId);
  assert.equal(saved.title, "P4 人工标题"); assert.deepEqual(saved.artists, ["歌手 A", "歌手 B"]); assert.equal(saved.album, "新专辑");
  assert.deepEqual(await readFile(file), bytes);
  assert.deepEqual(await evaluate("(()=>{const p=window.__wbExperience.player;return {src:p.audio.src,time:p.audio.currentTime,paused:p.audio.paused}})()"), before);
  await evaluate(`(()=>{window.__wbExperience.guard();const row=[...document.querySelectorAll('.mp-library-root')].find(row=>row.textContent.includes(${JSON.stringify(directory)}));[...row.querySelectorAll('button')].find(button=>button.textContent==='重新扫描').click();return true;})()`);
  await waitFor("document.querySelector('[role=dialog]')?.textContent.includes('检测到 1 首重复歌曲，已自动跳过')");
  await evaluate("document.querySelector('[role=dialog] button').click()");
  saved = (await invoke("library_list")).tracks.find(item => item.id === trackId);
  assert.equal(saved.title, "P4 人工标题"); assert.equal(saved.album, "新专辑");
  assert(await evaluate("window.__wbExperience.player.audio===window.__wbExperience.audio"));
  for (const theme of ["light", "dark"]) {
    const colors = await evaluate(`(()=>{document.documentElement.setAttribute('data-theme',${JSON.stringify(theme)});const row=document.querySelector('[aria-label="编辑歌曲信息P4 人工标题"]').closest('.mp-library-track');return {color:getComputedStyle(row).color,background:getComputedStyle(row.closest('.mp-library')).backgroundColor,actions:row.querySelectorAll('.mp-library-track-actions button').length};})()`);
    assert.equal(colors.actions, 3); assert.notEqual(colors.color, colors.background);
  }
  await evaluate(`(()=>{window.__wbExperience.guard();document.querySelector('[aria-label="从曲库移除P4 人工标题"]').click();return true;})()`);
  await waitFor("!document.querySelector('[aria-label=" + JSON.stringify("从曲库移除P4 人工标题") + "]')");
  assert.deepEqual(await readFile(file), bytes);
  assert(!(await invoke("library_list")).tracks.some(item => item.id === trackId));
  console.log("PASS native SQLite edit, multi-artist, rescan protection, duplicate popup, actual Space/Arrow input, stable Audio/seek/pause, light/dark styles, remove retains file");
} finally {
  try {
    if (ready) {
      if (directory) {
        // Re-list even after a partial import so no successfully committed fixture leaks.
        const snapshot = await invoke("library_list");
        for (const track of snapshot.tracks.filter(item => owned(item.canonical_path))) {
          await invoke("library_remove_track", { trackId: track.id });
        }
        for (const root of snapshot.roots.filter(item => owned(item.canonical_path))) {
          await invoke("library_remove_root", { rootId: root.id });
        }
      }
      await evaluate("(()=>{const s=window.__wbExperience;if(s.theme===null)document.documentElement.removeAttribute('data-theme');else document.documentElement.setAttribute('data-theme',s.theme);if(!['local','netease','kugou'].some(source=>s.player.queueFor(source).some(song=>song.id!==s.trackId))){s.player.clearQueue('local');s.player.audio.muted=s.muted;document.querySelector('[role=dialog] button[type=button]')?.click();[...document.querySelectorAll('.mp-library-actions button')].find(button=>button.textContent==='刷新')?.click();}delete window.__wbExperience;return true;})()");
    }
    if (directory) {
      assert.equal(path.dirname(path.resolve(directory)), path.resolve(tmpdir()));
      assert(path.basename(directory).startsWith("wb-library-experience-"));
      await rm(directory, { recursive: true });
    }
  } finally { socket.close(); }
}
