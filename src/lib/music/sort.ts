import { readMusicPreference, writeMusicPreference } from "./storage";
const titleCollator = new Intl.Collator("zh-CN-u-co-pinyin", { numeric: true, sensitivity: "base" });

export type MusicSortMode =
  | "default"
  | "added-desc"
  | "added-asc"
  | "title-asc"
  | "title-desc"
  | "artist-asc"
  | "duration-desc"
  | "duration-asc"
  | "most-played"
  | "least-played";

export type BatchMoveDirection = "top" | "up" | "down" | "bottom";

export interface MusicSortOption {
  value: MusicSortMode;
  label: string;
  shortLabel: string;
  icon: string;
  isDefault?: boolean;
}

/** 酷狗风格本地曲库/本地歌单/综合歌单 7 项排序（对齐安卓 PlaylistSortMode）。 */
export const MUSIC_SORT_OPTIONS: MusicSortOption[] = [
  { value: "default", label: "手动排序", shortLabel: "手动序", icon: "list-ordered", isDefault: true },
  { value: "added-desc", label: "按添加时间（新→旧）", shortLabel: "新→旧", icon: "arrow-down" },
  { value: "added-asc", label: "按添加时间（旧→新）", shortLabel: "旧→新", icon: "arrow-up" },
  { value: "title-asc", label: "按歌名（A→Z）", shortLabel: "歌名", icon: "arrow-up-down" },
  { value: "artist-asc", label: "按歌手（A→Z）", shortLabel: "歌手", icon: "smile" },
  { value: "most-played", label: "按播放次数（高→低）", shortLabel: "常听", icon: "chart" },
  { value: "least-played", label: "按播放次数（低→高）", shortLabel: "少听", icon: "sliders" },
];

/** 在线歌单只读 6 项排序（对齐安卓 PlaylistSortMode.onlineEntries）。 */
export const ONLINE_SORT_OPTIONS: MusicSortOption[] = [
  { value: "default", label: "平台默认排序", shortLabel: "默认", icon: "list-ordered", isDefault: true },
  { value: "added-asc", label: "倒序显示", shortLabel: "倒序", icon: "arrow-up" },
  { value: "title-asc", label: "按歌名（A→Z）", shortLabel: "歌名", icon: "arrow-up-down" },
  { value: "artist-asc", label: "按歌手（A→Z）", shortLabel: "歌手", icon: "smile" },
  { value: "most-played", label: "按播放次数（高→低）", shortLabel: "常听", icon: "chart" },
  { value: "least-played", label: "按播放次数（低→高）", shortLabel: "少听", icon: "sliders" },
];

const SORT_PREF_PREFIX = "wb_music_sort_mode_v1:";

export function loadSortMode(scopeKey: string, fallback: MusicSortMode = "default"): MusicSortMode {
  try {
    const raw = readMusicPreference(SORT_PREF_PREFIX + scopeKey);
    if (!raw) return fallback;
    const allowed: readonly MusicSortMode[] = [
      "default", "added-desc", "added-asc", "title-asc", "title-desc",
      "artist-asc", "duration-desc", "duration-asc", "most-played", "least-played",
    ];
    return allowed.includes(raw as MusicSortMode) ? (raw as MusicSortMode) : fallback;
  } catch {
    return fallback;
  }
}

export function saveSortMode(scopeKey: string, mode: MusicSortMode) {
  writeMusicPreference(SORT_PREF_PREFIX + scopeKey, mode);
}

export function sortOptionFor(mode: MusicSortMode, readOnlyOnline = false): MusicSortOption {
  const list = readOnlyOnline ? ONLINE_SORT_OPTIONS : MUSIC_SORT_OPTIONS;
  const hit = list.find(item => item.value === mode);
  if (hit) return hit;
  if (mode === "title-desc") return { value: "title-desc", label: "按歌名（Z→A）", shortLabel: "歌名 Z→A", icon: "arrow-up-down" };
  return list[0];
}

