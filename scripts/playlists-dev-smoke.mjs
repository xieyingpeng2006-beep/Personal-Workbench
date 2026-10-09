// Native IPC verification only uses disposable UUID playlist rows. No media,
// account, library or file chooser operations; user playback remains untouched.
import assert from "node:assert/strict";
const port=process.env.WB_TEST_CDP_PORT||"19227";
const targets=await fetch(`http://127.0.0.1:${port}/json/list`).then(r=>r.json());
const target=targets.find(t=>t.type==="page"&&t.url.startsWith("http://localhost:1420"));
assert(target,"Development WebView is unavailable");
const socket=new WebSocket(target.webSocketDebuggerUrl);
await new Promise((yes,no)=>{socket.addEventListener("open",yes,{once:true});socket.addEventListener("error",no,{once:true});});
let sequence=0;const pending=new Map();
socket.addEventListener("message",event=>{const value=JSON.parse(event.data),item=pending.get(value.id);if(!item)return;pending.delete(value.id);clearTimeout(item.timer);value.error?item.reject(Error(JSON.stringify(value.error))):item.resolve(value.result);});
const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(Error("CDP timeout"));},15000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));});
try {
 const result=await send("Runtime.evaluate",{awaitPromise:true,returnByValue:true,expression:`(async()=>{
  const {invoke}=await import('/node_modules/@tauri-apps/api/core.js');
  const {player}=await import('/src/lib/player.ts');
  const audio=player.audio,src=audio.src,queues=['local','netease','kugou'].map(s=>player.queueFor(s));
  const marker='wb-playlist-smoke-'+crypto.randomUUID(),owned=[];
  const check=(ok,message)=>{if(!ok)throw Error(message);};
  const read=id=>invoke('playlist_items',{id,requestId:crypto.randomUUID()});
  const song={source:'netease',id:'123',name:'原生歌单验证',artist:'测试',album:'',durationMs:10000,pic:''};
  try {
   const id=await invoke('playlist_save',{id:null,name:marker});owned.push(id);
   await invoke('playlist_save',{id,name:marker+'-renamed'});
   const added=await invoke('playlist_add',{id,name:null,songs:[song,song]});
   check(added.persisted&&added.added===1&&added.duplicates===1,'Dedup commit failed');
   const rows=await read(id);check(rows.length===1&&rows[0].valid,'Read mismatch');
   const list=await invoke('playlist_list',{requestId:crypto.randomUUID()});
   check(list.some(p=>p.id===id&&p.name===marker+'-renamed'&&p.track_count===1),'Rename/count mismatch');
   let failed=false;try{await invoke('playlist_add',{id,name:null,songs:[{...song,id:'456'},{...song,source:'invalid'}]});}catch{failed=true;}
   check(failed&&(await read(id)).length===1,'Invalid batch changed playlist');
   const missing=await invoke('playlist_add',{id,name:null,songs:[song,{...song,source:'local',id:marker}]});
   check(missing.skipped===1&&missing.added===0,'Missing local handling failed');
   await invoke('playlist_remove',{id,itemId:rows[0].id});check((await read(id)).length===0,'Remove failed');
   const created=await invoke('playlist_add',{id:null,name:marker+'-atomic',songs:[song]});owned.push(created.id);
   check(created.persisted&&created.added===1,'Atomic new playlist/add failed');
   const geometry=document.querySelector('.sidebar-shell')?.getBoundingClientRect();
   check(geometry&&Math.abs((geometry.top+geometry.bottom)/2-innerHeight/2)<=1,'Sidebar is not centered');
   check(player.audio===audio&&audio.src===src&&['local','netease','kugou'].every((s,i)=>player.queueFor(s)===queues[i]),'Playlist operations changed media or queues');
   return {crud:true,dedup:true,invalidBatch:true,missingSkipped:true,atomicCreate:true,sidebarCentered:true,audioPreserved:true};
  } finally {
   for(const id of owned)await invoke('playlist_delete',{id});
   const remaining=await invoke('playlist_list',{requestId:crypto.randomUUID()});
   check(!remaining.some(p=>owned.includes(p.id)),'Disposable playlist cleanup failed');
  }
 })()`});
 if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
 console.log("PASS: native playlists",JSON.stringify(result.result.value));
} finally {for(const item of pending.values())clearTimeout(item.timer);socket.close();}
