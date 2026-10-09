// Isolated rendering QA. IPC is stubbed before App loads: no user DB or account access.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import path from "node:path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.WB_PLAYWRIGHT_PATH || "playwright");
const browser = await chromium.launch({ channel:"msedge", headless:true });
const context = await browser.newContext({ viewport:{ width:1280, height:840 }, reducedMotion:"reduce" });
await context.addInitScript(() => {
  localStorage.setItem("wb_agent_open", "0");
  let sequence = 0;
  window.__TAURI_INTERNALS__ = {
    transformCallback: () => ++sequence,
    unregisterCallback: () => {},
    invoke: async (command, args = {}) => {
      if (command === "plugin:sql|load") return args.db;
      if (command === "plugin:sql|select") return [];
      if (command === "plugin:sql|execute") return { rowsAffected:1, lastInsertId:1 };
      if (command === "plugin:event|listen") return ++sequence;
      if (command === "system_player_connect") return [];
      if (command === "library_list") return { roots:[], tracks:[] };
      if (command === "default_task_file") return "";
      if (command === "has_music_cookie" || command === "has_api_key" || command === "plugin:notification|is_permission_granted") return false;
      return null;
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
});
const page = await context.newPage(), errors = [];
page.on("pageerror", error => errors.push(error.message));
const output = process.env.WB_LAYOUT_OUTPUT_DIR;
if (output) await mkdir(output, { recursive:true });
try {
  await page.goto("http://localhost:1420");
  const rail = page.getByRole("navigation", { name:"主入口" });
  await rail.waitFor();
  assert.deepEqual(await rail.locator("button").evaluateAll(buttons => buttons.map(button => button.getAttribute("aria-label"))), ["工作台","常用应用","应用","Agent","设置","音乐播放器"]);
  await rail.getByRole("button", { name:"应用", exact:true }).click();
  assert(await page.getByRole("button", { name:"管理应用", exact:true }).isVisible());
  await page.getByRole("button", { name:"管理应用", exact:true }).click();
  const modal = page.getByRole("dialog", { name:"管理应用" });
  await modal.getByRole("button", { name:"下移爱奇艺" }).click();
  assert.equal(await modal.locator(".item-title").first().textContent(), "优酷");
  await modal.getByRole("button", { name:"完成" }).click();
  if(output) await page.screenshot({path:path.join(output,"browser-sidebar.png")});
  await page.evaluate(async () => {
    const { player } = await import("/src/lib/player.ts");
    const buffer = new ArrayBuffer(44+8000*30*2), view = new DataView(buffer);
    const text = (offset,value) => [...value].forEach((character,index) => view.setUint8(offset+index,character.charCodeAt(0)));
    text(0,"RIFF"); view.setUint32(4,buffer.byteLength-8,true); text(8,"WAVE"); text(12,"fmt "); view.setUint32(16,16,true);
    view.setUint16(20,1,true); view.setUint16(22,1,true); view.setUint32(24,8000,true); view.setUint32(28,16000,true); view.setUint16(32,2,true); view.setUint16(34,16,true); text(36,"data"); view.setUint32(40,buffer.byteLength-44,true);
    const url = URL.createObjectURL(new Blob([buffer], {type:"audio/wav"}));
    await player.setQueue([{id:"layout-browser",source:"local",localUrl:url,name:"示例曲目",artist:"示例歌手",album:"示例专辑",pic:"",durationMs:30000}],0);
    if (player.playing) player.toggle(); player.seek(12);
    player.lyrics="[00:00]远处的灯亮起来\n[00:06]脚步落在晚风里\n[00:10]让此刻慢下来\n[00:20]把一天轻轻收好"; player.emit();
    window.__wbBrowserLayout={player,audio:player.audio,url};
  });
  await page.getByTitle("音乐播放器", { exact:true }).click();
  await page.waitForFunction(() => window.__wbBrowserLayout.audio.readyState === 4);
  // Seeking before loadedmetadata can be reset by a real browser; begin assertions after media settles.
  await page.evaluate(() => window.__wbBrowserLayout.player.seek(12));
  for (const [width,height] of [[1280,840],[960,640],[1600,900],[650,740],[400,800]]) {
    await page.setViewportSize({width,height});
    for (const theme of ["light","dark"]) {
      await page.evaluate(value => { document.documentElement.dataset.theme=value; },theme);
      if (!await page.locator(".music-drawer").count()) await page.getByTitle("列表", { exact:true }).click();
      const geometry = await page.evaluate(() => {
        const drawer=document.querySelector(".music-drawer"), bar=document.querySelector(".mp-bar"), rail=document.querySelector(".primary-rail");
        const d=drawer.getBoundingClientRect(), b=bar.getBoundingClientRect();
        return {clearance:b.top-d.bottom,drawerBottom:d.bottom,barTop:b.top,drawerRadius:getComputedStyle(drawer).borderRadius,railRadius:getComputedStyle(rail).borderRadius,barRadius:getComputedStyle(bar).borderRadius,barHeight:b.height,measured:parseInt(document.querySelector(".mp-mask").style.getPropertyValue("--music-bar-height")),same:window.__wbBrowserLayout.audio===window.__wbBrowserLayout.player.audio,position:window.__wbBrowserLayout.audio.currentTime,paused:window.__wbBrowserLayout.audio.paused,overflow:document.documentElement.scrollWidth>innerWidth};
      });
      assert(geometry.clearance>=9, JSON.stringify({width,height,theme,...geometry}));
      assert.equal(geometry.drawerRadius,"24px"); assert.equal(geometry.drawerRadius,geometry.railRadius); assert.equal(geometry.drawerRadius,geometry.barRadius);
      assert.equal(geometry.measured,Math.ceil(geometry.barHeight)); assert.equal(geometry.same,true); assert.equal(geometry.position,12); assert.equal(geometry.paused,true);
      if (geometry.overflow) console.log(await page.evaluate(() => [...document.querySelectorAll('body *')].filter(node=>node.getBoundingClientRect().right>innerWidth+1).slice(0,12).map(node=>({tag:node.tagName,cls:node.className,right:node.getBoundingClientRect().right}))));
      assert.equal(geometry.overflow,false,JSON.stringify({width,height,theme,...geometry}));
      if(output) await page.screenshot({path:path.join(output,`browser-${width}-${theme}-drawer.png`)});
      await page.getByRole("button",{name:"歌单",exact:true}).click();
      assert.equal(await page.locator(".music-drawer").count(),1); assert(await page.getByRole("dialog",{name:"我的歌单"}).isVisible());
      await page.getByLabel("关闭抽屉",{exact:true}).click();
    }
  }
  await page.setViewportSize({width:1600,height:900});
  await page.getByRole("button",{name:"全屏",exact:true}).click();
  assert(await page.locator(".mp-mask.mp-pure").count()); assert.equal(await page.locator(".mp-pure .mp-tabs").isVisible(),false);
  if(output) await page.screenshot({path:path.join(output,"browser-fullscreen.png")});
  await page.getByRole("button",{name:"退出全屏",exact:true}).click();
  await page.getByLabel("收起播放器",{exact:true}).click();
  assert(await page.locator(".player-dock").isVisible());
  if(output) await page.screenshot({path:path.join(output,"browser-dock.png")});
  await page.getByTitle("打开正在播放").click();
  assert(await page.locator(".mp-mask:not(.hidden)").isVisible());
  assert.equal(await page.evaluate(()=>window.__wbBrowserLayout.audio===window.__wbBrowserLayout.player.audio&&window.__wbBrowserLayout.audio.currentTime===12),true);
  assert.deepEqual(errors,[]);
  console.log("PASS: isolated real-browser IPC-mocked layout, hierarchy/pencil/reorder, 400/650/960/1280/1600px light/dark drawers and measured clearance, fullscreen, one real Audio, seek, close/reopen dock.");
} finally { await browser.close(); }
