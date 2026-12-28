import { act,cleanup,fireEvent,render,screen,within } from "@testing-library/react";
import { afterEach,beforeEach,expect,it,vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { LocalPlaylist,PlaylistItem } from "../src/lib/music/playlists";
vi.mock("@tauri-apps/api/core",()=>({invoke:vi.fn(),isTauri:()=>false}));
vi.mock("../src/lib/db",()=>({isDbReady:()=>true}));
// 多文件并行/冷启动时首个用例会超过 5s 默认预算；断言不变，仅放宽超时避免偶发假失败。
vi.setConfig({ testTimeout: 20000 });
class AudioStub extends EventTarget {src="";volume=1;currentTime=0;duration=120;paused=true;ended=false;error=null;removeAttribute(){this.src="";}load(){}play=vi.fn(async()=>{this.paused=false;});pause(){this.paused=true;}}
let list:LocalPlaylist[],rows:PlaylistItem[],failure:string;
const song={id:"123",source:"netease",name:"在线歌",artist:"歌手",album:"专辑",pic:"",durationMs:120000};
beforeEach(()=>{
 vi.resetModules();vi.resetAllMocks();vi.stubGlobal("Audio",AudioStub);localStorage.clear();failure="";
 list=[{id:"p",name:"已有歌单",track_count:3}];rows=[{id:"i1",song,valid:true,reason:null},{id:"i2",song:{...song,id:"456",source:"local",name:"失效歌"},valid:false,reason:"失效：文件缺失"},{id:"i3",song:{...song,id:"789",source:"local",name:"本地歌"},valid:true,reason:null}];
 vi.mocked(invoke).mockImplementation(async(command,args)=>{
  if(command===failure)throw Error("disk full");
  if(command==="playlist_list")return [...list];if(command==="playlist_items")return [...rows];
  if(command==="playlist_save"){const id=String(args?.id||"created");list=list.filter(p=>p.id!==id).concat({id,name:String(args?.name),track_count:0});return id;}
  if(command==="playlist_delete"){list=[];return;}
  if(command==="playlist_remove"){rows=rows.filter(i=>i.id!==args?.itemId);return;}
  if(command==="playlist_pick_import")return {token:"draft",name:"导入歌单",valid_count:2,invalid_count:1,issues:["第 4 行：失效，文件缺失"]};
  if(command==="playlist_commit_import"||command==="playlist_add")return {id:"p",added:1,duplicates:1,skipped:1,persisted:true};
  if(command==="playlist_export")return {written:2,skipped:1};
  return false;
 });
});
afterEach(async()=>{cleanup();(await import("../src/lib/player")).player.dispose();vi.unstubAllGlobals();});
async function setup(){const {LocalPlaylists}=await import("../src/components/music/LocalPlaylists");render(<LocalPlaylists/>);await screen.findByText("已有歌单");}
async function select(){await setup();fireEvent.click(screen.getByText("已有歌单"));await screen.findByText("失效歌");}
it("creates and renames only after confirmed database success",async()=>{
 await setup();fireEvent.click(screen.getByText("新建歌单"));fireEvent.change(screen.getByLabelText("歌单名称"),{target:{value:"新建"}});fireEvent.click(screen.getByText("保存"));await screen.findByText("新建");
 fireEvent.click(screen.getByText("已有歌单"));await screen.findByText("失效歌");fireEvent.click(screen.getByText("重命名"));fireEvent.change(screen.getByLabelText("歌单名称"),{target:{value:"改名"}});fireEvent.click(screen.getByText("保存"));await screen.findByRole("heading",{name:"改名"});
 expect(invoke).toHaveBeenCalledWith("playlist_save",{id:"p",name:"改名"});
 fireEvent.click(screen.getByText("新建歌单"));fireEvent.change(screen.getByLabelText("歌单名称"),{target:{value:"从详情新建"}});fireEvent.click(screen.getByText("保存"));await screen.findByText("从详情新建");expect(screen.queryByRole("heading",{name:"改名"})).toBeNull();
});
it("failed save keeps the name, modal and previous playlist",async()=>{
 await setup();failure="playlist_save";fireEvent.click(screen.getByText("新建歌单"));fireEvent.change(screen.getByLabelText("歌单名称"),{target:{value:"保留名称"}});fireEvent.click(screen.getByText("保存"));
 await vi.waitFor(()=>expect(screen.getAllByRole("alert").length).toBeGreaterThan(0));expect((screen.getByLabelText("歌单名称") as HTMLInputElement).value).toBe("保留名称");expect(list).toHaveLength(1);
});
it("deletion needs an explicit selection and failure keeps the old playlist",async()=>{
 await select();failure="playlist_delete";fireEvent.click(screen.getByText("删除歌单"));expect(list).toHaveLength(1);fireEvent.click(screen.getByText("确认删除"));await vi.waitFor(()=>expect(screen.getAllByRole("alert").length).toBeGreaterThan(0));expect(list).toHaveLength(1);
 failure="";fireEvent.click(screen.getByText("确认删除"));await screen.findByText("暂无本地歌单，创建一个或导入 M3U。");
});
it("plays valid songs across sources in the saved order and keeps existing queues",async()=>{
 await select();const {player}=await import("../src/lib/player");const audio=player.audio,queue=player.queueFor("local");const set=vi.spyOn(player,"playPlaylist").mockResolvedValue();
 fireEvent.click(screen.getByRole("button",{name:"播放全部"}));expect(set).toHaveBeenCalledWith([song,rows[2].song],0,false,"p");fireEvent.click(screen.getByText("在线歌"));expect(set).toHaveBeenLastCalledWith([song,rows[2].song],0,false,"p");expect(player.audio).toBe(audio);expect(player.queueFor("local")).toBe(queue);expect((screen.getByText("失效歌").closest("button") as HTMLButtonElement).disabled).toBe(true);
});
it("M3U picker previews invalid rows before an atomic import and reports skipped/duplicate counts",async()=>{
 await select();fireEvent.click(screen.getByText("导入 M3U"));await screen.findByRole("dialog",{name:"M3U 导入预览"});expect(screen.getByText("第 4 行：失效，文件缺失")).toBeTruthy();expect(vi.mocked(invoke).mock.calls.some(([c])=>c==="playlist_commit_import")).toBe(false);
 fireEvent.click(screen.getByText("确认导入"));await screen.findByText("导入完成：新增 1 首，重复 1 首，跳过失效 1 首");expect(invoke).toHaveBeenCalledWith("playlist_commit_import",{token:"draft",id:"p",name:null});
});
it("failed import keeps existing items, shows failure and requires a fresh preview",async()=>{
 await select();failure="playlist_commit_import";fireEvent.click(screen.getByText("导入 M3U"));await screen.findByText("确认导入");fireEvent.click(screen.getByText("确认导入"));await screen.findByRole("alert");expect(screen.getByText("失效歌")).toBeTruthy();expect(screen.queryByRole("dialog")).toBeNull();expect(screen.queryByText(/导入完成：/)).toBeNull();
});
it("cancelled preview is discarded and both export formats remain available",async()=>{
 await select();fireEvent.click(screen.getByText("导入 M3U"));const modal=await screen.findByRole("dialog");fireEvent.click(within(modal).getByText("取消"));expect(invoke).toHaveBeenCalledWith("playlist_discard_import",{token:"draft"});
 fireEvent.click(screen.getByText("导出 .m3u8"));await screen.findByText("已导出 2 首，跳过失效 1 首");expect(invoke).toHaveBeenCalledWith("playlist_export",{id:"p",format:"m3u8"});
});
it("right-click adding creates a playlist and song in one commit without starting playback",async()=>{
 const {PlaylistContextMenu}=await import("../src/components/music/PlaylistContextMenu");const {requestAddToPlaylist}=await import("../src/lib/music/playlists");const {player}=await import("../src/lib/player");const set=vi.spyOn(player,"setQueue");render(<><div onContextMenu={e=>requestAddToPlaylist(e,song)}>歌曲行</div><PlaylistContextMenu/></>);
 fireEvent.contextMenu(screen.getByText("歌曲行"),{clientX:100,clientY:100});fireEvent.click(screen.getByRole("menuitem",{name:"添加到歌单"}));await screen.findByRole("option",{name:"已有歌单"});fireEvent.change(screen.getByLabelText("新歌单名称"),{target:{value:"右键新建"}});fireEvent.click(screen.getByText("添加"));await vi.waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());expect(invoke).toHaveBeenCalledWith("playlist_add",{id:null,songs:[song],name:"右键新建",combined:true});expect(set).not.toHaveBeenCalled();
});
it("late playlist-item responses cannot replace a newer selected playlist",async()=>{
 const previous=vi.mocked(invoke).getMockImplementation()!;let resolve!:(value:unknown)=>void;list.push({id:"second",name:"第二歌单",track_count:0});
 vi.mocked(invoke).mockImplementation((command,args)=>command==="playlist_items"&&args?.id==="p"?new Promise(yes=>{resolve=yes;}):command==="playlist_items"?Promise.resolve([]):previous(command,args));
 await setup();fireEvent.click(screen.getByText("已有歌单"));await vi.waitFor(()=>expect(resolve).toBeTypeOf("function"));fireEvent.click(screen.getByText("← 返回我的歌单"));await screen.findByText("第二歌单");fireEvent.click(screen.getByText("第二歌单"));await screen.findByText("歌单还是空的，可点击“添加歌曲”或右键歌曲添加。");await act(async()=>resolve(rows));expect(screen.queryByText("失效歌")).toBeNull();expect(screen.getByRole("heading",{name:"第二歌单"})).toBeTruthy();
});

