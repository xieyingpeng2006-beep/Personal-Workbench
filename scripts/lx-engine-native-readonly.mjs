// Read-only native check. Never changes playback, accounts, queue or settings.
// Run after building tests; WB_LX_TEST_EXE names the admission test executable.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';

assert(process.env.WB_LX_TEST_EXE, 'Set WB_LX_TEST_EXE to the built admission test executable');
const targets = await fetch(`http://127.0.0.1:${process.env.WB_TEST_CDP_PORT || '19227'}/json/list`).then(r => r.json());
const target = targets.find(t => t.type === 'page' && t.url.startsWith('http://localhost:1420/'));
assert(target, 'Native development WebView2 must be available');
const socket = new WebSocket(target.webSocketDebuggerUrl);
await once(socket, 'open');
let sequence = 0;
const pending = new Map();
socket.addEventListener('message', event => {
  const message = JSON.parse(event.data), task = pending.get(message.id);
  if (!task) return;
  pending.delete(message.id); clearTimeout(task.timer);
  if (message.error) task.reject(Error(message.error.message)); else task.resolve(message.result);
});
function evaluate(expression) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(Error('Native UI response timed out')); }, 5000);
    pending.set(id, { timer, resolve: result => {
      if (result.exceptionDetails) reject(Error('Native read-only probe failed'));
      else resolve(result.result.value);
    }, reject });
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
}

let child;
try {
  const initial = await evaluate(`(async () => {
    const { player } = await import('/src/lib/player.ts');
    if (window.__wbLxAdmission) throw Error('Probe already running');
    const queues = () => JSON.stringify(['local','netease','kugou','qqmusic'].map(source => player.queueFor(source)));
    window.__wbLxAdmission = { player, audio:player.audio, src:player.audio.src,
      paused:player.audio.paused, time:player.audio.currentTime, queues, queue:queues() };
    return { visibility:document.visibilityState, playing:!player.audio.paused, readyState:player.audio.readyState };
  })()`);
  child = spawn(process.env.WB_LX_TEST_EXE, ['--test-threads=1'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', completed = false, ticks = 0, maximumUiResponseMs = 0;
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output = (output + chunk).slice(-16000); });
  const finished = once(child, 'close').then(([code]) => { completed = true; return code; });
  const watchdog = setTimeout(() => child.kill(), 60000);
  try {
    while (!completed) {
      const start = performance.now();
      assert.equal(await evaluate('1 + 1'), 2);
      maximumUiResponseMs = Math.max(maximumUiResponseMs, performance.now() - start);
      ticks++;
      await Promise.race([finished, new Promise(resolve => setTimeout(resolve, 300))]);
    }
    assert.equal(await finished, 0, output);
    assert.match(output, /14 passed/);
  } finally { clearTimeout(watchdog); }
  const state = await evaluate(`(() => {
    const s=window.__wbLxAdmission, audio=s.player.audio;
    return { sameAudio:audio===s.audio, sameSrc:audio.src===s.src, sameQueues:s.queues()===s.queue,
      samePaused:audio.paused===s.paused, pausedPositionPreserved:!s.paused || Math.abs(audio.currentTime-s.time)<0.15,
      progressAdvanced:s.paused ? null : audio.currentTime>s.time, visible:document.visibilityState==='visible' };
  })()`);
  for (const key of ['sameAudio','sameSrc','sameQueues','samePaused','pausedPositionPreserved','visible']) assert.equal(state[key], true, key);
  const report = { initial, ...state, ticks, maximumUiResponseMs: Math.round(maximumUiResponseMs), admissionTests: 14,
    scope: initial.playing ? 'Existing playback observed, no input sent' : 'Native player idle; no actual online/native audio claim' };
  if (process.env.WB_LX_NATIVE_OUTPUT) await writeFile(process.env.WB_LX_NATIVE_OUTPUT, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  child?.kill();
  await evaluate('delete window.__wbLxAdmission').catch(() => {});
  for (const task of pending.values()) clearTimeout(task.timer);
  pending.clear(); socket.close();
}
