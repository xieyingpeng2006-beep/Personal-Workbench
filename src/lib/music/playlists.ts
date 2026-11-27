import { libraryInvoke } from "./library";
import { musicInvoke } from "./context";
import type { RequestContext, Song } from "./types";
export interface LocalPlaylist { id:string; name:string; track_count:number; artwork?:Song|null; combined?:boolean }
export interface PlaylistItem { id:string; song:Song; valid:boolean; reason:string|null }
export interface PlaylistPreview { token:string; name:string; valid_count:number; invalid_count:number; issues:string[] }
export interface PlaylistCommit { id:string; added:number; duplicates:number; skipped:number; persisted:true }
export const playlists = {
  list:(ctx:RequestContext)=>musicInvoke<LocalPlaylist[]>(ctx,"playlist_list",{}),
  items:(id:string,ctx:RequestContext)=>musicInvoke<PlaylistItem[]>(ctx,"playlist_items",{id}),
  save:(id:string|null,name:string,combined=false)=>libraryInvoke<string>("playlist_save",{id,name,...(combined ? {combined} : {})}),
  delete:(id:string)=>libraryInvoke<void>("playlist_delete",{id}),
  remove:(id:string,itemId:string)=>libraryInvoke<void>("playlist_remove",{id,itemId}),
  move:(id:string,itemIds:string[],up:boolean)=>libraryInvoke<void>("playlist_move",{id,itemIds,up}),
  removeMany:(id:string,itemIds:string[])=>libraryInvoke<number>("playlist_remove_many",{id,itemIds}),
  add:(id:string|null,songs:Song[],name:string|null=null,combined=false)=>libraryInvoke<PlaylistCommit>("playlist_add",{id,songs,name,...(combined ? {combined} : {})}),
  pick:(folder=false)=>libraryInvoke<PlaylistPreview|null>("playlist_pick_import",{folder}),
  discard:(token:string)=>libraryInvoke<void>("playlist_discard_import",{token}),
  commit:(token:string,id:string|null,name:string|null)=>libraryInvoke<PlaylistCommit>("playlist_commit_import",{token,id,name}),
  export:(id:string,format:"m3u"|"m3u8")=>libraryInvoke<{written:number;skipped:number}|null>("playlist_export",{id,format}),
};
export function requestAddToPlaylist(event:{preventDefault:()=>void;stopPropagation:()=>void;clientX:number;clientY:number},song:Song,remove?:()=>void) {
  event.preventDefault();event.stopPropagation();
  window.dispatchEvent(new CustomEvent("wb-song-context",{detail:{song,x:event.clientX,y:event.clientY,remove}}));
}
