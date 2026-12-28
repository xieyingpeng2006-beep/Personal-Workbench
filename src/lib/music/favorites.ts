import { readMusicPreference, writeMusicPreference } from "./storage";
import { useSyncExternalStore } from "react";
import type { Song, SourceId } from "./types";
import { moveSelectedIdsInOrder, reorderArray, type BatchMoveDirection } from "./sort";

export const COMBINED_FAVORITES_ID = "__combined_favorites__";
const FAVORITES_KEY = "wb_music_favorites_v1";
const PLAY_COUNTS_KEY = "wb_music_play_counts_v1";
const RECENT_PLAYS_KEY = "wb_music_recent_plays_v1";
const LIBRARY_ORDER_KEY = "wb_music_library_order_v1";
const FAV_EVENT = "wb-music-favorites-changed";
const COUNT_EVENT = "wb-music-play-counts-changed";
const RECENT_EVENT = "wb-music-recent-plays-changed";
const ORDER_EVENT = "wb-music-library-order-changed";
const MAX_RECENT_PLAYS = 200;

export interface FavoriteSongEntry {
  key: string;
  addedAt: number;
  song: Song;
}

export interface RecentPlayEntry {
  key: string;
  playedAt: number;
  song: Song;
}

export function favoriteKey(song: Pick<Song, "source" | "id">): string {
  return `${song.source}:${song.id}`;
}

export function favoriteHeartColor(source: SourceId | string, dark: boolean): string {
  switch (source) {
    case "netease":
      return dark ? "#FF526C" : "#E60026";
    case "kugou":
      return dark ? "#64BCFF" : "#007ACC";
    case "qqmusic":
      return dark ? "#65E4AA" : "#22B56E";
    default:
      // 本地时弦品牌酒红，暗色下适度提亮且与网易云亮红清晰区分
      return dark ? "#C44D5E" : "#6A1320";
  }
}

function sanitizeSong(song: Song): Song {
  return {
    id: song.id,
    name: song.name,
    artist: song.artist,
    album: song.album,
    pic: song.pic,
    durationMs: song.durationMs,
    source: song.source,
    fee: song.fee,
    localUrl: song.localUrl,
  };
}

let cachedFavRaw: string | null | undefined;
let cachedFavList: FavoriteSongEntry[] = [];

