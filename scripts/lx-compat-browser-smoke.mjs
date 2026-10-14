// Real Worker processes beside an isolated Edge + real player/HTMLAudio.
// Network/DB IPC is stubbed; this proves playback-state isolation, not a live
// NetEase account or native WebView2 audio; faults use the real Supervisor/Job.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(import.meta.url)(process.env.WB_PLAYWRIGHT_PATH || 'playwright');
const url = process.env.WB_LAYOUT_URL || 'http://127.0.0.1:1421';
const children = new Set();

async function supervisedFaults() {
  for (const args of [
    ['test','--offline','--locked','--test','lx_compat','--','--test-threads=1'],
    ['test','--offline','--locked','--lib','native_abort_memory_and_descendant_limits_are_isolated','--','--exact','lx_source::job::tests::native_abort_memory_and_descendant_limits_are_isolated'],
  ]) {
    const child=spawn('cargo',args,{cwd:path.join(root,'src-tauri'),windowsHide:true,stdio:['ignore','pipe','pipe']});
    children.add(child);let output='';for(const stream of [child.stdout,child.stderr])stream.on('data',part=>{output=(output+part).slice(-16000)});
    const timer=setTimeout(()=>child.kill(),60000);
    try {const [code]=await once(child,'close');assert.equal(code,0,output);assert.match(output,/test result: ok/);}
    finally{clearTimeout(timer);children.delete(child);}
  }
}
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
try {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    localStorage.setItem('wb_agent_open', '0');
    const AudioBase = window.Audio;
    window.__lxAudioCreated = 0;
    window.Audio = class extends AudioBase { constructor(...args) { super(...args); window.__lxAudioCreated++; } };
    let callback = 0;
    window.__TAURI_INTERNALS__ = { transformCallback: () => ++callback, unregisterCallback() {}, invoke: async (command, args = {}) => {
      if (command === 'plugin:sql|load') return args.db;
      if (command === 'plugin:sql|select') return [];
      if (command === 'plugin:sql|execute') return { rowsAffected: 1, lastInsertId: 1 };
      if (command === 'plugin:event|listen') return ++callback;
      if (['system_player_connect', 'playlist_list', 'playlist_items', 'music_search', 'lx_list_sources'].includes(command)) return [];
      if (command === 'library_list') return { roots: [], tracks: [] };
      if (command === 'lyric_state') return { binding: null, cache: null, generation: 0 };
      if (command === 'music_play_url') return window.__lxAudioUrl;
      if (command === 'music_lyric') return '[00:00]隔离测试\n[00:03]继续播放';
      if (command === 'music_account_status') return { status: 'unconfigured', configured: false };
      if (command === 'default_task_file') return '';
      return false;
    }};
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await page.getByRole('navigation', { name: '主入口' }).waitFor();
  await page.evaluate(async () => {
    const { player } = await import('/src/lib/player.ts');
    window.__lxPlayer = player;
    const rate = 8000, bytes = new ArrayBuffer(44 + rate * 120 * 2), view = new DataView(bytes);
    const text = (offset, value) => [...value].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
    text(0, 'RIFF'); view.setUint32(4, bytes.byteLength - 8, true); text(8, 'WAVE'); text(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    text(36, 'data'); view.setUint32(40, bytes.byteLength - 44, true);
    window.__lxAudioUrl = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
    window.__lxTicks = 0;
    setInterval(() => window.__lxTicks++, 20);
  });
  for (const source of ['local', 'netease']) {
    await page.evaluate(async source => {
      const player = window.__lxPlayer;
      await player.setQueue([{ source, id: `admission-${source}`, name: '隔离测试', artist: 'fixture', album: '', pic: '', durationMs: 120000,
        ...(source === 'local' ? { localUrl: window.__lxAudioUrl } : {}) }], 0);
    }, source);
    await page.waitForFunction(() => !window.__lxPlayer.audio.paused && window.__lxPlayer.audio.currentTime > .2);
    const before = await page.evaluate(() => {
      const audio = window.__lxPlayer.audio;
      window.__lxStableAudio = audio; window.__lxLoadStarts = 0;
      audio.addEventListener('loadstart', () => window.__lxLoadStarts++);
      return { src: audio.src, time: audio.currentTime, ticks: window.__lxTicks, queue: JSON.stringify(window.__lxPlayer.queue) };
    });
    await supervisedFaults();
    const rail = page.getByRole('navigation', { name: '主入口' });
    const collapse = page.getByRole('button', { name: '收起播放器', exact: true });
    if (await collapse.isVisible()) await collapse.click();
    await rail.getByRole('button', { name: '应用', exact: true }).click();
    await rail.getByRole('button', { name: '音乐播放器', exact: true }).click();
    await page.evaluate(before => {
      const player = window.__lxPlayer, audio = player.audio;
      if (audio !== window.__lxStableAudio || audio.src !== before.src || audio.paused || !player.playing
        || audio.currentTime <= before.time || window.__lxTicks <= before.ticks + 2 || window.__lxLoadStarts !== 0
        || window.__lxAudioCreated !== 1 || JSON.stringify(player.queue) !== before.queue) throw Error('Fault affected active playback/UI');
      audio.currentTime = 3; player.toggle();
    }, before);
    await page.waitForFunction(() => window.__lxPlayer.audio.paused);
    await supervisedFaults();
    await page.evaluate(() => {
      const player = window.__lxPlayer, audio = player.audio;
      if (!audio.paused || player.playing || Math.abs(audio.currentTime - 3) > .15
        || audio !== window.__lxStableAudio || window.__lxLoadStarts !== 0) throw Error('Fault affected paused seek/intent');
    });
    console.log(`PASS ${source}: actual worker timeout/OOM/kill/native abort; same Audio/src/queue, progress/UI heartbeat, pause/seek intent`);
  }
  assert.deepEqual(errors, []);
} finally {
  for (const child of children) child.kill();
  await browser.close();
}
