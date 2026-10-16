// Native dev fixture: only imports/deletes its own sources. Never plays audio.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { access, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const targets = await fetch('http://127.0.0.1:19227/json/list').then(r => r.json());
const target = targets.find(t => t.type === 'page' && t.url.startsWith('http://localhost:1420/'));
assert(target, 'Start native dev with local CDP first');
const socket = new WebSocket(target.webSocketDebuggerUrl);
await once(socket, 'open');
let sequence = 0;
const pending = new Map();
socket.addEventListener('message', ({data}) => {
  const response = JSON.parse(data), task = pending.get(response.id);
  if (!task) return;
  pending.delete(response.id);clearTimeout(task.timer);
  if (response.error || response.result.exceptionDetails) task.reject(Error('Native fixture failed'));
  else task.resolve(response.result.result.value);
});
function evaluate(expression) {
  return new Promise((resolve,reject) => {
    const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(Error('Native timeout'));},20000);
    pending.set(id,{resolve,reject,timer});
    socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}));
  });
}
const invoke=(command,args={})=>evaluate(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)},${JSON.stringify(args)})`);
const exists=path=>access(path).then(()=>true,()=>false);
const owned=new Set();
try {
  await evaluate(`(async()=>{
    const {player}=await import('/src/lib/player.ts');
    const queues=()=>JSON.stringify(['local','netease','kugou','qqmusic','lx'].map(s=>player.queueFor(s)));
    window.__lxRemoveFixture={player,audio:player.audio,src:player.audio.src,paused:player.audio.paused,queues,before:queues()};
    window.__lxRemoveBefore=JSON.stringify(await window.__TAURI_INTERNALS__.invoke('lx_list_sources'));
  })()`);
  const root=await evaluate(`import('/node_modules/@tauri-apps/api/path.js').then(p=>p.appDataDir())`);
  const script=`// fixture ${crypto.randomUUID()}
    lx.on('request',async r=>{if(r.info.musicInfo.songmid==='loop'){while(true){}}return 'https://example.com/audio';});
    lx.send('inited',{status:true,sources:{tx:{type:'music',actions:['musicUrl'],qualitys:['128k']}}});`;
  const save=async(script,id)=>{
    const result=await invoke('lx_import_source',{args:{sourceId:id,name:'临时删除验收',script,allowedDomains:['example.com']}});
    owned.add(result.id);return result;
  };
  const first=await save(script), other=await save(script);
  const updated=await save(script+'\n// second version',first.id);
  const file=hash=>join(root,'lx-sources',`${hash}.js`);
  assert(await exists(file(first.file_hash)));assert(await exists(file(updated.file_hash)));
  await invoke('lx_set_source_status',{sourceId:updated.id,expectedVersion:updated.version,enabled:true,requestId:crypto.randomUUID()});
  const lease=await invoke('lx_get_play_url',{args:{sourceId:updated.id,catalogId:'tx',quality:'128k',musicInfo:{songmid:'lease'},requestId:crypto.randomUUID()}});
  const args={sourceId:updated.id,catalogId:'tx',quality:'128k',musicInfo:{songmid:'loop'},requestId:crypto.randomUUID()};
  await evaluate(`window.__lxRemovePending=window.__TAURI_INTERNALS__.invoke('lx_get_play_url',{args:${JSON.stringify(args)}}).then(()=>({ok:true}),e=>({error:String(e)}));true`);
  await new Promise(resolve=>setTimeout(resolve,250));
  const result=await invoke('lx_remove_source',{id:updated.id,expectedVersion:updated.version});
  assert.equal(result.cleanup_pending,false);
  const cancelled=await evaluate('window.__lxRemovePending');
  assert(cancelled.error?.includes('cancel'), 'Running worker must be cancelled');
  assert.equal((await fetch(lease.url,{method:'HEAD'})).status,404);
  assert.equal(await exists(file(updated.file_hash)),false);
  assert.equal(await exists(file(first.file_hash)),true);
  const count=await invoke('plugin:sql|select',{db:'sqlite:workbench.db',query:'SELECT (SELECT count(*) FROM lx_sources WHERE id=?) AS sources,(SELECT count(*) FROM lx_source_versions WHERE source_id=?) AS versions',values:[first.id,first.id]});
  assert.deepEqual(count,[{sources:0,versions:0}]);
  await invoke('lx_remove_source',{id:other.id,expectedVersion:other.version});
  assert.equal(await exists(file(first.file_hash)),false);
  await invoke('lx_remove_source',{id:first.id}); // repeat safely
  owned.clear();
  const unchanged=await evaluate(`(async()=>{
    const s=window.__lxRemoveFixture;
    return s.audio===s.player.audio&&s.src===s.player.audio.src&&s.paused===s.player.audio.paused&&s.before===s.queues()
      &&window.__lxRemoveBefore===JSON.stringify(await window.__TAURI_INTERNALS__.invoke('lx_list_sources'));
  })()`);
  assert.equal(unchanged,true);
  const report={enabledWorkerCancelled:true,mediaLeaseRevoked:true,allVersionsDeleted:true,sharedHashPreservedUntilLastReference:true,filesRemoved:true,repeatRemovalSafe:true,existingSourcesAndPlaybackUnchanged:true};
  if(process.env.WB_LX_REMOVE_OUTPUT)await writeFile(process.env.WB_LX_REMOVE_OUTPUT,JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
} finally {
  for(const id of owned)await invoke('lx_remove_source',{id}).catch(()=>{});
  socket.close();
}