function readFavoritesRaw(): string {
  try {
    return readMusicPreference(FAVORITES_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

export function loadMusicFavorites(): FavoriteSongEntry[] {
  const raw = readFavoritesRaw();
  if (raw === cachedFavRaw) return cachedFavList;
  cachedFavRaw = raw;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      cachedFavList = [];
      return cachedFavList;
    }
    cachedFavList = parsed.filter(
      (item): item is FavoriteSongEntry =>
        !!item &&
        typeof item.key === "string" &&
        !!item.song &&
        typeof item.song.id === "string" &&
        typeof item.song.source === "string" &&
        typeof item.song.name === "string",
    );
    return cachedFavList;
  } catch {
    cachedFavList = [];
    return cachedFavList;
  }
}

function writeMusicFavorites(list: FavoriteSongEntry[]) {
  const raw = JSON.stringify(list);
  cachedFavRaw = raw;
  cachedFavList = list;
  writeMusicPreference(FAVORITES_KEY, raw);
  window.dispatchEvent(new Event(FAV_EVENT));
}

export function isMusicFavorite(song: Pick<Song, "source" | "id">): boolean {
  const key = favoriteKey(song);
  return loadMusicFavorites().some(entry => entry.key === key);
}

/** 切换歌曲收藏状态；新收藏置顶。返回切换后的收藏状态。 */
export function toggleMusicFavorite(song: Song): boolean {
  const key = favoriteKey(song);
  const current = loadMusicFavorites();
  const exists = current.some(entry => entry.key === key);
  if (exists) {
    writeMusicFavorites(current.filter(entry => entry.key !== key));
    return false;
  }
  writeMusicFavorites([{ key, addedAt: Date.now(), song: sanitizeSong(song) }, ...current]);
  return true;
}

/** 批量加入综合收藏（去重，新条目置顶），返回新增数量。 */
export function addMusicFavorites(songs: readonly Song[]): number {
  if (!songs.length) return 0;
  const current = loadMusicFavorites();
  const existing = new Set(current.map(entry => entry.key));
  const now = Date.now();
  const added: FavoriteSongEntry[] = [];
  for (let i = 0; i < songs.length; i++) {
    const song = songs[i];
    const key = favoriteKey(song);
    if (existing.has(key)) continue;
    existing.add(key);
    added.push({ key, addedAt: now + (songs.length - 1 - i), song: sanitizeSong(song) });
  }
  if (!added.length) return 0;
  writeMusicFavorites([...added, ...current]);
  return added.length;
}

export function relinkFavorite(key: string, song: Song): boolean {
  const entries = loadMusicFavorites();
  const newKey = favoriteKey(song);
  if (!entries.some(item => item.key === key) || entries.some(item => item.key === newKey && item.key !== key)) return false;
  writeMusicFavorites(entries.map(item => item.key === key ? { ...item, key: newKey, song: sanitizeSong(song) } : item));
  return true;
}

export function remapFavoriteIds(ids: Record<string, string>) {
  if (!Object.keys(ids).length) return;
  const entries = loadMusicFavorites();
  const seen = new Set<string>();
  const result = entries.map(item => {
    const id = item.song.source === "local" && ids[item.song.id];
    if (!id) return item;
    const song = { ...item.song, id };
    return { ...item, song, key: favoriteKey(song) };
  }).filter(item => {
    if (seen.has(item.key)) return false;
    seen.add(item.key);
    return true;
  });
  if (result.some((item, i) => item !== entries[i]) || result.length !== entries.length) writeMusicFavorites(result);
}

export function removeMusicFavorites(keys: readonly string[]) {
  if (!keys.length) return;
  const set = new Set(keys);
  writeMusicFavorites(loadMusicFavorites().filter(entry => !set.has(entry.key)));
}

export function moveMusicFavoritesDirection(keys: readonly string[], direction: BatchMoveDirection) {
  if (!keys.length) return;
  const current = loadMusicFavorites();
  const nextKeys = moveSelectedIdsInOrder(current.map(item => item.key), new Set(keys), direction);
  const byKey = new Map(current.map(item => [item.key, item]));
  const next = nextKeys.map(k => byKey.get(k)).filter((item): item is FavoriteSongEntry => !!item);
  writeMusicFavorites(next);
}

export function moveMusicFavorites(keys: readonly string[], up: boolean) {
  moveMusicFavoritesDirection(keys, up ? "up" : "down");
}

export function reorderMusicFavorite(fromIndex: number, toIndex: number) {
  const list = loadMusicFavorites();
  const next = reorderArray(list, fromIndex, toIndex);
  if (next.length === list.length) writeMusicFavorites(next);
}

export function reorderMusicFavoritesByKeys(orderedKeys: readonly string[]) {
  const current = loadMusicFavorites();
  const byKey = new Map(current.map(item => [item.key, item]));
  const seen = new Set<string>();
  const next: FavoriteSongEntry[] = [];
  for (const key of orderedKeys) {
    const hit = byKey.get(key);
    if (hit && !seen.has(key)) {
      seen.add(key);
      next.push(hit);
    }
  }
  for (const item of current) {
    if (!seen.has(item.key)) next.push(item);
  }
  writeMusicFavorites(next);
}

function subscribeFavorites(listener: () => void) {
  const onStorage = (e: StorageEvent) => { if (!e.key || e.key === FAVORITES_KEY) listener(); };
  window.addEventListener(FAV_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(FAV_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useMusicFavorites(): FavoriteSongEntry[] {
  return useSyncExternalStore(subscribeFavorites, loadMusicFavorites, loadMusicFavorites);
}

/* ---------- 本机起播次数与最近播放历史（支持最常播放排序 & 「最近播放」筛选） ---------- */
let cachedCountRaw: string | null | undefined;
let cachedCountMap: Record<string, number> = {};

function readPlayCountsRaw(): string {
  try {
    return readMusicPreference(PLAY_COUNTS_KEY) ?? "{}";
  } catch {
    return "{}";
  }
}

export function loadPlayCounts(): Record<string, number> {
  const raw = readPlayCountsRaw();
  if (raw === cachedCountRaw) return cachedCountMap;
  cachedCountRaw = raw;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      cachedCountMap = {};
      return cachedCountMap;
    }
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v) && v > 0) clean[k] = Math.floor(v);
    }
    cachedCountMap = clean;
    return cachedCountMap;
  } catch {
    cachedCountMap = {};
    return cachedCountMap;
  }
}

let cachedRecentRaw: string | null | undefined;
let cachedRecentList: RecentPlayEntry[] = [];

