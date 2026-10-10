// P4.4 layout verification against an idle development WebView. No DB/account writes.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const port = process.env.WB_TEST_CDP_PORT || "19227";
const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json());
const target = targets.find(value => value.type === "page" && value.url.startsWith("http://localhost:1420"));
assert(target, "Development WebView is unavailable");
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, { once:true }); socket.addEventListener("error", reject, { once:true }); });
let sequence = 0;
const pending = new Map();
socket.addEventListener("message", event => {
  const value = JSON.parse(event.data), request = pending.get(value.id);
  if (!request) return;
  pending.delete(value.id); clearTimeout(request.timer);
  if (value.error) request.reject(new Error(JSON.stringify(value.error))); else request.resolve(value.result);
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++sequence;
  const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 15000);
  pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }));
});
const evaluate = async expression => {
  const result = await send("Runtime.evaluate", { expression, awaitPromise:true, returnByValue:true, userGesture:true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
};
const wait = async expression => {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (await evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${expression}`);
};
const mode = process.argv[2] || "read";
try {
  if (mode === "read") {
    console.log(JSON.stringify(await evaluate(`(async()=>{const {player}=await import('/src/lib/player.ts');return {viewport:[innerWidth,innerHeight],primary:[...document.querySelectorAll('.primary-rail button')].map(button=>button.getAttribute('aria-label')),queues:['local','netease','kugou'].map(source=>player.queueFor(source).length),playing:player.playing,drawer:!!document.querySelector('.music-drawer'),dock:!!document.querySelector('.player-dock'),playerVisual:[...document.querySelectorAll('.mp-mask:not(.hidden)')].map(panel=>{const bg=panel.querySelector('.mp-bg'),arm=panel.querySelector('.mp-tonearm-arm');return {pure:panel.classList.contains('mp-pure'),background: bg? {phase:bg.dataset.artworkState,filter:getComputedStyle(bg).filter,opacity:getComputedStyle(bg).opacity}:null,artwork:panel.querySelector('.mp-cover-placeholder')?.dataset.artworkState,needle:arm?.classList.contains('engaged')?'engaged':'parked',recordWidth:panel.querySelector('.mp-record')?.getBoundingClientRect().width};}),lyricGeometry:[...document.querySelectorAll('.mp-mask:not(.hidden) .mp-lyric')].map(box=>{const row=box.querySelector('.on'),b=box.getBoundingClientRect(),r=row?.getBoundingClientRect();return {height:box.clientHeight,currentVisible:r? r.bottom>b.top&&r.top<b.bottom:false,centerError:r?Math.abs((r.top+r.bottom-b.top-b.bottom)/2):null,theme:document.documentElement.dataset.theme};}),scroll:[...document.querySelectorAll('.mp-mask,.music-stage,.mp-main,.mp-full,.mp-lyric')].map(node=>({class:node.className,height:node.clientHeight,content:node.scrollHeight,overflow:getComputedStyle(node).overflowY}))};})()`),null,2));
  } else {
    await evaluate(`(async()=>{
      const {player}=await import('/src/lib/player.ts');
      if(player.audio.src||['local','netease','kugou'].some(source=>player.queueFor(source).length))throw Error('Player is in use; skip native UI automation');
      if(!document.querySelector('.primary-rail'))throw Error('App is locked or not ready');
      const s=window.__wbLayoutSmoke={player,audio:player.audio,theme:document.documentElement.dataset.theme,interrupted:false,id:crypto.randomUUID()};
      s.input=event=>{if(event.isTrusted)s.interrupted=true;};
      window.addEventListener('pointerdown',s.input,true);window.addEventListener('keydown',s.input,true);
      s.guard=()=>{if(s.interrupted||['local','netease','kugou'].some(source=>player.queueFor(source).some(song=>song.id!==s.id)))throw Error('User activity detected; stop native UI automation');};
      return true;
    })()`);
    const output = process.env.WB_LAYOUT_OUTPUT_DIR;
    if (output) await mkdir(output, { recursive:true });
    const primary = await evaluate("[...document.querySelectorAll('.primary-rail button')].map(button=>button.getAttribute('aria-label'))");
    assert.deepEqual(primary, ["工作台", "常用应用", "应用", "Agent", "设置", "音乐播放器"]);
    await evaluate(`(()=>{const s=window.__wbLayoutSmoke;s.guard();document.querySelector('.primary-rail [aria-label="应用"]').click();return [...document.querySelectorAll('.nav-category')].every(group=>group.querySelector('.nav-cat')&&group.querySelector('.nav-third-level'));})()`);
    const appsLayout = await evaluate(`(()=>{const s=window.__wbLayoutSmoke;s.guard();const panel=document.querySelector('.auxiliary-rail');return {width:panel.getBoundingClientRect().width,edit:!!panel.querySelector('[aria-label="管理应用"]'),radius:getComputedStyle(panel).borderRadius};})()`);
    assert.equal(appsLayout.width, 200); assert.equal(appsLayout.edit, true); assert.equal(appsLayout.radius, "24px");
    await evaluate(`(async()=>{
      const s=window.__wbLayoutSmoke;s.guard();const b=new ArrayBuffer(44+8000*30*2),v=new DataView(b);
      const text=(offset,value)=>[...value].forEach((c,i)=>v.setUint8(offset+i,c.charCodeAt(0)));
      text(0,'RIFF');v.setUint32(4,b.byteLength-8,true);text(8,'WAVE');text(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,8000,true);v.setUint32(28,16000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);text(36,'data');v.setUint32(40,b.byteLength-44,true);
      s.url=URL.createObjectURL(new Blob([b],{type:'audio/wav'}));
      await s.player.setQueue([{id:s.id,source:'local',localUrl:s.url,name:'布局测试曲目',artist:'测试',album:'',pic:'',durationMs:30000}],0);
      s.guard();s.player.seek(12);if(s.player.playing)s.player.toggle();document.querySelector('.primary-rail [aria-label="音乐播放器"]').click();return true;
    })()`);
    await wait("!document.querySelector('.mp-mask').classList.contains('hidden')&&window.__wbLayoutSmoke.audio.readyState===4");
    await evaluate("window.__wbLayoutSmoke.guard();window.__wbLayoutSmoke.player.seek(12);true");
    for (const [width, height] of [[1280,840],[960,640],[1600,900]]) {
      await evaluate("window.__wbLayoutSmoke.guard();true");
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor:1, mobile:false });
      for (const theme of ["light", "dark"]) {
        await evaluate(`(()=>{const s=window.__wbLayoutSmoke;s.guard();document.documentElement.dataset.theme=${JSON.stringify(theme)};const panel=document.querySelector('.mp-mask');if(!document.querySelector('.music-drawer'))panel.querySelector('[title="列表"]').click();return true;})()`);
        await wait("document.querySelector('.music-drawer')?.getAnimations().every(animation=>animation.playState==='finished')");
        const geometry = await evaluate(`(()=>{const s=window.__wbLayoutSmoke;s.guard();const drawer=document.querySelector('.music-drawer'),bar=document.querySelector('.mp-bar'),rail=document.querySelector('.primary-rail'),d=drawer.getBoundingClientRect(),b=bar.getBoundingClientRect();return {clearance:b.top-d.bottom,drawerRadius:getComputedStyle(drawer).borderRadius,railRadius:getComputedStyle(rail).borderRadius,barRadius:getComputedStyle(bar).borderRadius,barHeight:b.height,measured:Number.parseInt(document.querySelector('.mp-mask').style.getPropertyValue('--music-bar-height')),same:s.audio===s.player.audio,position:s.audio.currentTime,paused:s.audio.paused,overflow:document.documentElement.scrollWidth>innerWidth};})()`);
        assert(geometry.clearance >= 9, JSON.stringify({width,height,theme,...geometry}));
        assert.equal(geometry.drawerRadius, geometry.railRadius); assert.equal(geometry.barRadius, "999px");
        assert.equal(geometry.measured, Math.ceil(geometry.barHeight)); assert.equal(geometry.same, true); assert.equal(geometry.position, 12); assert.equal(geometry.paused, true);
        assert.equal(geometry.overflow, false);
        if (output) { const screenshot = await send("Page.captureScreenshot", { format:"png" }); await writeFile(path.join(output,`layout-${width}-${theme}.png`),Buffer.from(screenshot.data,"base64")); }
        await evaluate(`(()=>{const s=window.__wbLayoutSmoke;s.guard();document.querySelector('.mp-bar-playlists').click();return true;})()`);
        assert.equal(await evaluate("document.querySelectorAll('.music-drawer').length===1&&document.querySelector('.music-drawer').getAttribute('aria-label')==='我的歌单'"), true);
        await evaluate("window.__wbLayoutSmoke.guard();document.querySelector('[aria-label=\"关闭抽屉\"]').click();true");
      }
    }
    await evaluate("window.__wbLayoutSmoke.guard();document.querySelector('.mp-top [title^=\"软件全屏\"]').click();true");
    await wait("!!document.querySelector('.mp-mask.mp-pure')");
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.mp-pure .mp-tabs')).display==='none'&&!!document.querySelector('.mp-full-copy .mp-lyric-panel')"),true);
    if (output) { const screenshot = await send("Page.captureScreenshot", { format:"png" }); await writeFile(path.join(output,"layout-fullscreen.png"),Buffer.from(screenshot.data,"base64")); }
    await evaluate("window.__wbLayoutSmoke.guard();document.querySelector('.mp-top [title^=\"软件全屏\"]').click();true");
    await evaluate("window.__wbLayoutSmoke.guard();document.querySelector('.mp-close').click();true");
    await wait("!!document.querySelector('.player-dock')");
    assert.equal(await evaluate("window.__wbLayoutSmoke.audio===window.__wbLayoutSmoke.player.audio&&window.__wbLayoutSmoke.audio.currentTime===12&&window.__wbLayoutSmoke.audio.paused"),true);
    console.log("PASS: native six-entry hierarchy, pencil, 24px drawers and capsule controls, measured drawer clearance at 960/1280/1600, light/dark, pure fullscreen, one Audio, paused seek and global dock.");
  }
} finally {
  if (mode !== "read") {
    await evaluate(`(()=>{const s=window.__wbLayoutSmoke;if(!s)return false;window.removeEventListener('pointerdown',s.input,true);window.removeEventListener('keydown',s.input,true);if(s.interrupted)return 'User activity: leave current UI and fixture untouched';document.documentElement.dataset.theme=s.theme;if(s.player.song?.id===s.id)s.player.clearQueue('local');if(s.url)URL.revokeObjectURL(s.url);delete window.__wbLayoutSmoke;return true;})()`).then(result => console.log("cleanup:",result)).catch(error => console.error("cleanup failed:",error.message));
    await send("Emulation.clearDeviceMetricsOverride").catch(() => {});
  }
  socket.close();
}
