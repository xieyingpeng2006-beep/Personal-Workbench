import { libraryInvoke } from "./library";
import { musicInvoke } from "./context";
import type { RequestContext, Song } from "./types";
export interface LocalPlaylist { id:string; name:string; track_count:number; artwork?:Song|null; combined?:boolean; sources?:string[] }
export interface PlaylistItem { id:string; song:Song; valid:boolean; reason:string|null; added_at?:number }
export interface PlaylistPreview { token:string; name:string; valid_count:number; invalid_count:number; issues:string[] }
export interface PlaylistCommit { id:string; added:number; duplicates:number; skipped:number; persisted:true }
export interface KugouCover { id:string; pic:string }
export interface ArtworkRepair { songId:string; pic:string }
export const MAX_KUGOU_COVER_LOOKUPS = 12;

/**
 * Best-effort artwork lookup for older Kugou snapshots saved without a pic.
 * The backend bounds the batch and silently drops individual failures; any
 * transport error returns an empty map so callers never block playback.
 */
export async function resolveKugouCovers(ctx: RequestContext, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))].slice(0, MAX_KUGOU_COVER_LOOKUPS);
  if (!unique.length) return new Map();
  try {
    const rows = await musicInvoke<KugouCover[] | null | undefined>(ctx, "music_resolve_kugou_covers", { ids: unique });
    const covers = new Map<string, string>();
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (row && unique.includes(row.id) && typeof row.pic === "string" && row.pic) covers.set(row.id, row.pic);
      }
    }
    return covers;
  } catch { return new Map(); }
}

/** Fill only empty Kugou covers, preserving row identity and the rest of the snapshot. */
export function withKugouCovers(rows: PlaylistItem[], covers: Map<string, string>): PlaylistItem[] {
  let changed = false;
  const next = rows.map(row => {
    const pic = row.song.source === "kugou" && !row.song.pic ? covers.get(row.song.id) : undefined;
    if (!pic) return row;
    changed = true;
    return { ...row, song: { ...row.song, pic } };
  });
  return changed ? next : rows;
}

/** Persist repaired covers into the matching empty snapshots; failures stay silent. */
export async function saveKugouArtwork(ctx: RequestContext, playlistId: string, repairs: ArtworkRepair[]): Promise<number> {
  if (!repairs.length) return 0;
  try {
    const saved = await musicInvoke<number>(ctx, "playlist_update_artwork", { id: playlistId, repairs });
    return typeof saved === "number" ? saved : 0;
  } catch { return 0; }
}

export const playlists = {
  list:(ctx:RequestContext)=>musicInvoke<LocalPlaylist[]>(ctx,"playlist_list",{}),
  items:(id:string,ctx:RequestContext)=>musicInvoke<PlaylistItem[]>(ctx,"playlist_items",{id}),
  save:(id:string|null,name:string,combined=false)=>libraryInvoke<string>("playlist_save",{id,name,...(combined ? {combined} : {})}),
  upgrade:(id:string)=>libraryInvoke<void>("playlist_upgrade",{id}),
  delete:(id:string)=>libraryInvoke<void>("playlist_delete",{id}),
  remove:(id:string,itemId:string)=>libraryInvoke<void>("playlist_remove",{id,itemId}),
  move:(id:string,itemIds:string[],up:boolean)=>libraryInvoke<void>("playlist_move",{id,itemIds,up}),
  reorder:(id:string,orderedIds:string[])=>libraryInvoke<void>("playlist_reorder",{id,orderedIds}),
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
