// Isolated rendering QA. IPC is stubbed before App loads: no user DB or account access.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import {assertReadableGlass,assertGlassForeground} from "./visual-contrast.mjs";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.WB_PLAYWRIGHT_PATH || "playwright");
const browser = await chromium.launch({ channel:"msedge", headless:true });
const context = await browser.newContext({ viewport:{ width:1280, height:840 }, reducedMotion:"reduce" });
await context.addInitScript(() => {
  localStorage.setItem("wb_agent_open", "0");
  window.isTauri = true;
  let sequence = 0;
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback: () => ++sequence,
    unregisterCallback: () => {},
    invoke: async (command, args = {}) => {
      if (command === "plugin:sql|load") return args.db;
      if (command === "plugin:sql|select") return [];
      if (command === "plugin:sql|execute") return { rowsAffected:1, lastInsertId:1 };
      if (command === "plugin:event|listen") return ++sequence;
      if (command === "system_player_connect") return [];
      if (command === "backgrounds_read") {
        const image = { entry: { path: 'fixture.svg', kind: 'image', width: 1280, height: 840 }, url: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="840"><rect width="100%" height="100%" fill="#34678b"/></svg>'), error: null };
        return { app: image, player: image };
      }
      if (command === "library_list") return { roots:[], tracks:[{id:"theme-fixture",canonical_path:"C:\\测试音乐.wav",title:"主题检查曲目",artists:["示例歌手"],album:"示例专辑",duration_ms:30000,availability:"available",lyric_path:null}] };
      if (command === "lyric_state") return { binding:null, cache:null, generation:0 };
      if (command === "lyric_cache_put") return true;
      if (command === "playlist_list" || command === "playlist_items") return [];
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
const readStageGeometry = () => page.locator(".music-stage").evaluate(stage => {
  const record = stage.querySelector(".mp-record"), lyrics = stage.querySelector(".mp-lyric");
  return [stage, record, lyrics].map(node => node.getBoundingClientRect().toJSON());
});
const assertDrawerOverlay = async (side, before) => {
  assert.deepEqual(await readStageGeometry(), before, `The ${side} drawer moved or resized the stage`);
  const drawer = page.locator(`.music-drawer-${side}`);
  assert(await drawer.evaluate(node => {
    const panel = node.getBoundingClientRect();
    const stage = node.parentElement.querySelector(".music-stage").getBoundingClientRect();
    const left = Math.max(stage.left, panel.left), right = Math.min(stage.right, panel.right);
    const top = Math.max(stage.top, panel.top), bottom = Math.min(stage.bottom, panel.bottom);
    return right > left && bottom > top && node.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
  }), `The ${side} drawer should be above the stage`);
};
const assertGlass = async selector => {
  await page.locator(`${selector}[data-liquid-glass="ready"]`).waitFor();
  const surface = await page.locator(selector).evaluate(node => {
    const style=getComputedStyle(node);
    return {theme:document.documentElement.dataset.theme,background:style.backgroundColor,image:style.backgroundImage,filter:style.backdropFilter,shadow:style.boxShadow};
  });
  const light=surface.theme==="light";
  assert(surface.image.includes("247, 255, 224"),JSON.stringify(surface));
  assert(surface.filter.includes("blur(3px)")&&surface.filter.includes("saturate(1)")&&surface.filter.includes("url("),JSON.stringify(surface));
  assert(surface.shadow.includes("inset")&&surface.shadow.includes("48px"),JSON.stringify(surface));
  if(light&&selector!=='.player-dock'){
    const check = await page.locator('.mp-mask>.custom-background-player').isVisible() ? assertGlassForeground : assertReadableGlass;
    console.log('Light player capsule foreground:',await check(page,`${selector} .mp-time,${selector} .mp-ctrl button,${selector} .mp-bar-playlists`));
  }
};
try {
  await page.goto(process.env.WB_LAYOUT_URL || "http://localhost:1420");
  const rail = page.getByRole("navigation", { name:"主入口" });
  await rail.waitFor();
  const assertSidebarCentered=async()=>{
    const geometry=await page.locator(".sidebar-shell").evaluate(node=>{const r=node.getBoundingClientRect();return {center:(r.top+r.bottom)/2,viewport:innerHeight,top:r.top,bottom:r.bottom};});
    assert(Math.abs(geometry.center-geometry.viewport/2)<=1&&geometry.top>=15&&geometry.bottom<=geometry.viewport-15,JSON.stringify(geometry));
  };
  await assertSidebarCentered();
  assert.deepEqual(await rail.locator("button").evaluateAll(buttons => buttons.map(button => button.getAttribute("aria-label"))), ["工作台","常用应用","应用","Agent","用量中心","音乐播放器","设置"]);
  await rail.getByRole("button", { name:"应用", exact:true }).click();
  assert(await page.getByRole("button", { name:"管理应用", exact:true }).isVisible());
  await page.getByRole("button", { name:"管理应用", exact:true }).click();
  const modal = page.getByRole("dialog", { name:"管理应用" });
  await modal.getByRole("button", { name:"下移爱奇艺" }).click();
  assert.equal(await modal.locator(".item-title").first().textContent(), "优酷");
  await modal.getByRole("button", { name:"完成" }).click();
  assert.deepEqual(await page.locator('.nav-cat-label>.icon').evaluateAll(nodes=>nodes.map(node=>node.dataset.icon)),['film','music','ai']);
  assert.equal(await page.locator('.nav-third-level .app-item>.brand-icon').count(),11);
  assert.equal(await page.locator('.nav-third-level .app-item>.icon[data-icon="arrow-r"]').count(),0);
  for(const theme of ["light","dark"]){
    await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
    await page.mouse.move(0,0);await page.waitForTimeout(220);
    await page.locator('.auxiliary-rail[data-liquid-glass="ready"]').waitFor();
    const appearance=await page.locator('.auxiliary-rail').evaluate(node=>{const s=getComputedStyle(node),b=getComputedStyle(node.querySelector('[aria-label="收起辅助轨"]'));return {background:s.backgroundImage,filter:s.backdropFilter,color:s.color,arrowBackground:b.backgroundColor,arrowColor:b.color};});
    if(theme==="light"){
      assert(appearance.background.includes('247, 255, 224'),JSON.stringify(appearance));
      assert.equal(appearance.color,'rgb(245, 248, 252)');assert.equal(appearance.arrowBackground,'rgba(0, 0, 0, 0)');assert.equal(appearance.arrowColor,appearance.color);
      assert(appearance.filter.includes('blur(3px)')&&appearance.filter.includes('saturate(1)')&&appearance.filter.includes('url('),JSON.stringify(appearance));
      const rim=await page.locator('.auxiliary-rail').evaluate(node=>{const s=getComputedStyle(node,'::before');return {content:s.content,pointer:s.pointerEvents,mask:s.maskComposite,filter:getComputedStyle(node).filter};});
      assert.equal(rim.pointer,'none');assert(rim.mask.split(',').every(value=>value.trim()==='exclude'));assert.equal(rim.filter,'none');assert.notEqual(rim.content,'none');
      console.log('Light sidebar foreground:',await assertGlassForeground(page,'.sidebar-shell .brand-name,.sidebar-shell .brand-sub,.sidebar-shell .nav-item,.sidebar-shell .nav-cat-label,.sidebar-shell .nav-cat-n,.sidebar-shell .rail-entry:not(:has(img)),.auxiliary-player'));
      await page.getByLabel('收起辅助轨',{exact:true}).hover();
      assert.equal(await page.getByLabel('收起辅助轨',{exact:true}).evaluate(node=>getComputedStyle(node).backgroundColor),'rgba(0, 0, 0, 0)');
      await page.mouse.move(0,0);await page.waitForTimeout(220);
    }else assert(appearance.background.includes('247, 255, 224'),JSON.stringify(appearance));
    if(output)await page.screenshot({path:path.join(output,`clear-sidebar-${theme}.png`)});
    await page.getByLabel('收起辅助轨',{exact:true}).click();assert.equal(await page.locator('.auxiliary-rail').count(),0);
    await rail.getByRole('button',{name:'应用',exact:true}).click();
  }
  await page.evaluate(()=>{document.documentElement.dataset.theme='light';document.body.classList.add('reduce-transparency');});
  assert.equal(await page.locator('.auxiliary-rail').evaluate(node=>getComputedStyle(node).backdropFilter),'none');
  assert.equal(await page.locator('.auxiliary-rail').evaluate(node=>getComputedStyle(node,'::before').content),'none');
  await assertReadableGlass(page,'.sidebar-shell .brand-name,.sidebar-shell .brand-sub,.sidebar-shell .nav-item,.sidebar-shell .nav-cat-label,.sidebar-shell .nav-cat-n');
  await page.evaluate(()=>document.body.classList.remove('reduce-transparency'));
  await page.evaluate(()=>document.documentElement.dataset.theme="light");
  await page.getByTitle("Agent 抽屉",{exact:true}).click();
  await page.mouse.move(0,0);await page.waitForTimeout(220);
  const history=page.locator(".agent-drawer").getByRole("button",{name:/^历史/});
  await history.waitFor();
  await assertReadableGlass(page,'.agent-drawer .agent-history-trigger');
  if(output)await page.screenshot({path:path.join(output,"agent-light-history.png")});
  await page.getByTitle("Agent 抽屉",{exact:true}).click();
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
  await page.locator(".mp-tabs").getByRole("button",{name:"网易云",exact:true}).click();
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).overflowY),"hidden");
  assert.equal(await page.locator(".music-stage").evaluate(node=>getComputedStyle(node).scrollbarWidth),"none");
  assert.equal(await page.locator(".mp-lyric").evaluate(node=>getComputedStyle(node).overflowY),"auto");
  await page.waitForFunction(() => window.__wbBrowserLayout.audio.readyState === 4);
  // Seeking before loadedmetadata can be reset by a real browser; begin assertions after media settles.
  await page.evaluate(() => window.__wbBrowserLayout.player.seek(12));
  await assertGlass(".mp-mask>.mp-bar");
  const diameter=await page.locator('.mp-record').evaluate(node=>node.getBoundingClientRect().width);
  assert(Math.abs(diameter-Math.min(375,840*.425))<=1,`Unexpected record diameter: ${diameter}`);
  // Artwork fetch/decode and decorative motion must never reload or seek Audio.
  await page.emulateMedia({reducedMotion:"no-preference"});
  let releaseArtwork;
  const artworkGate=new Promise(resolve=>releaseArtwork=resolve);
  const coverSvg='<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#ba7056"/><circle cx="150" cy="150" r="105" fill="#41738b"/><path d="M80 190L150 70l70 120Z" fill="#e6cc90"/></svg>';
  await page.route("https://artwork.test/slow.svg",async route=>{await artworkGate;await route.fulfill({contentType:"image/svg+xml",body:coverSvg});});
  await page.evaluate(()=>{const f=window.__wbBrowserLayout;f.artworkSnapshot={src:f.audio.src,queue:f.player.queue};f.player.coverUrl="https://artwork.test/slow.svg";f.player.emit();});
  await page.locator('.mp-cover-placeholder.loading').waitFor();
  assert.equal(await page.locator('.mp-cover-placeholder').evaluate(node=>getComputedStyle(node,'::before').animationName),"mp-cover-breathe");
  assert.equal(await page.evaluate(()=>{const f=window.__wbBrowserLayout;return f.audio===f.player.audio&&f.audio.src===f.artworkSnapshot.src&&f.player.queue===f.artworkSnapshot.queue&&f.audio.paused&&f.audio.currentTime===12;}),true);
  if(output)await page.screenshot({path:path.join(output,"cover-loading.png")});
  releaseArtwork();
  await page.locator('.mp-cover-ready').waitFor();
  await page.route("https://artwork.test/bad.svg",route=>route.abort());
  await page.evaluate(()=>{const p=window.__wbBrowserLayout.player;p.coverUrl="https://artwork.test/bad.svg";p.emit();});
  await page.locator('.mp-cover-placeholder.error').waitFor();
  assert.notEqual(await page.locator('.mp-cover-placeholder').evaluate(node=>getComputedStyle(node).backgroundImage),"none");
  assert.equal(await page.locator('.mp-cover-ready').count(),0);
  await page.evaluate(svg=>{const p=window.__wbBrowserLayout.player;p.coverUrl='data:image/svg+xml,'+encodeURIComponent(svg);p.emit();},coverSvg);
  await page.locator('.mp-cover-ready').waitFor();
  await page.getByTitle("播放/暂停",{exact:true}).click();
  await page.locator('.mp-tonearm-arm.engaged').waitFor();
  const landing=await page.locator('.mp-tonearm-arm').evaluate(node=>getComputedStyle(node).transform);
  await page.locator('.mp-tonearm-arm').evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
  const settled=await page.locator('.mp-tonearm-arm').evaluate(node=>getComputedStyle(node).transform);
  assert.notEqual(landing,settled);assert.equal(settled,"matrix(1, 0, 0, 1, 0, 0)");
  assert.equal(await page.locator('.mp-disc').evaluate(node=>getComputedStyle(node).animationPlayState),"running");
  assert.equal(await page.locator('.mp-disc .mp-tonearm').count(),0);
  if(output)await page.screenshot({path:path.join(output,"vinyl-needle-playing.png")});
  await page.getByTitle("播放/暂停",{exact:true}).click();
  await page.waitForTimeout(800);
  assert.notEqual(await page.locator('.mp-tonearm-arm.parked').evaluate(node=>getComputedStyle(node).transform),settled);
  await page.evaluate(()=>{const f=window.__wbBrowserLayout;f.player.seek(12);if(f.audio!==f.player.audio||f.audio.src!==f.artworkSnapshot.src||f.player.queue!==f.artworkSnapshot.queue)throw Error("Artwork or motion changed media identity");});
  await page.emulateMedia({reducedMotion:"reduce"});
  assert.equal(await page.locator('.mp-tonearm-arm').evaluate(node=>getComputedStyle(node).animationName),"none");
  for (const [width,height] of [[1280,840],[960,640],[1600,900],[650,740],[400,800]]) {
    await page.setViewportSize({width,height});
    for (const theme of ["light","dark"]) {
      await page.evaluate(value => { document.documentElement.dataset.theme=value; },theme);
      const stageGeometry = await readStageGeometry();
      await page.getByTitle("列表", { exact:true }).click();
      await assertDrawerOverlay("right", stageGeometry);
      const geometry = await page.evaluate(() => {
        const drawer=document.querySelector(".music-drawer"), bar=document.querySelector(".mp-bar"), rail=document.querySelector(".primary-rail");
        const d=drawer.getBoundingClientRect(), b=bar.getBoundingClientRect();
        return {clearance:b.top-d.bottom,drawerBottom:d.bottom,barTop:b.top,barWidth:b.width,barCenter:(b.left+b.right)/2,bottom:innerHeight-b.bottom,drawerRadius:getComputedStyle(drawer).borderRadius,railRadius:getComputedStyle(rail).borderRadius,barRadius:getComputedStyle(bar).borderRadius,barHeight:b.height,measured:parseInt(document.querySelector(".mp-mask").style.getPropertyValue("--music-bar-height")),same:window.__wbBrowserLayout.audio===window.__wbBrowserLayout.player.audio,position:window.__wbBrowserLayout.audio.currentTime,paused:window.__wbBrowserLayout.audio.paused,overflow:document.documentElement.scrollWidth>innerWidth};
      });
      assert(geometry.clearance>=9, JSON.stringify({width,height,theme,...geometry}));
      assert.equal(geometry.drawerRadius,"24px"); assert.equal(geometry.drawerRadius,geometry.railRadius); assert.equal(geometry.barRadius,"999px");
      assert(geometry.barWidth<=760); assert(Math.abs(geometry.barCenter-width/2)<=1); assert(Math.abs(geometry.bottom-40)<=1);
      assert.equal(geometry.measured,Math.ceil(geometry.barHeight)); assert.equal(geometry.same,true); assert.equal(geometry.position,12); assert.equal(geometry.paused,true);
      if (geometry.overflow) console.log(await page.evaluate(() => [...document.querySelectorAll('body *')].filter(node=>node.getBoundingClientRect().right>innerWidth+1).slice(0,12).map(node=>({tag:node.tagName,cls:node.className,right:node.getBoundingClientRect().right}))));
      assert.equal(geometry.overflow,false,JSON.stringify({width,height,theme,...geometry}));
      if(output) await page.screenshot({path:path.join(output,`browser-${width}-${theme}-drawer.png`)});
      await page.getByRole("button",{name:"歌单",exact:true}).click();
      assert.equal(await page.locator(".music-drawer").count(),1); assert(await page.getByRole("dialog",{name:"我的歌单"}).isVisible());
      await assertDrawerOverlay("left", stageGeometry);
      await page.getByLabel("关闭抽屉",{exact:true}).click();
    }
  }
  await page.setViewportSize({width:1600,height:900});
  await page.getByRole("button",{name:"本地曲库",exact:true}).click();
  await page.getByRole("button",{name:"主题检查曲目",exact:true}).waitFor();
  await page.evaluate(()=>{const p=window.__wbBrowserLayout.player;p.queue[p.index]={...p.song,localUrl:undefined};p.resolvedSong=null;p.emit();});
  for(const theme of ["light","dark"]){
    await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
    const stageGeometry = await readStageGeometry();
    await page.getByRole("button",{name:"歌单",exact:true}).click();
    await assertDrawerOverlay("left", stageGeometry);
    await page.getByTitle("列表",{exact:true}).click();
    await assertDrawerOverlay("right", stageGeometry);
    await page.getByLabel("关闭抽屉",{exact:true}).click();
    const palette=await page.locator(".mp-mask").evaluate(node=>({background:getComputedStyle(node).backgroundImage,text:getComputedStyle(node).color,library:getComputedStyle(node.querySelector('.mp-library')).backgroundImage,border:getComputedStyle(node.querySelector('.mp-library')).borderTopColor}));
    if(theme==="light"){assert(palette.background.includes("rgb(255, 255, 255)"),JSON.stringify(palette));assert.equal(palette.text,"rgb(32, 62, 85)");assert(palette.library.includes("255, 255, 255"),JSON.stringify(palette));}
    else assert(!palette.library.includes("255, 255, 255"),JSON.stringify(palette));
    for(const position of [0,12,22]){
      await page.evaluate(t=>window.__wbBrowserLayout.player.seek(t),position);
      await page.waitForTimeout(80);
      const error=await page.locator(".mp-lyric").evaluate(box=>{const b=box.getBoundingClientRect(),r=box.querySelector('.on').getBoundingClientRect();return Math.abs((r.top+r.bottom-b.top-b.bottom)/2);});
      assert(error<=2,`normal ${theme} @${position}: center error ${error}`);
    }
    if(output)await page.screenshot({path:path.join(output,`player-library-${theme}.png`)});
  }
  await page.evaluate(()=>window.__wbBrowserLayout.player.seek(12));
  await page.getByRole("button",{name:"全屏",exact:true}).click();
  assert(await page.locator(".mp-mask.mp-pure").count()); assert.equal(await page.locator(".mp-pure .mp-tabs").isVisible(),false);
  const exitPosition=await page.getByRole("button",{name:"返回",exact:true}).boundingBox();
  assert(exitPosition && exitPosition.x<100 && exitPosition.y<100,JSON.stringify(exitPosition));
  await assertGlass(".mp-mask>.mp-bar");
  await page.evaluate(() => {
    const {player} = window.__wbBrowserLayout;
    player.queue[player.index]={...player.song,pic:player.coverUrl};
    player.lyrics = "[00:00]远处的灯亮起来\n[00:06]脚步落在晚风里\n[00:10]我们沿着漫长的海岸走过四季把那些未曾说出口的思念交给晚风直到远方的灯火再次亮起\n[00:20]AnUnbrokenEnglishLyricWithNoSpaces".concat("AndAnotherLongWord".repeat(8));
    player.emit();
  });
  await page.locator('.mp-bg[data-artwork-state="ready"]').waitFor();
  for (const [width,height] of [[960,640],[1280,840],[1707,890],[1920,1080],[650,740],[400,800]]) {
    await page.setViewportSize({width,height});
    for (const theme of ["light","dark"]) {
      await page.evaluate(value => { document.documentElement.dataset.theme=value; },theme);
      const atmosphere=await page.locator('.mp-bg').evaluate(node=>{const s=getComputedStyle(node),p=getComputedStyle(node.parentElement);return {opacity:s.opacity,filter:s.filter,palette:p.backgroundImage,text:p.getPropertyValue('--wb-on-island').trim()};});
      assert.equal(atmosphere.opacity,"1");assert(atmosphere.filter.includes('brightness(0.42)')&&atmosphere.filter.includes('saturate(1.3)'),JSON.stringify(atmosphere));assert.equal(atmosphere.text,"#eaf3fa");
      if(theme==='light'){
        if(width===1280){
          await assertGlass('.mp-mask>.mp-bar');
          await page.evaluate(()=>document.body.classList.add('reduce-transparency'));
          assert.equal(await page.locator('.mp-mask>.mp-bar').evaluate(node=>getComputedStyle(node).backdropFilter),'none');
          await assertReadableGlass(page,'.mp-bar .mp-time,.mp-bar .mp-ctrl button,.mp-bar .mp-bar-playlists');
          await page.evaluate(()=>document.body.classList.remove('reduce-transparency'));
        }
        const exit=await page.getByRole('button',{name:'退出全屏',exact:true}).evaluate(node=>{const s=getComputedStyle(node);return {background:s.backgroundColor,filter:s.backdropFilter,color:s.color};});
        assert(exit.background.startsWith('rgba(255, 255, 255,')&&Math.abs(Number(exit.background.match(/[\d.]+/g)[3])-.045)<.005,JSON.stringify(exit));
        assert.equal(exit.color,'rgb(245, 247, 250)');assert(exit.filter.includes('blur(8px)'));
      }
      const stageGeometry = await readStageGeometry();
      for (const side of (width >= 960 ? [null,"left","right"] : [null])) {
        const withDrawer = side !== null;
        if(withDrawer) {
          if(side === "left") await page.getByRole("button",{name:"歌单",exact:true}).click();
          else await page.getByTitle("列表",{exact:true}).click();
          await assertDrawerOverlay(side, stageGeometry);
        }
        if(side==="right"&&theme==='light'){
          const white=await page.locator('.music-drawer').evaluate(node=>{const s=getComputedStyle(node),a=getComputedStyle(node.querySelector('.mp-list-artist'));return {background:s.backgroundImage,color:s.color,artist:a.color,filter:s.backdropFilter};});
          assert(white.background.includes('255, 255, 255, 0.82')&&white.background.includes('255, 255, 255, 0.62'),JSON.stringify(white));
          assert.equal(white.color,'rgb(41, 51, 62)');assert.equal(white.artist,'rgb(71, 85, 101)');assert(white.filter.includes('blur(18px)'));
        }
        // Include both enlarged Chinese lines and unbroken English text in clipping checks.
        for(const position of [12,22]) {
          await page.evaluate(value => window.__wbBrowserLayout.player.seek(value), position);
          await page.waitForTimeout(350);
          const geometry = await page.evaluate(() => {
            const stage=document.querySelector(".music-stage"), copy=document.querySelector(".mp-full-copy"), box=copy.querySelector(".mp-lyric"), line=box.querySelector(".mp-line.on"), bar=document.querySelector(".mp-bar"), drawer=document.querySelector(".music-drawer");
            const s=stage.getBoundingClientRect(), c=copy.getBoundingClientRect(), b=bar.getBoundingClientRect(), l=box.getBoundingClientRect(), d=drawer?.getBoundingClientRect();
            const rects=[...line.querySelectorAll('.mp-line-text')].flatMap(text=>{
              const range=document.createRange(); range.selectNodeContents(text); return [...range.getClientRects()];
            });
            const before=line.previousElementSibling?.getBoundingClientRect(),after=line.nextElementSibling?.getBoundingClientRect();
            const current=line.getBoundingClientRect();
            return {textBounds:[Math.min(...rects.map(r=>r.top)),Math.max(...rects.map(r=>r.bottom))],adjacentBounds:[before?.bottom,after?.top],stageBounds:[s.top,s.bottom],lyricBounds:[l.top,l.bottom],copyBounds:[c.top,c.bottom],lyricViewportInside:l.top>=s.top-1&&l.bottom<=s.bottom+1,lyricCenterError:Math.abs((current.top+current.bottom-l.top-l.bottom)/2),barWidth:b.width,barCenter:(b.left+b.right)/2,bottom:innerHeight-b.bottom,radius:getComputedStyle(bar).borderRadius,shadow:getComputedStyle(bar).boxShadow,copyWidth:c.width,copyInside:c.left>=s.left&&c.right<=s.right+1,textCentered:getComputedStyle(box).textAlign==="center",textFits:rects.every(r=>r.left>=l.left&&r.right<=l.right),wrapped:rects.length>1,textUnclipped:rects.every(r=>r.top>=Math.max(l.top,before?.bottom??l.top)-1&&r.bottom<=Math.min(l.bottom,after?.top??l.bottom)+1),horizontalOverflow:box.scrollWidth>box.clientWidth+1,stageOverflow:stage.scrollWidth>stage.clientWidth+1,drawerClearance:d?b.top-d.bottom:null,drawerOverlap:d?s.right>d.left:null,same:window.__wbBrowserLayout.audio===window.__wbBrowserLayout.player.audio,position:window.__wbBrowserLayout.audio.currentTime,paused:window.__wbBrowserLayout.audio.paused};
          });
          const evidence=JSON.stringify({width,height,theme,withDrawer,position,...geometry});
          assert(geometry.barWidth<=760&&geometry.barWidth<width-31,evidence);
          assert(Math.abs(geometry.barCenter-width/2)<=1,evidence); assert(Math.abs(geometry.bottom-40)<=1,evidence);
          assert.equal(geometry.radius,"999px",evidence); assert.notEqual(geometry.shadow,"none",evidence);
          assert(geometry.copyWidth<=720&&geometry.copyInside,evidence); assert(geometry.textCentered&&geometry.textFits,evidence);
          assert(geometry.lyricCenterError<=2&&geometry.lyricViewportInside,evidence);
          assert(geometry.wrapped&&geometry.textUnclipped,evidence);
          assert(!geometry.horizontalOverflow&&!geometry.stageOverflow,evidence);
          if(withDrawer) assert(geometry.drawerClearance>=10&&geometry.drawerOverlap,evidence);
          assert(geometry.same&&geometry.position===position&&geometry.paused,evidence);
        }
        if(output) await page.screenshot({path:path.join(output,`fullscreen-${width}-${theme}-${side??"closed"}.png`)});
        if(withDrawer) await page.getByLabel("关闭抽屉",{exact:true}).click();
      }
    }
  }
  await page.evaluate(() => window.__wbBrowserLayout.player.seek(12));
  await page.setViewportSize({width:1600,height:900});
  if(output) await page.screenshot({path:path.join(output,"browser-fullscreen.png")});
  await page.getByRole("button",{name:"退出全屏",exact:true}).click();
  await page.getByRole("button",{name:"返回",exact:true}).click();
  assert.notEqual(await page.evaluate(()=>getComputedStyle(document.documentElement).overflowY),"hidden");
  assert(await page.locator(".player-dock").isVisible());
  for(const [width,height] of [[1600,900],[960,640],[400,800]]) {
    await page.setViewportSize({width,height});
    await page.waitForTimeout(50);
    if(width>850) await assertSidebarCentered();
    const geometry=await page.evaluate(() => {
      const dock=document.querySelector(".player-dock"), d=dock.getBoundingClientRect(), sidebar=document.querySelector(".sidebar-shell").getBoundingClientRect();
      return {width:d.width,center:(d.left+d.right)/2,bottom:innerHeight-d.bottom,radius:getComputedStyle(dock).borderRadius,clearance:d.top-sidebar.bottom,reserved:parseInt(document.documentElement.style.getPropertyValue("--wb-player-dock-height")),height:d.height,overflow:document.documentElement.scrollWidth>innerWidth};
    });
    assert(geometry.width<=760&&Math.abs(geometry.center-width/2)<=1&&Math.abs(geometry.bottom-40)<=1,JSON.stringify(geometry));
    assert.equal(geometry.radius,"999px"); assert(geometry.clearance>=15); assert.equal(geometry.reserved,Math.ceil(geometry.height)); assert.equal(geometry.overflow,false);
  }
  await page.setViewportSize({width:1600,height:900});
  for(const theme of ["light","dark"]) {
    await page.evaluate(value => { document.documentElement.dataset.theme=value; },theme);
    await assertGlass(".player-dock");
    const timeColor=await page.locator(".player-dock .mp-time").first().evaluate(node => getComputedStyle(node).color);
    if(theme==="light") {
      const channels=timeColor.match(/[\d.]+/g).slice(0,3).map(Number);
      assert(channels.length===3&&channels.every(channel=>channel>=224),`Light glass needs outlined pale text: ${timeColor}`);
      console.log('Light dock foreground:',await assertGlassForeground(page,'.player-dock-song strong,.player-dock-song span,.player-dock .mp-time,.player-dock .mp-ctrl button'));
      await page.evaluate(()=>document.body.classList.add('reduce-transparency'));
      assert.equal(await page.locator('.player-dock').evaluate(node=>getComputedStyle(node).backdropFilter),'none');
      await assertReadableGlass(page,'.player-dock-song strong,.player-dock-song span,.player-dock .mp-time,.player-dock .mp-ctrl button');
      await page.evaluate(()=>document.body.classList.remove('reduce-transparency'));
    }
    if(output) await page.screenshot({path:path.join(output,`browser-dock-${theme}.png`)});
  }
  if(output) await page.screenshot({path:path.join(output,"browser-dock.png")});
  await page.getByTitle("打开正在播放").click();
  assert(await page.locator(".mp-mask:not(.hidden)").isVisible());
  assert.equal(await page.evaluate(()=>window.__wbBrowserLayout.audio===window.__wbBrowserLayout.player.audio&&window.__wbBrowserLayout.audio.currentTime===12),true);
  assert.deepEqual(errors,[]);
  console.log("PASS: hierarchy/pencil/reorder and local category/application SVGs; original transparent material and outlined foreground; flat contrast >=4.5 for reduced-transparency fallback, masked non-interactive rim, sidebar/capsules share 3px SVG refraction and RGB separation; original button styles; dark theme, reduced transparency/motion; existing cover/needle/lyrics/400-1920px/drawer clearance/fullscreen/dock checks; one real Audio, seek, close/reopen.");
} finally { await browser.close(); }