export function sortByTitle<T>(items: readonly T[], title: (item: T) => string, descending = false): T[] {
  return [...items].sort((a, b) => titleCollator.compare(title(a).trim(), title(b).trim()) * (descending ? -1 : 1));
}

export function sortMusicItems<T>(
  items: readonly T[],
  mode: MusicSortMode,
  accessors: {
    title: (item: T) => string;
    artist: (item: T) => string;
    durationMs: (item: T) => number;
    playCount?: (item: T) => number;
    addedAt?: (item: T) => number;
    readOnlyOnline?: boolean;
  },
): T[] {
  if (items.length <= 1 || mode === "default") return [...items];
  if (accessors.readOnlyOnline && mode === "added-asc") return [...items].reverse();
  const indexed = items.map((value, index) => ({ value, index }));
  switch (mode) {
    case "added-desc":
      return indexed.sort((a, b) => {
        const ta = accessors.addedAt?.(a.value) ?? 0;
        const tb = accessors.addedAt?.(b.value) ?? 0;
        return ta !== tb ? tb - ta : a.index - b.index;
      }).map(entry => entry.value);
    case "added-asc":
      return indexed.sort((a, b) => {
        const ta = accessors.addedAt?.(a.value) ?? 0;
        const tb = accessors.addedAt?.(b.value) ?? 0;
        if (ta === 0 && tb === 0) return b.index - a.index;
        return ta !== tb ? ta - tb : b.index - a.index;
      }).map(entry => entry.value);
    case "title-asc":
      return indexed.sort((a, b) => {
        const diff = titleCollator.compare(accessors.title(a.value).trim(), accessors.title(b.value).trim());
        if (diff !== 0) return diff;
        const artistDiff = titleCollator.compare(accessors.artist(a.value).trim(), accessors.artist(b.value).trim());
        return artistDiff !== 0 ? artistDiff : a.index - b.index;
      }).map(entry => entry.value);
    case "title-desc":
      return indexed.sort((a, b) => {
        const diff = titleCollator.compare(accessors.title(b.value).trim(), accessors.title(a.value).trim());
        return diff !== 0 ? diff : a.index - b.index;
      }).map(entry => entry.value);
    case "artist-asc":
      return indexed.sort((a, b) => {
        const aa = accessors.artist(a.value).trim() || "\uFFFF";
        const ab = accessors.artist(b.value).trim() || "\uFFFF";
        const diff = titleCollator.compare(aa, ab);
        if (diff !== 0) return diff;
        const titleDiff = titleCollator.compare(accessors.title(a.value).trim(), accessors.title(b.value).trim());
        return titleDiff !== 0 ? titleDiff : a.index - b.index;
      }).map(entry => entry.value);
    case "duration-desc":
      return indexed.sort((a, b) => ((accessors.durationMs(b.value) || 0) - (accessors.durationMs(a.value) || 0)) || (a.index - b.index)).map(entry => entry.value);
    case "duration-asc":
      return indexed.sort((a, b) => ((accessors.durationMs(a.value) || 0) - (accessors.durationMs(b.value) || 0)) || (a.index - b.index)).map(entry => entry.value);
    case "most-played":
      return indexed.sort((a, b) => {
        const diff = (accessors.playCount?.(b.value) ?? 0) - (accessors.playCount?.(a.value) ?? 0);
        return diff !== 0 ? diff : a.index - b.index;
      }).map(entry => entry.value);
    case "least-played":
      return indexed.sort((a, b) => {
        const diff = (accessors.playCount?.(a.value) ?? 0) - (accessors.playCount?.(b.value) ?? 0);
        return diff !== 0 ? diff : a.index - b.index;
      }).map(entry => entry.value);
  }
}