it("opens local details in the main player, returns to the local tab, and preserves Audio and online pages",async()=>{
 const {MusicPlayer}=await import("../src/components/MusicPlayer");const {player}=await import("../src/lib/player");const audio=player.audio,set=vi.spyOn(player,"setQueue");
 render(<MusicPlayer open onClose={()=>{}}/>);
 fireEvent.click(screen.getByRole("button",{name:"我的歌单",exact:true}));fireEvent.click(await screen.findByText("已有歌单"));
 const page=await screen.findByRole("region",{name:"本地歌单详情"});await within(page).findByText("失效歌");
 expect(screen.queryByRole("dialog",{name:"我的歌单"})).toBeNull();expect(page.parentElement?.classList.contains("mp-mask")).toBe(true);
 expect(within(page).getByText("本地歌单 - 已有歌单")).toBeTruthy();expect(within(page).getAllByRole("columnheader").map(n=>n.textContent)).toEqual(["#","歌曲","歌手","专辑","时长","操作"]);
 expect(set).not.toHaveBeenCalled();expect(player.audio).toBe(audio);
 fireEvent.click(within(page).getByRole("button",{name:"← 返回我的歌单"}));
 expect((await screen.findByRole("tab",{name:"本地歌单",exact:true})).getAttribute("aria-selected")).toBe("true");
 fireEvent.click(screen.getByText("导入 M3U"));await screen.findByRole("dialog",{name:"M3U 导入预览"});fireEvent.click(screen.getByText("确认导入"));
 const importedPage=await screen.findByRole("region",{name:"本地歌单详情"});expect(importedPage.parentElement?.classList.contains("mp-mask")).toBe(true);expect(screen.queryByRole("dialog",{name:"我的歌单"})).toBeNull();
 fireEvent.click(screen.getByRole("button",{name:"QQ音乐",exact:true}));expect(screen.queryByRole("region",{name:"本地歌单详情"})).toBeNull();expect(player.audio).toBe(audio);
});

