import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { LocalPlaylist, PlaylistItem } from "../src/lib/music/playlists";
import type { Song } from "../src/lib/music/types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));
vi.mock("../src/lib/db", () => ({ isDbReady: () => true }));
vi.setConfig({ testTimeout: 20000 });

class AudioStub extends EventTarget {
  src = ""; volume = 1; currentTime = 0; duration = 120; paused = true; ended = false; error = null;
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() {}
  play = vi.fn(async () => { this.paused = false; });
  pause() { this.paused = true; }
}

const KUGOU_A = "mix_886283307_F2AFC6BB8F30D07EBD040C47FFDBA793";
const KUGOU_B = "mix_27770044_C9148675D85D3C2B306E966000BC5ABD";
const PIC_A = "https://imge.kugou.com/stdmusic/480/20260523/20260523114141377348.jpg";
const PIC_B = "https://imge.kugou.com/stdmusic/480/20250207/20250207161119832439.jpg";

const song = (id: string, name: string, pic = ""): Song => ({
  source: "kugou", id, name, artist: "曾沛慈", album: "专辑", pic, durationMs: 243000,
});
const row = (id: string, value: Song): PlaylistItem => ({ id, song: value, valid: true, reason: null });
const covers = new Map([[KUGOU_A, PIC_A], [KUGOU_B, PIC_B]]);

interface RepairCall { id: string; repairs: Array<{ songId: string; pic: string }>; requestId: string }
let playlists: LocalPlaylist[];
let rows: PlaylistItem[];
let resolved: Array<{ ids: string[]; requestId: string }>;
let repairs: RepairCall[];
let failResolve: boolean;
let resolver: ((ids: string[]) => Promise<unknown>) | null;

beforeEach(() => {
  vi.resetModules(); vi.resetAllMocks(); localStorage.clear(); vi.stubGlobal("Audio", AudioStub);
  playlists = []; rows = []; resolved = []; repairs = []; failResolve = false; resolver = null;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "playlist_list") return playlists.map(p => ({ ...p }));
    if (command === "playlist_items") return rows.map(r => ({ ...r, song: { ...r.song } }));
    if (command === "music_resolve_kugou_covers") {
      const ids = (args?.ids ?? []) as string[];
      resolved.push({ ids, requestId: String(args?.requestId ?? "") });
      if (failResolve) throw Error("[network] offline");
      if (resolver) return resolver(ids);
      return ids.map(id => ({ id, pic: covers.get(id) ?? "" })).filter(item => item.pic);
    }
    if (command === "playlist_update_artwork") {
      const list = (args?.repairs ?? []) as RepairCall["repairs"];
      repairs.push({ id: String(args?.id), repairs: list, requestId: String(args?.requestId ?? "") });
      // Simulate the real DB writeback so subsequent reads return the repaired snapshot.
      for (const repair of list) {
        rows = rows.map(r => r.song.source === "kugou" && r.song.id === repair.songId && !r.song.pic
          ? { ...r, song: { ...r.song, pic: repair.pic } } : r);
        playlists = playlists.map(p => p.artwork?.source === "kugou" && p.artwork.id === repair.songId && !p.artwork.pic
          ? { ...p, artwork: { ...p.artwork, pic: repair.pic } } : p);
      }
      return list.length;
    }
    return undefined;
  });
});
afterEach(async () => {
  cleanup();
  (await import("../src/lib/player")).player.dispose();
  vi.unstubAllGlobals();
});

const imageSources = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("img"), image => image.src);