export function reorderArray<T>(list: readonly T[], fromIndex: number, toIndex: number): T[] {
  if (fromIndex < 0 || fromIndex >= list.length || toIndex < 0 || toIndex >= list.length || fromIndex === toIndex) {
    return [...list];
  }
  const next = [...list];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

/**
 * 批量 + 手动排序拖拽：把被拖条目所在的选中集合作为一个连续块移动到落点。
 *
 * 落点语义与单条 {@link reorderArray} 一致：
 * - 向上拖（fromIndex > toIndex）：整组插到目标行原位置之前；
 * - 向下拖（fromIndex < toIndex）：整组插到目标行原位置之后；
 * - 组内保持原相对顺序，未选条目之间的相对顺序不变。
 *
 * 仅当被拖条目在有效选中集合内且有效选中条目 > 1 时才整组移动；
 * 拖动未选行、只选 1 首、选中含不存在或重复 id（按 id 去重并忽略不存在项）、
 * 索引无效或 fromIndex === toIndex 时，退回单条 `reorderArray`（或返回原顺序副本）。
 * 落点若本身是选中行：向上收敛到该行原位置之前、向下收敛到该行原位置之后；
 * 若整组原本已连续且落点在组内，则顺序保持不变。
 */
export function moveSelectedGroupInOrder(
  orderedIds: readonly string[],
  selectedIds: ReadonlySet<string> | readonly string[],
  fromIndex: number,
  toIndex: number,
): string[] {
  const total = orderedIds.length;
  if (fromIndex === toIndex || fromIndex < 0 || fromIndex >= total || toIndex < 0 || toIndex >= total) {
    return [...orderedIds];
  }
  const selected = selectedIds instanceof Set ? selectedIds : new Set(selectedIds);
  const validSelected = new Set(orderedIds.filter(id => selected.has(id)));
  if (validSelected.size <= 1 || !validSelected.has(orderedIds[fromIndex])) {
    return reorderArray(orderedIds, fromIndex, toIndex);
  }
  const block = orderedIds.filter(id => validSelected.has(id));
  const rest = orderedIds.filter(id => !validSelected.has(id));
  // 整组插入未选条目序列的槽位：
  // 向上拖 = 目标行原位置之前的未选条目数；向下拖 = 目标行原位置（若目标未选）及之前的未选条目数。
  let insertAt = 0;
  for (let index = 0; index < toIndex; index++) {
    if (!validSelected.has(orderedIds[index])) insertAt++;
  }
  if (fromIndex < toIndex && !validSelected.has(orderedIds[toIndex])) insertAt++;
  return [...rest.slice(0, insertAt), ...block, ...rest.slice(insertAt)];
}

/** 批量移动选中 ID（对齐安卓 moveSelectedIdsInOrder：置顶 / 上移 / 下移 / 置底）。 */
export function moveSelectedIdsInOrder(
  orderedIds: readonly string[],
  selectedIds: ReadonlySet<string>,
  direction: BatchMoveDirection,
): string[] {
  if (orderedIds.length <= 1 || selectedIds.size === 0) return [...orderedIds];
  const next = [...orderedIds];
  switch (direction) {
    case "top": {
      const picked = next.filter(id => selectedIds.has(id));
      const rest = next.filter(id => !selectedIds.has(id));
      return [...picked, ...rest];
    }
    case "bottom": {
      const picked = next.filter(id => selectedIds.has(id));
      const rest = next.filter(id => !selectedIds.has(id));
      return [...rest, ...picked];
    }
    case "up": {
      for (let i = 1; i < next.length; i++) {
        if (selectedIds.has(next[i]) && !selectedIds.has(next[i - 1])) {
          [next[i - 1], next[i]] = [next[i], next[i - 1]];
        }
      }
      return next;
    }
    case "down": {
      for (let i = next.length - 2; i >= 0; i--) {
        if (selectedIds.has(next[i]) && !selectedIds.has(next[i + 1])) {
          [next[i], next[i + 1]] = [next[i + 1], next[i]];
        }
      }
      return next;
    }
  }
}
