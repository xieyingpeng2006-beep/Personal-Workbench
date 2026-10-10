// Isolated visual/interaction QA: in-memory IPC mock, no personal database or account.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {mkdir} from "node:fs/promises";
import path from "node:path";
const {chromium}=createRequire(import.meta.url)(process.env.WB_PLAYWRIGHT_PATH||"playwright");
const browser=await chromium.launch({channel:"msedge",headless:true});
const context=await browser.newContext({viewport:{width:1280,height:840},reducedMotion:"reduce"});
await context.addInitScript(()=>{
 localStorage.setItem("wb_agent_open","0");let sequence=0;
 const song={id:"123",source:"netease",name:"浏览器示例曲目",artist:"示例歌手",album:"",pic:"",durationMs:30000};
 const book=[{id:"p",name:"示例歌单",track_count:2}],rows=[{id:"one",song,valid:true,reason:null},{id:"two",song:{...song,id:"missing",source:"local",name:"已失效的示例曲目"},valid:false,reason:"失效：文件缺失"}];
 window.__TAURI_INTERNALS__={transformCallback:()=>++sequence,unregisterCallback:()=>{},invoke:async(command,args={})=>{
  if(command==="playlist_list")return structuredClone(book);if(command==="playlist_items")return structuredClone(rows);
  if(command==="playlist_save"){const id=args.id||`p${++sequence}`;const old=book.find(p=>p.id===id);if(old)old.name=args.name;else book.push({id,name:args.name,track_count:0});return id;}
  if(command==="playlist_add"){if(args.id==="p")rows.push({id:`added${++sequence}`,song:{...song,id:String(sequence),name:"右键新添加曲目"},valid:true,reason:null});return {id:args.id||"p",added:1,duplicates:0,skipped:0,persisted:true};}
  if(command==="playlist_pick_import")return {token:"test-preview",name:"导入示例",valid_count:1,invalid_count:1,issues:["第 4 行：失效，文件缺失或未登记"]};
  if(command==="playlist_commit_import")return {id:"p",added:1,duplicates:0,skipped:1,persisted:true};
  if(command==="playlist_export")return {written:1,skipped:1};
  if(command==="plugin:sql|load")return args.db;if(command==="plugin:sql|select")return [];if(command==="plugin:sql|execute")return {rowsAffected:1,lastInsertId:1};
  if(command==="plugin:event|listen")return ++sequence;if(command==="system_player_connect")return [];
  if(command==="library_list")return {roots:[],tracks:[]};if(command==="lyric_state")return {binding:null,cache:null,generation:0};
  if(command==="default_task_file")return "";
  if(command==="has_music_cookie"||command==="has_api_key"||command==="plugin:notification|is_permission_granted")return false;
  return null;
 }};window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
});
const page=await context.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));
const output=process.env.WB_LAYOUT_OUTPUT_DIR;if(output)await mkdir(output,{recursive:true});
try {
 await page.goto(process.env.WB_LAYOUT_URL||"http://localhost:1421");
 await page.getByRole("navigation",{name:"主入口"}).getByRole("button",{name:"音乐播放器",exact:true}).click();
 await page.getByRole("button",{name:"我的歌单",exact:true}).click();
 const drawer=page.getByRole("dialog",{name:"我的歌单",exact:true});
 await drawer.getByText("示例歌单",{exact:true}).click();
 await drawer.getByRole("button",{name:/^已失效的示例曲目/}).waitFor();
 assert(await drawer.getByRole("button",{name:/^已失效的示例曲目/}).isDisabled());
 for(const theme of ["light","dark"]){
  await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
  await drawer.getByText("新建歌单",{exact:true}).click();
  const modal=page.getByRole("dialog",{name:"新建歌单",exact:true});await modal.getByLabel("歌单名称",{exact:true}).fill(`新歌单-${theme}`);
  const cancelStyle=await modal.getByRole("button",{name:"取消",exact:true}).evaluate(node=>{const s=getComputedStyle(node);return {background:s.backgroundColor,color:s.color};});
  assert.equal(cancelStyle.background,theme==="light"?"rgba(64, 111, 150, 0.08)":"rgba(130, 188, 229, 0.15)");assert.equal(cancelStyle.color,theme==="light"?"rgb(32, 62, 85)":"rgb(234, 243, 250)");
  if(output)await page.screenshot({path:path.join(output,`playlist-dialog-${theme}.png`)});
  await modal.getByRole("button",{name:"保存",exact:true}).click();
  await drawer.getByText(`新歌单-${theme}`,{exact:true}).waitFor();
  await drawer.getByText("示例歌单",{exact:true}).click();
  await drawer.getByRole("button",{name:/^浏览器示例曲目/}).click({button:"right"});
  const menu=page.getByRole("menuitem",{name:"添加到歌单"});await menu.waitFor();
  if(output)await page.screenshot({path:path.join(output,`playlist-context-${theme}.png`)});
  await menu.click();
  const add=page.getByRole("dialog",{name:"添加到歌单",exact:true});await add.getByLabel("选择歌单").selectOption("p");await add.getByRole("button",{name:"添加",exact:true}).click();
  await drawer.getByRole("button",{name:/^右键新添加曲目/}).first().waitFor();
  await drawer.getByRole("button",{name:"导入 M3U",exact:true}).click();
  const preview=page.getByRole("dialog",{name:"M3U 导入预览"});await preview.getByText("第 4 行：失效，文件缺失或未登记").waitFor();
  await preview.getByRole("button",{name:"确认导入",exact:true}).click();
  await drawer.getByText("导入完成：新增 1 首，重复 0 首，跳过失效 1 首").waitFor();
  await page.getByRole('button',{name:'全屏',exact:true}).click();
  await page.mouse.move(0,0);await page.waitForTimeout(220);
  const fullPalette=await drawer.evaluate(node=>{const s=getComputedStyle(node);return {background:s.backgroundImage,color:s.color};});
  if(theme==='light'){
   assert(fullPalette.background.includes('255, 255, 255, 0.82')&&fullPalette.background.includes('255, 255, 255, 0.62'),JSON.stringify(fullPalette));
   assert.equal(fullPalette.color,'rgb(41, 51, 62)');
   await page.evaluate(()=>document.body.classList.add('reduce-transparency'));
   assert.equal(await drawer.evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(243, 245, 247)');
   assert.equal(await drawer.evaluate(node=>getComputedStyle(node).backdropFilter),'none');
   await page.evaluate(()=>document.body.classList.remove('reduce-transparency'));
  }else assert(fullPalette.background.includes('18, 44, 65, 0.95'),JSON.stringify(fullPalette));
  if(output)await page.screenshot({path:path.join(output,`playlist-fullscreen-${theme}.png`)});
  await page.getByRole('button',{name:'退出全屏',exact:true}).click();
 }
 assert.deepEqual(errors,[]);console.log("PASS: local playlist drawer, context menu, create from detail, import preview, light/dark; isolated IPC");
} catch(error) {console.error(await page.locator('body').innerText());throw error;}
finally {await context.close();await browser.close();}
