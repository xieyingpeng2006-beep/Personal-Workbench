// Native IPC smoke uses uniquely named disposable lyric rows; never changes
// playback, queues, accounts, library tracks or another cache entry.
import assert from "node:assert/strict";
const port=process.env.WB_TEST_CDP_PORT || "19227";
const targets=await fetch(`http://127.0.0.1:${port}/json/list`).then(r=>r.json());
const target=targets.find(t=>t.type==="page" && t.url.startsWith("http://localhost:1420"));
assert(target,"Development WebView is unavailable");
const socket=new WebSocket(target.webSocketDebuggerUrl);
await new Promise((yes,no)=>{socket.addEventListener("open",yes,{once:true});socket.addEventListener("error",no,{once:true});});
let sequence=0;const pending=new Map();
socket.addEventListener("message",event=>{const value=JSON.parse(event.data),item=pending.get(value.id);if(!item)return;pending.delete(value.id);clearTimeout(item.timer);value.error?item.reject(new Error(JSON.stringify(value.error))):item.resolve(value.result);});
const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(new Error("CDP timeout"));},15000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));});
try {
  const result=await send("Runtime.evaluate",{awaitPromise:true,returnByValue:true,expression:`(async()=>{
    const {invoke}=await import('/node_modules/@tauri-apps/api/core.js');
    const {player}=await import('/src/lib/player.ts');
    const {musicService}=await import('/src/lib/music/service.ts');
    const {RequestScope}=await import('/src/lib/requests.ts');
    const {musicContext}=await import('/src/lib/music/context.ts');
    const {LocalLyricCache}=await import('/src/lib/music/lyricCache.ts');
    const audio=player.audio,src=audio.src,queues=['local','netease','kugou'].map(s=>player.queueFor(s));
    const id='wb-lyric-smoke-'+crypto.randomUUID(),target={source:'netease',id};
    const track={ref:{source:'netease',sourceTrackId:id},title:'原生歌词验证',artists:['测试'],durationMs:30000,access:'public'};
    const cacheKey=new LocalLyricCache().key(track),metadataKey=JSON.stringify([track.title,track.artists,track.durationMs]);
    const read=()=>invoke('lyric_state',{target,cacheKey,metadataKey,requestId:crypto.randomUUID()});
    const check=(condition,message)=>{if(!condition)throw Error(message);};
    const lrc='[00:00]原生手动歌词\\n[00:10]第二句';
    try {
      const versions=await invoke('plugin:sql|select',{db:'sqlite:workbench.db',query:'SELECT version,success FROM _sqlx_migrations WHERE version=12',values:[]});
      check(versions.length===1 && versions[0].success===1,'V12 migration was not applied');
      const fk=await invoke('plugin:sql|select',{db:'sqlite:workbench.db',query:'PRAGMA foreign_keys',values:[]});
      check(fk[0].foreign_keys===1,'Foreign keys are disabled');
      const initial=await read();
      const row={target,cache_key:cacheKey,metadata_key:metadataKey,matched:target,lrc,expires_at:Date.now()+60000,generation:initial.generation};
      check(await invoke('lyric_cache_put',{row}),'Cache write failed');
      check((await read()).cache.lrc===lrc,'Cache read mismatch');
      check(!await invoke('lyric_cache_put',{row:{...row,generation:initial.generation-1}}),'Old generation cache write was accepted');
      await invoke('lyric_bind',{target,binding:{kind:'imported_lrc',lrc,selected_source:null,selected_id:null}});
      const scope=new RequestScope(),context=musicContext(scope,scope.start());
      check((await musicService.lyrics(track,context)).lrc===lrc,'Persistent binding was not used by MusicService');
      let rejected=false;try{await invoke('lyric_bind',{target,binding:{kind:'imported_lrc',lrc:'[00:00]...',selected_source:null,selected_id:null}});}catch{rejected=true;}
      check(rejected && (await read()).binding.lrc===lrc,'Invalid binding replaced existing lyrics');
      await invoke('lyric_bind',{target,binding:null});check((await read()).binding===null,'Restore automatic did not remove binding');
      check(player.audio===audio && audio.src===src && ['local','netease','kugou'].every((s,i)=>player.queueFor(s)===queues[i]),'Lyric operations changed media or queues');
      return {migration:12,foreignKeys:true,cache:true,manualBinding:true,restore:true,invalidRollback:true,oldGenerationRejected:true,audioPreserved:true};
    } finally {
      await invoke('lyric_bind',{target,binding:null});
      await invoke('plugin:sql|execute',{db:'sqlite:workbench.db',query:'DELETE FROM music_lyric_cache WHERE cache_key=?',values:[cacheKey]});
    }
  })()`});
  if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  console.log("PASS: native development WebView",JSON.stringify(result.result.value));
} finally {for(const item of pending.values())clearTimeout(item.timer);socket.close();}
