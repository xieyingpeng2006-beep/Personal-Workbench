import { useEffect,useRef,useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { lxImport,lxList,lxPick,lxSong,type LxSource,type LxTrack } from '../../lib/music/lx';
import { player } from '../../lib/player';

export function LxSources(){
  const [sources,setSources]=useState<LxSource[]>([]),[selected,setSelected]=useState('');
  const [url,setUrl]=useState(''),[domains,setDomains]=useState(''),[downloadDomains,setDownloadDomains]=useState(''),[name,setName]=useState('');
  const [savedDomains,setSavedDomains]=useState('');
  const [catalog,setCatalog]=useState('tx'),[quality,setQuality]=useState('128k'),[query,setQuery]=useState('');
  const [tracks,setTracks]=useState<LxTrack[]>([]),[manual,setManual]=useState('{"songmid":"","name":"测试歌曲"}');
  const [busy,setBusy]=useState(false),[cancellable,setCancellable]=useState(false),[message,setMessage]=useState('');
  const [removing,setRemoving]=useState<LxSource|null>(null),[cleanupId,setCleanupId]=useState<string|null>(null);
  const mounted=useRef(true),generation=useRef(0),request=useRef<string|null>(null);
  const source=sources.find(s=>s.id===selected);
  const caps=source?.capabilities;
  useEffect(()=>{setSavedDomains(source?.allowed_domains?.join(' ')??'');},[source]);
  useEffect(()=>{if(caps&&!caps.sources[catalog])setCatalog(Object.keys(caps.sources)[0]??'tx');},[caps,catalog]);
  useEffect(()=>{const list=caps?.sources[catalog]?.qualitys;if(list&&!list.includes(quality))setQuality(list[0]??'');},[caps,catalog,quality]);
  const cancel=()=>{generation.current++;if(request.current)void invoke('cancel_request',{requestId:request.current}).catch(()=>{});request.current=null;setBusy(false);};
  useEffect(()=>{mounted.current=true;void lxList().then(items=>{if(mounted.current)setSources(items);}).catch(()=>{if(mounted.current)setMessage('音源列表读取失败');});return()=>{mounted.current=false;generation.current++;if(request.current)void invoke('cancel_request',{requestId:request.current}).catch(()=>{});};},[]);
  async function run(work:(id:string)=>Promise<void>,canCancel=true){
    if(busy)return;const g=++generation.current,id=crypto.randomUUID();request.current=canCancel?id:null;setBusy(true);setCancellable(canCancel);setMessage('');
    try{await work(id);}catch(error){if(mounted.current&&g===generation.current)setMessage(String(error)==='init_timeout'?'插件初始化超时，可能是脚本过大或包含复杂的同步网络请求':String(error));}
    finally{if(mounted.current&&g===generation.current){setBusy(false);request.current=null;}}
  }
  async function refresh(id?:string){const items=await lxList();if(mounted.current){setSources(items);if(id)setSelected(id);}}
  async function imported(local:boolean){await run(async()=>{
    const picked=local?await lxPick():null;if(local&&!picked)return;
    const split=(value:string)=>value.split(/[\s,，]+/).filter(Boolean);
    const item=await lxImport(name.trim()||picked?.name||'LX 音源',picked?{kind:'file',token:picked.token}:{kind:'url',url,download_domains:split(downloadDomains)},split(domains));
    await refresh(item.id);if(mounted.current)setMessage('已保存为禁用状态，请检查并启用。');
  },false);}
  function status(enabled:boolean){if(!source)return;void run(async id=>{
    await invoke('lx_set_source_status',{sourceId:source.id,expectedVersion:source.version,enabled,requestId:id});
    // Commit invalidation must happen even if the panel has since unmounted.
    player.invalidateUrls('lx');
    await refresh();if(mounted.current)setTracks([]);
  },enabled);}
  function search(){if(!source)return;void run(async id=>{
    const page=await invoke<{items:LxTrack[]}>('lx_search',{sourceId:source.id,catalogId:catalog,query,requestId:id});
    if(mounted.current&&request.current===id)setTracks(page.items);
  });}
  function saveDomains(){if(!source)return;void run(async()=>{
    await invoke('lx_set_source_domains',{sourceId:source.id,expectedVersion:source.version,allowedDomains:savedDomains.split(/[\s,，]+/).filter(Boolean)});
    player.invalidateUrls('lx');await refresh();
    if(mounted.current)setMessage('运行域名已保存，音源已停用，请重新检查并启用。');
  },false);}
  function removeSource(target:LxSource|string){void run(async()=>{
    const id=typeof target==='string'?target:target.id;
    let result:{cleanup_pending:boolean};
    try {
      result=await invoke('lx_remove_source',{id,expectedVersion:typeof target==='string'?null:target.version});
    } catch(error) {
      // A failed deletion can have safely disabled the source. Refresh that state.
      await refresh().catch(()=>{});
      throw error;
    }
    player.removeLxSource(id);
    if(mounted.current){
      setRemoving(null);setCleanupId(result.cleanup_pending?id:null);
      setSources(items=>items.filter(item=>item.id!==id));
      setSelected(value=>value===id?'':value);setTracks([]);
      setMessage(result.cleanup_pending?'音源记录已删除，但部分脚本文件清理失败，请重试清理。':'音源及不再被其他音源引用的脚本已删除。');
    }
  },false);}
  function play(track:LxTrack){if(source)void player.setQueue([lxSong(source.id,catalog,track,quality)],0);}
  return <section className="lx-sources" aria-label="LX 音源管理">
    <p>脚本默认禁用。运行域名需精确填写，包含 API 和音频 CDN；插件不会获得账号或本地文件权限。</p>
    <div className="lx-fields">
      <p>以下填写内容用于新导入；修改已有音源请使用下方“已选音源运行域名”。</p>
      <input aria-label="音源名称" placeholder="音源名称（可选）" value={name} onChange={e=>setName(e.target.value)}/>
      <input aria-label="运行域名白名单" placeholder="运行域名：api.example.com cdn.example.com" value={domains} onChange={e=>setDomains(e.target.value)}/>
      <input aria-label="脚本 URL" placeholder="https://…/source.js" value={url} onChange={e=>setUrl(e.target.value)}/>
      <input aria-label="下载重定向域名" placeholder="额外下载重定向域名（可选）" value={downloadDomains} onChange={e=>setDownloadDomains(e.target.value)}/>
      <button disabled={busy||!url} onClick={()=>void imported(false)}>从 URL 导入</button>
      <button disabled={busy} onClick={()=>void imported(true)}>选择本地 .js</button>
    </div>
    <select aria-label="已导入音源" value={selected} disabled={busy} onChange={e=>{cancel();setRemoving(null);setSelected(e.target.value);setTracks([]);}}>
      <option value="">选择音源</option>{sources.map(s=><option key={s.id} value={s.id}>{s.name} · {s.enabled?'已启用':'已禁用'}</option>)}
    </select>
    {source&&<>
      <p>SHA-256：<code>{source.file_hash}</code></p>
      <p>已保存的运行域名：{source.allowed_domains?.join('、')||'空（禁止所有网络和音频地址）'}</p>
      <input aria-label="已选音源运行域名" placeholder="例如：www.soundhelix.com" disabled={busy} value={savedDomains} onChange={e=>setSavedDomains(e.target.value)}/>
      <button disabled={busy} onClick={saveDomains}>保存运行域名</button>
      <button disabled={busy} onClick={()=>status(true)}>{source.enabled?'检查能力':'检查并启用'}</button>
      <button disabled={busy||!source.enabled} onClick={()=>status(false)}>停用并取消任务</button>
      <button disabled={busy||!!cleanupId} onClick={()=>setRemoving(source)}>删除音源</button>
      {removing&&<div role="alertdialog" aria-label="确认删除音源">
        <p>永久删除“{removing.name}”及其全部版本？此操作无法撤销。若音源正在运行，将先停用、取消任务并停止该音源的试听。</p>
        <button disabled={busy} onClick={()=>removeSource(removing)}>确认删除</button>
        <button disabled={busy} onClick={()=>setRemoving(null)}>取消删除</button>
      </div>}
      {caps&&<>
        <select aria-label="插件平台" disabled={busy} value={catalog} onChange={e=>{cancel();setCatalog(e.target.value);setTracks([]);}}>{Object.keys(caps.sources).map(c=><option key={c}>{c}</option>)}</select>
        <select aria-label="插件音质" disabled={busy} value={quality} onChange={e=>setQuality(e.target.value)}>{(caps.sources[catalog]?.qualitys??[]).map(q=><option key={q}>{q}</option>)}</select>
        {caps.extensions.includes('wb.search.v1')?<div><input aria-label="插件搜索关键词" value={query} onChange={e=>setQuery(e.target.value)}/><button disabled={busy||!source.enabled||!query.trim()} onClick={search}>插件搜索</button></div>:<p>此音源仅支持解析。标准 LX 不提供搜索能力。</p>}
        <details><summary>用歌曲信息解析试听</summary><textarea aria-label="LX 歌曲信息" value={manual} onChange={e=>setManual(e.target.value)}/><button disabled={busy||!source.enabled} onClick={()=>{try{const info=JSON.parse(manual);if(!info||typeof info!=='object'||Array.isArray(info))throw Error();play({id:String(info.songmid||info.id||'preview'),title:String(info.name||'LX 试听'),artist:String(info.singer||''),album:'',durationMs:0,musicInfo:info});}catch{setMessage('歌曲信息须为 JSON 对象');}}}>解析并试听</button></details>
        {tracks.map(t=><div key={t.id}>{t.title} — {t.artist} <button disabled={!source.enabled} onClick={()=>play(t)}>试听</button></div>)}
      </>}
    </>}
    {busy&&cancellable&&<button onClick={cancel}>取消等待</button>}
    {cleanupId&&<button disabled={busy} onClick={()=>removeSource(cleanupId)}>重试清理脚本</button>}
    {message&&<p role="status">{message}</p>}
  </section>;
}
