import { useRef, useState } from "react";
import type { AgentProfile } from "../lib/agentProfile";
import { ACTION_GROUPS, BASIC_ACTIONS } from "../lib/petCatalog";
import { PET_ACCEPT, PET_OPERATIONS, PET_TRIGGERS, importPetAsset, newPetModule, petTriggerForKey, type PetAction, type PetModule } from "../lib/petModule";
import { PetVisual } from "./PetVisual";

const builtins=[...BASIC_ACTIONS,...ACTION_GROUPS.flatMap(g=>g.items),{video:"drag",name:"拖动",line:"",loop:true},{video:"ws_success",name:"完成",line:"搞定啦！"}].filter((a,i,rows)=>rows.findIndex(b=>b.video===a.video)===i);
export function PetModuleEditor({profile,onChange,busy,run}: {profile:AgentProfile;onChange:(pet:PetModule|undefined)=>void;busy:boolean;run:(fn:()=>Promise<void>)=>Promise<void>}) {
  const pet=profile.pet??newPetModule();
  const [preview,setPreview]=useState("idle");
  const [previewRun,setPreviewRun]=useState(0);
  const root=useRef<HTMLDivElement>(null);
  const showPreview=(id:string)=>{setPreview(id);setPreviewRun(n=>n+1);const body=root.current?.closest('.agent-profile-body');if(body)body.scrollTop=0;};
  const [builtin,setBuiltin]=useState("click_hello");
  const change=(patch:Partial<PetModule>)=>onChange({...pet,...patch});
  const edit=(id:string,patch:Partial<PetAction>)=>change({actions:pet.actions.map(a=>a.id===id?{...a,...patch}:a)});
  const upload=(file:File|undefined,id?:string)=>{if(file)void run(async()=>{const media=await importPetAsset(file);id?edit(id,{media}):change({idle:media});});};
  return <div ref={root} className="pet-module-editor">
    <div className="pet-module-intro"><div className="pet-module-preview"><PetVisual key={previewRun} profile={profile} action={preview} loop className="pet-module-media"/></div><div>
      <strong>整套桌宠形象与动作</strong><p>浮动桌宠和欢迎页共用；替换常驻形象后，未配置的动作沿用新形象。</p>
      <label className="btn btn-sm btn-soft">更换常驻形象<input type="file" accept={PET_ACCEPT} aria-label="上传桌宠常驻形象" disabled={busy} onChange={e=>{upload(e.target.files?.[0]);e.target.value="";}}/></label>
      {pet.idle && <button className="btn btn-sm" disabled={busy} onClick={()=>change({idle:undefined})}>移除常驻素材</button>}
      <small>{pet.idle?.name??"使用默认形象或已上传图片"}</small>
    </div></div>
    <p className="agent-profile-note">支持 PNG/JPG/WebP/GIF、WebM/MP4；单文件32 MiB，视频最长120秒。透明素材建议使用WebP或WebM。素材保存在本机文件库，不随聊天发送。</p>
    <div className="pet-module-options">
      <label><input type="checkbox" checked={pet.autoActions} disabled={busy} onChange={e=>change({autoActions:e.target.checked})}/>自动小动作</label>
      <label><input type="checkbox" checked={pet.showBubbles} disabled={busy} onChange={e=>change({showBubbles:e.target.checked})}/>显示桌宠气泡</label>
    </div>
    <div className="pet-module-toolbar"><strong>动作与操作 · {pet.actions.length}/32</strong><button className="btn btn-sm btn-soft" disabled={busy||pet.actions.length>=32} onClick={()=>change({actions:[...pet.actions,{id:`custom_${crypto.randomUUID()}`,name:`新动作 ${pet.actions.length+1}`,line:"",trigger:"menu",operation:"play",loop:false}]})}>添加动作</button></div>
    <div className="pet-module-copy"><select className="select" aria-label="选择内置动作" disabled={busy} value={builtin} onChange={e=>setBuiltin(e.target.value)}>{builtins.map(a=><option key={a.video} value={a.video}>{a.name}</option>)}</select><button className="btn btn-sm" disabled={busy||pet.actions.length>=32||pet.actions.some(a=>a.id===builtin)} onClick={()=>{const a=builtins.find(a=>a.video===builtin)!;change({actions:[...pet.actions,{id:a.video,name:a.name,line:a.line,loop:!!a.loop,trigger:petTriggerForKey(a.video)??"menu",operation:"play"}]});}}>自定义此动作</button></div>
    {!pet.actions.length&&<p className="agent-profile-note">可添加新动作，也可选择内置动作覆盖素材、名称和台词。</p>}
    <div className="pet-module-actions">{pet.actions.map(a=><details key={a.id} open>
      <summary>{a.name}<span>{PET_TRIGGERS[a.trigger]}</span></summary>
      <div className="pet-action-fields">
        <label className="field">动作名称<input className="input" aria-label={`动作名称 ${a.id}`} value={a.name} maxLength={40} disabled={busy} onChange={e=>edit(a.id,{name:e.target.value})}/></label>
        <label className="field">触发方式<select className="select" aria-label={`触发方式 ${a.id}`} value={a.trigger} disabled={busy} onChange={e=>edit(a.id,{trigger:e.target.value as PetAction["trigger"]})}>{Object.entries(PET_TRIGGERS).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label className="field pet-action-wide">台词<textarea className="textarea" aria-label={`动作台词 ${a.id}`} value={a.line} rows={2} maxLength={500} disabled={busy} onChange={e=>edit(a.id,{line:e.target.value})}/></label>
        <label className="field">菜单操作<select className="select" aria-label={`菜单操作 ${a.id}`} value={a.operation} disabled={busy} onChange={e=>edit(a.id,{operation:e.target.value as PetAction["operation"]})}>{Object.entries(PET_OPERATIONS).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label className="pet-action-loop"><input type="checkbox" checked={a.loop} disabled={busy} onChange={e=>edit(a.id,{loop:e.target.checked})}/>循环播放</label>
        <div className="pet-action-wide pet-action-buttons"><label className="btn btn-sm btn-soft">上传动作素材<input type="file" accept={PET_ACCEPT} aria-label={`上传动作素材 ${a.id}`} disabled={busy} onChange={e=>{upload(e.target.files?.[0],a.id);e.target.value="";}}/></label><button className="btn btn-sm" disabled={busy} onClick={()=>showPreview(a.id)}>预览动作</button>{a.media&&<button className="btn btn-sm" disabled={busy} onClick={()=>edit(a.id,{media:undefined})}>移除素材</button>}<button className="btn btn-sm btn-ghost" disabled={busy} onClick={()=>{change({actions:pet.actions.filter(x=>x.id!==a.id)});setPreview("idle");}}>移除动作</button><small>{a.media?.name??"沿用常驻形象 / 原动作"}</small></div>
      </div>
    </details>)}</div>
    <div className="pet-action-buttons"><button className="btn btn-sm" disabled={busy} onClick={()=>showPreview("idle")}>预览待机</button><button className="btn btn-sm btn-ghost" disabled={busy} onClick={()=>{onChange(undefined);setPreview("idle");}}>恢复默认模组</button></div>
    <p className="agent-profile-note">同一触发方式按列表中第一个动作执行；“自动小动作”会随机选取。菜单操作只在手动选择时执行。保存设置后应用到全部桌宠界面；移除动作不会删除原素材文件。</p>
  </div>;
}