function readRecentPlaysRaw(): string {
  try {
    return readMusicPreference(RECENT_PLAYS_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

export function loadRecentPlays(): RecentPlayEntry[] {
  const raw = readRecentPlaysRaw();
  if (raw === cachedRecentRaw) return cachedRecentList;
  cachedRecentRaw = raw;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      cachedRecentList = [];
      return cachedRecentList;
    }
    cachedRecentList = parsed.filter(
      (item): item is RecentPlayEntry =>
        !!item && typeof item.key === "string" && typeof item.playedAt === "number" && !!item.song && typeof item.song.id === "string",
    );
    return cachedRecentList;
  } catch {
    cachedRecentList = [];
    return cachedRecentList;
  }
}

export function recordTrackPlay(song: Song | Pick<Song, "source" | "id">) {
  const key = favoriteKey(song);
  const current = { ...loadPlayCounts() };
  current[key] = (current[key] ?? 0) + 1;
  const raw = JSON.stringify(current);
  cachedCountRaw = raw;
  cachedCountMap = current;
  writeMusicPreference(PLAY_COUNTS_KEY, raw);
  window.dispatchEvent(new Event(COUNT_EVENT));

  if ("name" in song && typeof song.name === "string") {
    const prevRecent = loadRecentPlays().filter(item => item.key !== key);
    const nextRecent: RecentPlayEntry[] = [{ key, playedAt: Date.now(), song: sanitizeSong(song) }, ...prevRecent].slice(0, MAX_RECENT_PLAYS);
    const recentRaw = JSON.stringify(nextRecent);
    cachedRecentRaw = recentRaw;
    cachedRecentList = nextRecent;
  writeMusicPreference(RECENT_PLAYS_KEY, recentRaw);
    window.dispatchEvent(new Event(RECENT_EVENT));
  }
}

function subscribePlayCounts(listener: () => void) {
  const onStorage = (e: StorageEvent) => { if (!e.key || e.key === PLAY_COUNTS_KEY) listener(); };
  window.addEventListener(COUNT_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(COUNT_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function usePlayCounts(): Record<string, number> {
  return useSyncExternalStore(subscribePlayCounts, loadPlayCounts, loadPlayCounts);
}

function subscribeRecentPlays(listener: () => void) {
  const onStorage = (e: StorageEvent) => { if (!e.key || e.key === RECENT_PLAYS_KEY) listener(); };
  window.addEventListener(RECENT_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(RECENT_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useRecentPlays(): RecentPlayEntry[] {
  return useSyncExternalStore(subscribeRecentPlays, loadRecentPlays, loadRecentPlays);
}

/* ---------- 本地曲库持久化自定义手动顺序（对齐安卓 music.track_order） ---------- */
let cachedOrderRaw: string | null | undefined;
let cachedOrderList: string[] = [];

function readLibraryOrderRaw(): string {
  try {
    return readMusicPreference(LIBRARY_ORDER_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

export function loadLibraryOrder(): string[] {
  const raw = readLibraryOrderRaw();
  if (raw === cachedOrderRaw) return cachedOrderList;
  cachedOrderRaw = raw;
  try {
    const parsed = JSON.parse(raw);
    cachedOrderList = Array.isArray(parsed)
      ? [...new Set(parsed.filter((v): v is string => typeof v === "string" && v.trim().length > 0))]
      : [];
    return cachedOrderList;
  } catch {
    cachedOrderList = [];
    return cachedOrderList;
  }
}

export function saveLibraryOrder(ids: readonly string[]) {
  const clean = [...new Set(ids.filter(id => typeof id === "string" && id.trim().length > 0))];
  const raw = JSON.stringify(clean);
  cachedOrderRaw = raw;
  cachedOrderList = clean;
  writeMusicPreference(LIBRARY_ORDER_KEY, raw);
  window.dispatchEvent(new Event(ORDER_EVENT));
}

/** 按手动顺序排列本地曲库：未记录的新导入歌曲置顶，已有手动序条目紧随其后。 */
export function applyLibraryCustomOrder<T extends { id: string }>(tracks: readonly T[], savedOrder: readonly string[]): T[] {
  if (tracks.length <= 1 || savedOrder.length === 0) return [...tracks];
  const byId = new Map(tracks.map(t => [t.id, t]));
  const inSaved = new Set(savedOrder);
  const fresh = tracks.filter(t => !inSaved.has(t.id));
  const ordered: T[] = [];
  const emitted = new Set<string>();
  for (const id of savedOrder) {
    const hit = byId.get(id);
    if (hit && !emitted.has(id)) {
      emitted.add(id);
      ordered.push(hit);
    }
  }
  return [...fresh, ...ordered];
}

export function moveLibraryOrder(allOrderedIds: readonly string[], selectedIds: ReadonlySet<string>, direction: BatchMoveDirection): string[] {
  const next = moveSelectedIdsInOrder(allOrderedIds, selectedIds, direction);
  saveLibraryOrder(next);
  return next;
}

function subscribeLibraryOrder(listener: () => void) {
  const onStorage = (e: StorageEvent) => { if (!e.key || e.key === LIBRARY_ORDER_KEY) listener(); };
  window.addEventListener(ORDER_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(ORDER_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useLibraryOrder(): string[] {
  return useSyncExternalStore(subscribeLibraryOrder, loadLibraryOrder, loadLibraryOrder);
}