it("auto-repairs old Kugou snapshots when a saved playlist opens and persists the covers", async () => {
  const first = song(KUGOU_A, "一样的月光 (Live)");
  const second = song(KUGOU_B, "一个人想着一个人");
  playlists = [{ id: "p", name: "酷狗歌单", track_count: 2, sources: ["kugou"], artwork: { ...first } }];
  rows = [row("i1", first), row("i2", second)];
  const { LocalPlaylists } = await import("../src/components/music/LocalPlaylists");
  const view = render(<LocalPlaylists initialPlaylist={playlists[0]} />);
  await screen.findByRole("heading", { name: "酷狗歌单" });
  await waitFor(() => expect(resolved).toHaveLength(1));
  expect(resolved[0].ids).toEqual(expect.arrayContaining([KUGOU_A, KUGOU_B]));
  expect(resolved[0].requestId).toBeTruthy();
  await waitFor(() => expect(repairs).toHaveLength(1));
  expect(repairs[0].id).toBe("p");
  expect(repairs[0].repairs).toEqual(expect.arrayContaining([
    { songId: KUGOU_A, pic: PIC_A }, { songId: KUGOU_B, pic: PIC_B },
  ]));
  expect(repairs[0].requestId).toBeTruthy();
  await waitFor(() => {
    expect(imageSources(view.container)).toContain(PIC_A);
    expect(imageSources(view.container)).toContain(PIC_B);
  });
});

it("refreshes playlist list summaries with repaired Kugou artwork without opening the playlist", async () => {
  const first = song(KUGOU_A, "一样的月光 (Live)");
  playlists = [{ id: "p", name: "酷狗歌单", track_count: 2, sources: ["kugou"], artwork: { ...first } }];
  rows = [row("i1", first)];
  const { LocalPlaylists } = await import("../src/components/music/LocalPlaylists");
  const view = render(<LocalPlaylists />);
  await screen.findByText("酷狗歌单");
  await waitFor(() => expect(resolved).toHaveLength(1));
  expect(resolved[0].ids).toEqual([KUGOU_A]);
  await waitFor(() => expect(repairs).toHaveLength(1));
  expect(repairs[0]).toMatchObject({ id: "p", repairs: [{ songId: KUGOU_A, pic: PIC_A }] });
  await waitFor(() => expect(imageSources(view.container)).toContain(PIC_A));
  expect(vi.mocked(invoke).mock.calls.some(([command]) => command === "playlist_items")).toBe(false);
});

it("resolves old Kugou artwork before quick play so the new queue and player receive covers", async () => {
  const first = song(KUGOU_A, "一样的月光 (Live)");
  const second = song(KUGOU_B, "一个人想着一个人");
  playlists = [{ id: "p", name: "酷狗歌单", track_count: 2, sources: ["kugou"] }];
  rows = [row("i1", first), row("i2", second)];
  const { LocalPlaylists } = await import("../src/components/music/LocalPlaylists");
  const { player } = await import("../src/lib/player");
  const play = vi.spyOn(player, "playPlaylist").mockResolvedValue();
  render(<LocalPlaylists />);
  await screen.findByText("酷狗歌单");
  await act(async () => {});
  expect(resolved).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "快捷播放歌单 酷狗歌单" }));
  await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
  expect(resolved[0].ids).toEqual(expect.arrayContaining([KUGOU_A, KUGOU_B]));
  const [songs, index, combined, playlistId] = play.mock.calls[0];
  expect(songs.map(item => [item.id, item.pic])).toEqual([[KUGOU_A, PIC_A], [KUGOU_B, PIC_B]]);
  expect([index, combined, playlistId]).toEqual([0, false, "p"]);
  expect(repairs).toHaveLength(1);
  expect(repairs[0].id).toBe("p");
});

it("silently continues quick play when Kugou artwork lookup fails", async () => {
  const first = song(KUGOU_A, "一样的月光 (Live)");
  playlists = [{ id: "p", name: "酷狗歌单", track_count: 1, sources: ["kugou"] }];
  rows = [row("i1", first)];
  failResolve = true;
  const { LocalPlaylists } = await import("../src/components/music/LocalPlaylists");
  const { player } = await import("../src/lib/player");
  const play = vi.spyOn(player, "playPlaylist").mockResolvedValue();
  render(<LocalPlaylists />);
  await screen.findByText("酷狗歌单");
  fireEvent.click(screen.getByRole("button", { name: "快捷播放歌单 酷狗歌单" }));
  await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
  expect(play.mock.calls[0][0]).toEqual([first]);
  expect(repairs).toHaveLength(0);
  expect(screen.queryByRole("alert")).toBeNull();
  await waitFor(() => expect(
    (screen.getByRole("button", { name: "快捷播放歌单 酷狗歌单" }) as HTMLButtonElement).disabled,
  ).toBe(false));
});

