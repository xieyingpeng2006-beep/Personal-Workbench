// Historical phase-two diagnostic protocol. Superseded by lx-compat-native-smoke.mjs; lx_test_source is no longer registered.
// Requires a development WebView2 at localhost CDP 19227. Creates one temporary
// disabled source through real IPC, then removes only that source. Never changes
// playback, accounts, queues or preferences. Hash files remain as harmless orphans.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
const targets = await fetch('http://127.0.0.1:19227/json/list').then(r => r.json());
const target = targets.find(t => t.type === 'page' && t.url.startsWith('http://localhost:1420/'));
assert(target, 'Start native development app first');
const socket = new WebSocket(target.webSocketDebuggerUrl);
await once(socket, 'open');
let next = 0;
const pending = new Map();
socket.addEventListener('message', ({ data }) => {
  const message = JSON.parse(data), task = pending.get(message.id);
  if (!task) return;
  pending.delete(message.id); clearTimeout(task.timer);
  if (message.error || message.result.exceptionDetails) task.reject(Error('Native probe failed'));
  else task.resolve(message.result.result.value);
});
function evaluate(expression) {
  return new Promise((resolve, reject) => {
    const id = ++next;
    const timer = setTimeout(() => { pending.delete(id); reject(Error('Probe timeout')); }, 15000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
}
let source;
try {
  const initial = await evaluate(`(async()=>{
    const { player } = await import('/src/lib/player.ts');
    const queues=()=>JSON.stringify(['local','netease','kugou','qqmusic'].map(s=>player.queueFor(s)));
    window.__lxSupervisorSmoke={player,audio:player.audio,src:player.audio.src,paused:player.audio.paused,time:player.audio.currentTime,queues,queue:queues()};
    return {playing:!player.audio.paused,readyState:player.audio.readyState};
  })()`);
  const invoke = (command, args) => evaluate(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)},${JSON.stringify(args)})`);
  source = await invoke('lx_import_source', { sourceId: null, name: '临时 Supervisor 验收', script: "Promise.resolve('worker-ok')", allowedDomains: [] });
  assert.equal(source.enabled, false);
  assert((await invoke('lx_list_sources', {})).some(s => s.id === source.id));
  assert.equal(await invoke('lx_test_source', { sourceId: source.id, requestId: 'lx-smoke-healthy' }), 'worker-ok');
  await invoke('lx_import_source', { sourceId: source.id, name: '临时 Supervisor 验收', script: "lx.request('https://127.0.0.1/').catch(e=>e.message)", allowedDomains: [] });
  assert.equal(await invoke('lx_test_source', { sourceId: source.id, requestId: 'lx-smoke-ssrf' }), 'domain_forbidden');
  await invoke('lx_import_source', { sourceId: source.id, name: '临时 Supervisor 验收', script: 'while(true){}', allowedDomains: [] });
  await evaluate(`window.__lxSmokePending=window.__TAURI_INTERNALS__.invoke('lx_test_source',{sourceId:${JSON.stringify(source.id)},requestId:'lx-smoke-cancel'}).then(()=>({ok:true}),e=>({error:String(e)})); true`);
  let maxUiMs = 0;
  for (let i=0; i<8; i++) {
    const start=performance.now(); assert.equal(await evaluate('1+1'),2);
    maxUiMs=Math.max(maxUiMs,performance.now()-start);
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  await invoke('cancel_request', { requestId: 'lx-smoke-cancel' });
  const cancelled = await evaluate('window.__lxSmokePending');
  assert(cancelled.error?.includes('取消'));
  const preserved = await evaluate(`(()=>{const s=window.__lxSupervisorSmoke,a=s.player.audio;return {
    sameAudio:a===s.audio,sameSrc:a.src===s.src,sameQueue:s.queues()===s.queue,samePaused:a.paused===s.paused,
    pausedPositionPreserved:!s.paused||Math.abs(a.currentTime-s.time)<0.15};})()`);
  for (const value of Object.values(preserved)) assert.equal(value,true);
  const report={initial,...preserved,ipcImportListExecute:true,ssrfBlocked:true,cancelled:true,maxUiMs:Math.round(maxUiMs)};
  if(process.env.WB_LX_NATIVE_OUTPUT) await writeFile(process.env.WB_LX_NATIVE_OUTPUT,JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
} finally {
  if(source) {
    await evaluate(`window.__TAURI_INTERNALS__.invoke('cancel_request',{requestId:'lx-smoke-cancel'})`).catch(()=>{});
    await evaluate(`window.__TAURI_INTERNALS__.invoke('execute_transaction',{statements:[
      {query:'UPDATE lx_sources SET current_version=NULL WHERE id=?',values:[${JSON.stringify(source.id)}]},
      {query:'DELETE FROM lx_source_versions WHERE source_id=?',values:[${JSON.stringify(source.id)}]},
      {query:'DELETE FROM lx_sources WHERE id=?',values:[${JSON.stringify(source.id)}]}
    ]})`);
  }
  await evaluate('delete window.__lxSupervisorSmoke;delete window.__lxSmokePending;true').catch(()=>{});
  for(const task of pending.values())clearTimeout(task.timer);
  socket.close();
}
