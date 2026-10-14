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
  const init="lx.send('inited',{status:true,sources:{tx:{type:'music',actions:['musicUrl'],qualitys:['128k']}}});";
  const script=`// Native fixture ${crypto.randomUUID()}
    lx.on('request',async r=>{if(r.info.musicInfo.songmid==='loop'){while(true){}} return 'https://example.com/song';});
    lx.wb.registerSearch(async r=>{let title=r.query;if(r.query==='ssrf')title=await lx.request('https://127.0.0.1/').catch(e=>e.message);return {items:[{id:'fixture',title,artist:'fixture',musicInfo:{songmid:'fixture',cookie:'not-persisted',path:'not-persisted'}}],nextCursor:null};});${init}`;
  const save=script=>invoke('lx_import_source',{args:{sourceId:source?.id,name:'临时 LX 兼容验收',script,allowedDomains:['example.com']}});
  const status=enabled=>invoke('lx_set_source_status',{sourceId:source.id,expectedVersion:source.version,enabled,requestId:crypto.randomUUID()});
  source=await save(script);assert.equal(source.enabled,false);
  await status(true);
  const list=await invoke('lx_list_sources',{});assert(list.find(s=>s.id===source.id).capabilities.extensions.includes('wb.search.v1'));
  const search=await invoke('lx_search',{sourceId:source.id,catalogId:'tx',query:'ssrf',requestId:crypto.randomUUID()});
  assert.equal(search.items[0].title,'domain_forbidden');assert.deepEqual(search.items[0].musicInfo,{songmid:'fixture'});
  const resource=await invoke('lx_get_play_url',{args:{sourceId:source.id,catalogId:'tx',musicInfo:{songmid:'fixture'},quality:'128k',requestId:crypto.randomUUID()}});
  assert(resource.url.startsWith('http://127.0.0.1:'));assert(!resource.url.includes('example.com'));await invoke('music_release_session',{sessionId:resource.session_id});
  await evaluate(`window.__lxSmokePending=window.__TAURI_INTERNALS__.invoke('lx_get_play_url',{args:{sourceId:${JSON.stringify(source.id)},catalogId:'tx',musicInfo:{songmid:'loop'},quality:'128k',requestId:'${crypto.randomUUID()}'}}).then(()=>({ok:true}),e=>({error:String(e)}));true`);
  let maxUiMs = 0;
  for (let i=0; i<8; i++) {
    const start=performance.now(); assert.equal(await evaluate('1+1'),2);
    maxUiMs=Math.max(maxUiMs,performance.now()-start);
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  await status(false);
  const cancelled = await evaluate('window.__lxSmokePending');
  assert(cancelled.error?.includes('cancel')||cancelled.error?.includes('取消'));
  const disabled=await evaluate(`window.__TAURI_INTERNALS__.invoke('lx_search',{sourceId:${JSON.stringify(source.id)},catalogId:'tx',query:'blocked',requestId:'disabled-check'}).then(()=>false,e=>String(e)==='source_disabled')`);assert(disabled);
  source=await save('throw Error(\'hidden\')');
  const failed=await evaluate(`window.__TAURI_INTERNALS__.invoke('lx_set_source_status',{sourceId:${JSON.stringify(source.id)},expectedVersion:${JSON.stringify(source.version)},enabled:true,requestId:'init-failure'}).then(()=>false,e=>String(e)==='init_error')`);assert(failed);
  assert.equal((await invoke('lx_list_sources',{})).find(s=>s.id===source.id).enabled,false);
  const preserved = await evaluate(`(()=>{const s=window.__lxSupervisorSmoke,a=s.player.audio;return {
    sameAudio:a===s.audio,sameSrc:a.src===s.src,sameQueue:s.queues()===s.queue,samePaused:a.paused===s.paused,
    pausedPositionPreserved:!s.paused||Math.abs(a.currentTime-s.time)<0.15};})()`);
  for (const value of Object.values(preserved)) assert.equal(value,true);
  const report={initial,...preserved,ipcImportEnableSearchResolve:true,initializationFailureStaysDisabled:true,disableCancelsWorker:true,ssrfBlocked:true,cancelled:true,maxUiMs:Math.round(maxUiMs)};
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
