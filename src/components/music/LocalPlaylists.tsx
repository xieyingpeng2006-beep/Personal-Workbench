import { sortByTitle } from "../../lib/music/sort";
import { PlaylistSongPicker } from "./PlaylistSongPicker";
import { TrackArtwork } from "./TrackArtwork";
import { LocalPlaylistPage } from "./LocalPlaylistPage";
import { useEffect, useMemo, useRef, useState } from "react";
import { RequestCancelled, RequestScope } from "../../lib/requests";
import { musicContext } from "../../lib/music/context";
import {
  playlists,
  type LocalPlaylist,
  type PlaylistItem,
  type PlaylistPreview,
} from "../../lib/music/playlists";
import { player } from "../../lib/player";
import { LibraryDialog } from "./LibraryDialog";
import type { SourceId } from "../../lib/music/types";

export function LocalPlaylists({
  showToast,
  initialPlaylist,
  onOpen,
  onBack,
}: {
  showToast?: (message: string) => void;
  initialPlaylist?: LocalPlaylist;
  onOpen?: (playlist: LocalPlaylist) => void;
  onBack?: () => void;
} = {}) {
  const [adding, setAdding] = useState(false);
  const [descending, setDescending] = useState(false);
  const [list, setList] = useState<LocalPlaylist[]>([]),
    [selected, setSelected] = useState<LocalPlaylist | null>(
      initialPlaylist ?? null,
    ),
    [items, setItems] = useState<PlaylistItem[]>([]);
  const [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [edit, setEdit] = useState<{ id: string | null; name: string } | null>(
      null,
    ),
    [deleting, setDeleting] = useState(false),
    [preview, setPreview] = useState<PlaylistPreview | null>(null),
    [importName, setImportName] = useState("");
  const guard = useRef(false),
    mounted = useRef(false),
    scope = useRef(new RequestScope()),
    draft = useRef<string | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const read = async (target: LocalPlaylist | null = selectedRef.current) => {
    const id = scope.current.start();
    const ctx = musicContext(scope.current, id);
    setLoading(true);
    try {
      const result = await playlists.list(ctx);
      const rows = target ? await playlists.items(target.id, ctx) : [];
      if (mounted.current && scope.current.isCurrent(id)) {
        const next = target
          ? (result.find((p) => p.id === target.id) ?? null)
          : null;
        setList(result);
        setItems(rows);
        setSelected(onOpen ? null : next);
        if (next && onOpen) onOpen(next);
        else if (initialPlaylist && !next) onBack?.();
      }
    } catch (cause) {
      if (
        mounted.current &&
        scope.current.isCurrent(id) &&
        !(cause instanceof RequestCancelled)
      )
        setError(String(cause));
    } finally {
      if (mounted.current && scope.current.isCurrent(id)) setLoading(false);
    }
  };
  useEffect(() => {
    mounted.current = true;
    void read(initialPlaylist ?? null);
    const changed = () => {
      if (!guard.current) void read();
    };
    window.addEventListener("wb-playlists-changed", changed);
    return () => {
      mounted.current = false;
      scope.current.cancel();
      window.removeEventListener("wb-playlists-changed", changed);
      if (draft.current) void playlists.discard(draft.current).catch(() => {});
    };
  }, []);
  const run = async (task: () => Promise<void>) => {
    if (guard.current) return;
    guard.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    scope.current.cancel();
    try {
      await task();
    } catch (cause) {
      if (mounted.current) {
        setError(String(cause));
        showToast?.(String(cause));
      }
    } finally {
      guard.current = false;
      if (mounted.current) {
        setBusy(false);
        setLoading(false);
      }
    }
  };
  const choose = (p: LocalPlaylist | null) => {
    if (guard.current) return;
    if (p && onOpen) {
      onOpen(p);
      return;
    }
    if (!p && onBack) {
      onBack();
      return;
    }
    setSelected(p);
    setItems([]);
    setError("");
    void read(p);
  };
  const closePreview = () => {
    if (guard.current) return;
    const token = draft.current;
    draft.current = null;
    setPreview(null);
    if (token) void playlists.discard(token).catch(() => {});
  };
  const pick = (folder = false) =>
    run(async () => {
      const value = await playlists.pick(folder);
      if (!value) return;
      if (!mounted.current) {
        void playlists.discard(value.token);
        return;
      }
      if (draft.current) await playlists.discard(draft.current);
      draft.current = value.token;
      setPreview(value);
      setImportName(value.name);
    });
  const importPreview = () =>
    run(async () => {
      if (!preview) return;
      const token = preview.token;
      try {
        const result = await playlists.commit(
          token,
          selected?.id ?? null,
          selected ? null : importName,
        );
        if (!result.persisted) throw Error("后端未确认导入提交");
        draft.current = null;
        if (mounted.current) {
          setPreview(null);
          setNotice(
            `导入完成：新增 ${result.added} 首，重复 ${result.duplicates} 首，跳过失效 ${result.skipped} 首`,
          );
          await read(
            selected ?? {
              id: result.id,
              name: importName,
              track_count: result.added,
            },
          );
        }
      } catch (cause) {
        draft.current = null;
        if (mounted.current) setPreview(null);
        throw Error(
          `导入失败，原歌单保持不变。请重新选择文件：${String(cause)}`,
        );
      }
    });
  const sortedItems = useMemo(
    () => sortByTitle(items, (item) => item.song.name, descending),
    [items, descending],
  );
  const play = (item?: PlaylistItem) => {
    if (loading || busy) return;
    const first = item ?? sortedItems.find((i) => i.valid);
    if (!first?.valid) return;
    const source = first.song.source as SourceId;
    const songs = sortedItems
      .filter((i) => i.valid && i.song.source === source)
      .map((i) => i.song);
    const index = songs.findIndex((song) => song.id === first.song.id);
    void player.setQueue(songs, index);
    const skipped = items.filter((i) => !i.valid).length;
    setNotice(
      `播放${source === "local" ? "本地" : source === "kugou" ? "酷狗" : source === "qqmusic" ? "QQ音乐" : "网易云"} ${songs.length} 首${skipped ? `，跳过失效 ${skipped} 首` : ""}；其他音源队列保留`,
    );
  };
  const management = (
    <>
      <button disabled={busy} onClick={() => setEdit({ id: null, name: "" })}>
        新建歌单
      </button>
      <button disabled={busy} onClick={() => void pick()}>
        导入 M3U
      </button>
      <button disabled={busy} onClick={() => void pick(true)}>
        从文件夹导入 M3U
      </button>
      <button
        disabled={busy}
        onClick={() => {
          setError("");
          void read();
        }}
      >
        刷新
      </button>
      {selected && (
        <>
          <button
            disabled={busy}
            onClick={() => setEdit({ id: selected.id, name: selected.name })}
          >
            重命名
          </button>
          <button disabled={busy} onClick={() => setDeleting(true)}>
            删除歌单
          </button>
          {(["m3u8", "m3u"] as const).map((format) => (
            <button
              key={format}
              disabled={busy || loading || !items.some((i) => i.valid)}
              onClick={() =>
                void run(async () => {
                  const result = await playlists.export(selected.id, format);
                  if (mounted.current && result)
                    setNotice(
                      `已导出 ${result.written} 首，跳过失效 ${result.skipped} 首`,
                    );
                })
              }
            >
              导出 .{format}
            </button>
          ))}
        </>
      )}
    </>
  );
  return (
    <>
      {selected ? (
        <LocalPlaylistPage
          playlist={selected}
          items={sortedItems}
          loading={loading}
          busy={busy}
          error={error}
          notice={notice}
          descending={descending}
          actions={management}
          onBack={() => choose(null)}
          onAdd={() => setAdding(true)}
          onPlay={play}
          onSort={() => setDescending(!descending)}
          onRemove={(item) =>
            void run(async () => {
              await playlists.remove(selected.id, item.id);
              if (mounted.current) await read();
            })
          }
        />
      ) : (
        <div className="mp-local-playlists" aria-busy={busy || loading}>
          <div className="mp-playlist-actions">{management}</div>
          {error && (
            <div className="mp-error" role="alert">
              {error}
            </div>
          )}
          {notice && (
            <p role="status" className="mp-lyric-hint">
              {notice}
            </p>
          )}
          {loading && <p role="status">读取歌单中…</p>}
          <div className="mp-playlist-items">
            {list.map((p) => (
              <button
                className="mp-playlist-summary"
                disabled={busy}
                key={p.id}
                onClick={() => choose(p)}
              >
                <TrackArtwork song={p.artwork ?? undefined} />
                <strong>{p.name}</strong>
                <span>{p.track_count} 首</span>
              </button>
            ))}
            {!loading && !list.length && (
              <p>暂无本地歌单，创建一个或导入 M3U。</p>
            )}
          </div>
        </div>
      )}
      {adding && selected && (
        <PlaylistSongPicker
          id={selected.id}
          onClose={() => setAdding(false)}
          onAdded={(count) => {
            setAdding(false);
            setNotice(`已添加 ${count} 首歌曲`);
            void read();
          }}
        />
      )}
      {edit && (
        <LibraryDialog
          title={edit.id ? "重命名歌单" : "新建歌单"}
          locked={busy}
          onClose={() => setEdit(null)}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                const id = await playlists.save(edit.id, edit.name);
                if (mounted.current) {
                  setEdit(null);
                  await read(
                    edit.id
                      ? {
                          id,
                          name: edit.name,
                          track_count: selected?.track_count ?? 0,
                        }
                      : null,
                  );
                }
              });
            }}
          >
            <input
              className="input"
              aria-label="歌单名称"
              maxLength={100}
              value={edit.name}
              disabled={busy}
              onChange={(event) =>
                setEdit({ ...edit, name: event.target.value })
              }
            />
            {error && (
              <div className="mp-error" role="alert">
                {error}
              </div>
            )}
            <div className="modal-actions">
              <button
                type="button"
                disabled={busy}
                className="btn btn-soft"
                onClick={() => setEdit(null)}
              >
                取消
              </button>
              <button
                className="btn btn-primary"
                disabled={busy || !edit.name.trim()}
              >
                保存
              </button>
            </div>
          </form>
        </LibraryDialog>
      )}
      {deleting && selected && (
        <LibraryDialog
          title="删除歌单"
          locked={busy}
          onClose={() => setDeleting(false)}
        >
          <p>删除“{selected.name}”及其歌单记录，硬盘音乐文件保留。</p>
          {error && (
            <div className="mp-error" role="alert">
              {error}
            </div>
          )}
          <div className="modal-actions">
            <button
              className="btn btn-soft"
              disabled={busy}
              onClick={() => setDeleting(false)}
            >
              取消
            </button>
            <button
              className="btn btn-primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await playlists.delete(selected.id);
                  if (mounted.current) {
                    setDeleting(false);
                    setSelected(null);
                    await read(null);
                  }
                })
              }
            >
              确认删除
            </button>
          </div>
        </LibraryDialog>
      )}
      {preview && (
        <LibraryDialog
          title="M3U 导入预览"
          locked={busy}
          onClose={closePreview}
        >
          <p>
            {selected ? `追加到：${selected.name}` : "创建新歌单"} · 有效{" "}
            {preview.valid_count} 首 · 失效 {preview.invalid_count} 首
          </p>
          {!selected && (
            <input
              className="input"
              aria-label="导入歌单名称"
              maxLength={100}
              disabled={busy}
              value={importName}
              onChange={(event) => setImportName(event.target.value)}
            />
          )}
          <div className="mp-lyric-preview">
            {preview.issues.map((issue, i) => (
              <div key={i}>{issue}</div>
            ))}
          </div>
          <p>只匹配已有曲库和支持的在线歌曲链接；失效项会跳过。</p>
          <div className="modal-actions">
            <button
              className="btn btn-soft"
              disabled={busy}
              onClick={closePreview}
            >
              取消
            </button>
            <button
              className="btn btn-primary"
              disabled={
                busy ||
                !preview.valid_count ||
                (!selected && !importName.trim())
              }
              onClick={() => void importPreview()}
            >
              确认导入
            </button>
          </div>
        </LibraryDialog>
      )}
    </>
  );
}