it("retries an empty cover after account changes and ignores the previous account's late reply", async () => {
  const first = song(KUGOU_A, "测试曲目");
  playlists = [{id:"p", name:"酷狗歌单", track_count:1, sources:["kugou"], artwork:first}];
  rows = [row("i1", first)];
  let release!: (value:unknown) => void;
  resolver = () => new Promise(resolve => { release = resolve; });
  const { LocalPlaylists } = await import("../src/components/music/LocalPlaylists");
  const { musicService } = await import("../src/lib/music/service");
  const { player } = await import("../src/lib/player");
  const play = vi.spyOn(player, "playPlaylist").mockResolvedValue();
  render(<LocalPlaylists />);
  await waitFor(() => expect(resolved).toHaveLength(1));
  await act(async () => {
    musicService.accountCommitted("kugou");
    release([]);
  });
  resolver = null;
  fireEvent.click(screen.getByRole("button", { name:"快捷播放歌单 酷狗歌单" }));
  await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
  expect(resolved).toHaveLength(2);
  expect(play.mock.calls[0][0][0].pic).toBe(PIC_A);
});

it("ignores late cover resolutions after unmount and never persists them", async () => {
  let finish!: (value: unknown) => void;
  resolver = () => new Promise(resolve => { finish = resolve; });
  const first = song(KUGOU_A, "一样的月光 (Live)");
  playlists = [{ id: "p", name: "酷狗歌单", track_count: 1, sources: ["kugou"], artwork: { ...first } }];
  rows = [row("i1", first)];
  const { LocalPlaylists } = await import("../src/components/music/LocalPlaylists");
  const view = render(<LocalPlaylists />);
  await screen.findByText("酷狗歌单");
  await waitFor(() => expect(resolved).toHaveLength(1));
  view.unmount();
  await act(async () => { finish([{ id: KUGOU_A, pic: PIC_A }]); await Promise.resolve(); });
  expect(repairs).toHaveLength(0);
});

it("does not query songinfo when Kugou snapshots already contain artwork", async () => {
  const first = song(KUGOU_A, "一样的月光 (Live)", PIC_A);
  playlists = [{ id: "p", name: "酷狗歌单", track_count: 1, sources: ["kugou"], artwork: { ...first } }];
  rows = [row("i1", first)];
  const { LocalPlaylists } = await import("../src/components/music/LocalPlaylists");
  const view = render(<LocalPlaylists initialPlaylist={playlists[0]} />);
  await screen.findByText("一样的月光 (Live)");
  await waitFor(() => expect(imageSources(view.container)).toContain(PIC_A));
  await act(async () => {});
  expect(resolved).toHaveLength(0);
  expect(repairs).toHaveLength(0);
});

it("normalizes Kugou artwork templates without changing trusted-host or NetEase behavior", async () => {
  const { neteaseArtworkUrl } = await import("../src/lib/music/artwork");
  expect(neteaseArtworkUrl("http://imge.kugou.com/stdmusic/%7Bsize%7D/a.jpg"))
    .toBe("https://imge.kugou.com/stdmusic/480/a.jpg");
  expect(neteaseArtworkUrl("https://c1.kgimg.com/stdmusic/{size}/a.jpg"))
    .toBe("https://c1.kgimg.com/stdmusic/480/a.jpg");
  expect(neteaseArtworkUrl("https://c1.kgimg.com/stdmusic/480/a.jpg"))
    .toBe("https://c1.kgimg.com/stdmusic/480/a.jpg");
  expect(neteaseArtworkUrl("https://p1.music.126.net/a.jpg"))
    .toBe("https://p1.music.126.net/a.jpg?param=500y500");
  expect(neteaseArtworkUrl("https://imge.kugou.com.evil.test/a.jpg"))
    .toBe("https://imge.kugou.com.evil.test/a.jpg");
});