it("adds from the new detail button only after storage succeeds and refreshes the table",async()=>{
 const previous=vi.mocked(invoke).getMockImplementation()!;
 vi.mocked(invoke).mockImplementation(async(command,args)=>{
  if(command==="library_list")return{roots:[],tracks:[{id:"new-local",title:"新加入的歌曲",artists:["歌手"],album:"新专辑",duration_ms:180000,availability:"available",canonical_path:"D:/Music/new.mp3",lyric_path:null}]};
  if(command==="playlist_add"&&failure!==command){const added=(args?.songs as typeof song[])[0];rows.push({id:"new-item",song:added,valid:true,reason:null});list[0].track_count=rows.length;return{id:"p",added:1,duplicates:0,skipped:0,persisted:true};}
  return previous(command,args);
 });
 await select();fireEvent.click(screen.getByRole("button",{name:"添加歌曲",exact:true}));
 const modal=await screen.findByRole("dialog",{name:"添加歌曲"});fireEvent.click(await within(modal).findByRole("checkbox",{name:/新加入的歌曲/}));failure="playlist_add";
 fireEvent.click(within(modal).getByRole("button",{name:"加入歌单"}));await within(modal).findByRole("alert");expect(rows).toHaveLength(3);expect(screen.getByRole("dialog",{name:"添加歌曲"})).toBeTruthy();
 failure="";fireEvent.click(within(modal).getByRole("button",{name:"加入歌单"}));await screen.findByRole("button",{name:"播放 新加入的歌曲"});expect(screen.queryByRole("dialog",{name:"添加歌曲"})).toBeNull();expect(screen.getByText("4 首")).toBeTruthy();
});

