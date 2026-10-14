import { invoke } from '@tauri-apps/api/core';
import type { Song } from './types';
export interface LxCatalog { name?: string; type: string; actions: string[]; qualitys: string[] }
export interface LxCapabilities { sources: Record<string,LxCatalog>; extensions: string[] }
export interface LxSource { id:string; name:string; version:string; file_hash:string; enabled:boolean; allowed_domains:string[]; capabilities:LxCapabilities|null }
export interface LxTrack { id:string; title:string; artist:string; album:string; durationMs:number; musicInfo:Record<string,string|number> }
export interface LxRoute { sourceId:string; catalogId:string; quality:string; musicInfo:Record<string,string|number> }
export function lxSong(sourceId:string,catalogId:string,track:LxTrack,quality:string):Song {
  return {source:'lx',id:JSON.stringify([sourceId,catalogId,track.id,quality]),name:track.title,artist:track.artist,
    album:track.album,pic:'',durationMs:track.durationMs,lx:{sourceId,catalogId,quality,musicInfo:track.musicInfo}};
}
export const lxList=()=>invoke<LxSource[]>('lx_list_sources');
export const lxPick=()=>invoke<{token:string;name:string}|null>('lx_pick_source_file');
export const lxImport=(name:string,input:{kind:'file';token:string}|{kind:'url';url:string;download_domains:string[]},allowedDomains:string[],sourceId?:string)=>
  invoke<LxSource>('lx_import_source',{args:{name,input,allowedDomains,sourceId}});
