import { invoke } from "@tauri-apps/api/core";
import { readBytes } from "./agentAttachments";
import { petAnim, BASIC_ACTIONS, ACTION_GROUPS, CLICK_VIDEOS, FESTIVALS } from "./petCatalog";

export const PET_TRIGGERS = { menu: "仅菜单", click: "点击回应", drag: "拖动时", thinking: "思考时", success: "完成时", error: "出错时", idle: "自动小动作" } as const;
export const PET_OPERATIONS = { play: "播放动作与台词", chat: "打开对话输入", home: "回到默认位置", flip: "转向" } as const;
export interface PetAsset { id: string; mime: string; name: string; bytes: number }
export interface PetAction { id: string; name: string; line: string; media?: PetAsset; trigger: keyof typeof PET_TRIGGERS; operation: keyof typeof PET_OPERATIONS; loop: boolean }
export interface PetModule { version: 1; idle?: PetAsset; actions: PetAction[]; autoActions: boolean; showBubbles: boolean }
export const newPetModule = (): PetModule => ({ version: 1, actions: [], autoActions: true, showBubbles: true });
const MEDIA = ["image/png", "image/jpeg", "image/webp", "image/gif", "video/webm", "video/mp4"];
export const PET_ACCEPT = MEDIA.join(",");
function parseAsset(raw: unknown): PetAsset | undefined {
  if (raw === undefined) return undefined;
  const a = raw as PetAsset;
  if (!a || !/^[a-f0-9]{64}$/.test(a.id) || !MEDIA.includes(a.mime) || !Number.isSafeInteger(a.bytes) || a.bytes <= 0 || a.bytes > 32 * 1024 * 1024 || typeof a.name !== "string") throw Error("桌宠素材引用无效");
  return { id: a.id, mime: a.mime, bytes: a.bytes, name: a.name.slice(0, 160) };
}
export function parsePetModule(raw: unknown): PetModule | undefined {
  if (raw === undefined) return undefined;
  const p = raw as PetModule;
  if (!p || p.version !== 1 || !Array.isArray(p.actions) || p.actions.length > 32) throw Error("桌宠模组格式无效或动作超过32项");
  const ids = new Set<string>();
  const actions = p.actions.map(a => {
    if (!a || typeof a.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(a.id) || ids.has(a.id) || typeof a.name !== "string" || !a.name.trim() || typeof a.line !== "string" || !Object.prototype.hasOwnProperty.call(PET_TRIGGERS,a.trigger) || !Object.prototype.hasOwnProperty.call(PET_OPERATIONS,a.operation)) throw Error("桌宠动作名称、触发方式或操作无效");
    ids.add(a.id);
    return { id:a.id, name:a.name.trim().slice(0,40), line:a.line.slice(0,500), media:parseAsset(a.media), trigger:a.trigger, operation:a.operation, loop:a.loop===true };
  });
  return { version:1, idle:parseAsset(p.idle), actions, autoActions:p.autoActions!==false, showBubbles:p.showBubbles!==false };
}
export const petTriggerForKey = (key:string): keyof typeof PET_TRIGGERS | undefined => key.startsWith("click_") ? "click" : ({drag:"drag",ws_think:"thinking",ws_success:"success",ws_error:"error"} as Record<string,keyof typeof PET_TRIGGERS>)[key];
export function petAction(pet: PetModule | undefined, key: string): PetAction | undefined {
  return pet?.actions.find(a=>a.id===key) ?? pet?.actions.find(a=>a.trigger===petTriggerForKey(key));
}
export function petVisual(profile: { avatar?:string; pet?:PetModule } | undefined, key: string) {
  const asset = petAction(profile?.pet,key)?.media ?? profile?.pet?.idle;
  if (asset) return { asset, src:"", video:asset.mime.startsWith("video/"), custom:true };
  if (profile?.avatar) return { src:profile.avatar, video:false, custom:true };
  // A custom menu-only action without media uses the idle asset, never a guessed filename.
  const builtin = [...BASIC_ACTIONS,...ACTION_GROUPS.flatMap(g=>g.items),...Object.values(FESTIVALS)].some(a=>a.video===key) || CLICK_VIDEOS.includes(key) || ["drag","ws_think","ws_success","ws_error","ws_whisper","bal_1","bal_6"].includes(key);
  return { src:petAnim(profile?.pet?.actions.some(a=>a.id===key) && !builtin ? "idle" : key), video:true, custom:false };
}
async function decodeMedia(file:File):Promise<void> {
  const url=URL.createObjectURL(file);
  try {
    if(file.type.startsWith("image/")) { const img=new Image(); img.src=url; await img.decode(); if(img.naturalWidth>8192||img.naturalHeight>8192)throw Error("图片尺寸请控制在8192像素以内"); }
    else await new Promise<void>((resolve,reject)=>{
      const el=document.createElement("video"); const timer=window.setTimeout(()=>done(Error("动画读取超时")),10000);
      const done=(error?:Error)=>{clearTimeout(timer);el.onloadedmetadata=null;el.onerror=null;el.removeAttribute("src");el.load();error?reject(error):resolve();};
      el.onloadedmetadata=()=>done(el.videoWidth>4096||el.videoHeight>4096||!Number.isFinite(el.duration)||el.duration>120 ? Error("动画需在120秒、4096像素以内") : undefined);
      el.onerror=()=>done(Error("无法播放此动画，请使用浏览器支持的WebM或MP4编码"));el.preload="metadata";el.src=url;
    });
  } finally {URL.revokeObjectURL(url);}
}
export async function importPetAsset(file:File):Promise<PetAsset> {
  if(!MEDIA.includes(file.type)||!file.size||file.size>32*1024*1024)throw Error("请选择32 MiB以内的PNG/JPG/WebP/GIF/WebM/MP4素材");
  await decodeMedia(file);
  const bytes=new Uint8Array(await readBytes(file));let binary="";
  for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
  const stored=await invoke<{id:string;bytes:number}>("agent_file_store",{data:btoa(binary)});
  return parseAsset({...stored,mime:file.type,name:file.name})!;
}