it("shows independent combined playlists without querying platform playlists", async () => {
  const { PlatformPlaylists } = await import("../src/components/music/PlatformPlaylists");
  const onOpen = vi.fn(), onOpenLocal = vi.fn();
  list.push({ id: "mine", name: "我创建的综合歌单", track_count: 4, combined: true });
  render(<PlatformPlaylists onOpen={onOpen} onOpenLocal={onOpenLocal} />);
  await screen.findByText("已有歌单");
  fireEvent.click(screen.getByRole("tab", { name: "综合歌单" }));
  const mine = await screen.findByRole("button", { name: /^我创建的综合歌单/ });
  expect(screen.queryByText("已有歌单")).toBeNull();
  expect(vi.mocked(invoke).mock.calls.some(([name]) => name.endsWith("_my_playlists"))).toBe(false);
  fireEvent.click(mine);
  expect(onOpenLocal).toHaveBeenCalledWith(list[1]);
  expect(onOpen).not.toHaveBeenCalled();
});

it("batch edits a saved combined list and plays the order returned by storage", async () => {
  const { LocalPlaylists } = await import("../src/components/music/LocalPlaylists");
  const { player } = await import("../src/lib/player");
  const play = vi.spyOn(player, "playPlaylist").mockResolvedValue();
  const oldInvoke = vi.mocked(invoke).getMockImplementation()!;
  const combined = { id: "mixed", name: "综合收藏", track_count: 3, combined: true };
  list.push(combined);
  const qq = { ...song, source: "qqmusic", name: "QQ歌曲" };
  rows[1] = { id: "i2", song: qq, valid: true, reason: null };
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "playlist_move") { rows = [rows[1], rows[2], rows[0]]; return null; }
    if (command === "playlist_remove_many") {
      const ids = args?.itemIds as string[];
      rows = rows.filter(row => !ids.includes(row.id));
      return ids.length;
    }
    return oldInvoke(command, args);
  });
  render(<LocalPlaylists initialPlaylist={combined} />);
  await screen.findByRole("button", { name: "播放 QQ歌曲" });
  fireEvent.click(screen.getByRole("button", { name: "批量操作" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 QQ歌曲" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 本地歌" }));
  fireEvent.click(screen.getByRole("button", { name: "批量上移" }));
  await vi.waitFor(() => expect((screen.getByRole("button", { name: "播放全部" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "播放全部" }));
  expect(play).toHaveBeenCalledWith(rows.map(row => row.song), 0, true, "mixed");
  expect(vi.mocked(invoke)).toHaveBeenCalledWith("playlist_move", { id: "mixed", itemIds: ["i2", "i3"], up: true });
  fireEvent.click(screen.getByRole("button", { name: "批量移出" }));
  fireEvent.click(screen.getByRole("button", { name: "确认移出" }));
  await screen.findByText("已移出 2 首");
  expect(screen.queryByRole("button", { name: "播放 QQ歌曲" })).toBeNull();
});
