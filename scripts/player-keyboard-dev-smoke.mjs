// Actual WebView2 keyboard defaults via CDP Input, with silent session audio.
// Requires idle/empty queues. No accounts, library rows or media files are changed.
import assert from "node:assert/strict";
import { utimes } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const port = process.env.WB_TEST_CDP_PORT ?? "19224";
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = targets.find(t => t.type === "page" && /^http:\/\/localhost:1420\//.test(t.url));
assert(target, "Development WebView not found");
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});
let sequence = 0;
const pending = new Map();
socket.addEventListener("message", event => {
  const value = JSON.parse(event.data), item = pending.get(value.id);
  if (!item) return;
  pending.delete(value.id); clearTimeout(item.timer);
  if (value.error) item.reject(new Error(JSON.stringify(value.error))); else item.resolve(value.result);
});
const send = (method, params) => new Promise((resolve, reject) => {
  const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 15000);
  pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }));
});
const evaluate = async expression => {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
};
const wait = async expression => {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error("WebView condition timed out: " + expression);
};
const rawKey = async (key, type, autoRepeat = false) => {
  const code = key === " " ? "Space" : key;
  const number = key === " " ? 32 : key === "ArrowLeft" ? 37 : 39;
  await send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: number, nativeVirtualKeyCode: number,
    ...(key === " " && type === "keyDown" ? { text: " " } : {}), autoRepeat });
};
const press = async key => { await rawKey(key, "keyDown"); await rawKey(key, "keyUp"); };
const state = () => evaluate(`(()=>{const f=window.__wbKeyboardSmoke,p=f.player;return {
  playing:p.playing,index:p.index,position:p.audio.currentTime,sameAudio:p.audio===f.audio,
  focusSame:document.activeElement===f.focus,queueOpen:!!document.querySelector('.mp-list'),mediaError:!!p.audio.error};})()`);
let prepared = false;
const runId = randomUUID();
try {
  prepared = true;
  await evaluate(`(async()=>{
    const {player}=await import('/src/lib/player.ts');
    if(player.audio.src || ['netease','kugou','local'].some(s=>player.queueFor(s).length))throw Error('Use idle player with empty queues');
    if(window.__wbKeyboardSmoke || window.__wbSystemSmoke)throw Error('Existing fixture found');
    const root=document.querySelector('.mp-mask');if(!root)throw Error('Unlock the application first');
    const rate=8000,bytes=new ArrayBuffer(44+rate*180*2),v=new DataView(bytes);
    const str=(o,t)=>{for(let i=0;i<t.length;i++)v.setUint8(o+i,t.charCodeAt(i))};
    str(0,'RIFF');v.setUint32(4,bytes.byteLength-8,true);str(8,'WAVEfmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);
    v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);
    str(36,'data');v.setUint32(40,bytes.byteLength-44,true);
    const url=URL.createObjectURL(new Blob([bytes],{type:'audio/wav'})),prefix='p4-keyboard-'+crypto.randomUUID();
    window.__wbKeyboardSmoke={runId:${JSON.stringify(runId)},player,audio:player.audio,url,prefix,source:player.queueSource,wasOpen:!root.classList.contains('hidden'),theme:document.documentElement.dataset.theme,initialFocus:document.activeElement,queueOpen:!!document.querySelector('.mp-list')};
    await player.setQueue([0,1].map(i=>({source:'local',id:prefix+i,name:prefix+i,artist:'',album:'',pic:'',localUrl:url,durationMs:180000})),0);
    const find=t=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===t);
    if(root.classList.contains('hidden')){if(!find('打开播放器'))find('音乐播放器').click();await new Promise(r=>setTimeout(r,30));find('打开播放器').click();}
    return true;
  })()`);
  await wait(`!!globalThis[Symbol.for('personal-workbench.player-keyboard')] && window.__wbKeyboardSmoke.player.audio.readyState>=3`);
  for (const theme of ["dark", "light"]) {
    await evaluate(`(()=>{const f=window.__wbKeyboardSmoke;document.documentElement.dataset.theme=${JSON.stringify(theme)};f.player.seek(30);if(!f.player.playing)f.player.toggle();f.focus=document.querySelector('button[title="列表"]');f.focus.focus();})()`);
    await wait(`window.__wbKeyboardSmoke.player.playing`);
    const before = await state();
    await press(" "); const paused = await state();
    assert.equal(paused.playing, false); assert.equal(paused.focusSame, true); assert.equal(paused.queueOpen, before.queueOpen);
    assert(Math.abs(paused.position - before.position) < 1);
    await press(" "); await wait(`window.__wbKeyboardSmoke.player.playing`);
    assert((await state()).position < before.position + 2, "Resume must retain seek");
    await press("ArrowRight"); await wait(`window.__wbKeyboardSmoke.player.index===1 && !window.__wbKeyboardSmoke.player.loading`);
    await press("ArrowLeft"); await wait(`window.__wbKeyboardSmoke.player.index===0 && !window.__wbKeyboardSmoke.player.loading`);
    assert.equal((await state()).focusSame, true); assert.equal((await state()).sameAudio, true);
    console.log(`PASS ${theme}: first space, arrows, focus, no button click, same Audio and seek`);
  }

  await rawKey(" ", "keyDown");
  for (let i = 0; i < 3; i++) await rawKey(" ", "keyDown", true);
  await rawKey(" ", "keyUp"); assert.equal((await state()).playing, false);
  await press(" "); await wait(`window.__wbKeyboardSmoke.player.playing`);
  console.log("PASS held key toggles once, keyup does not toggle again");

  await evaluate(`(()=>{const input=document.querySelector('.mp-search input');if(!input || input.value)throw Error('Use empty online search input');window.__wbKeyboardSmoke.search=input;input.focus();})()`);
  await send("Input.insertText", { text: "Good" }); await press(" "); await send("Input.insertText", { text: "Things" });
  assert.equal(await evaluate(`window.__wbKeyboardSmoke.search.value`), "Good Things");
  await press("ArrowLeft"); assert.equal(await evaluate(`window.__wbKeyboardSmoke.search.selectionStart`), 10);
  assert.equal((await state()).playing, true); assert.equal((await state()).index, 0);
  await evaluate(`(()=>{const f=window.__wbKeyboardSmoke;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(f.search,'');f.search.dispatchEvent(new Event('input',{bubbles:true}));f.player.toggle();f.player.seek(20);})()`);
  await wait(`document.querySelector('.mp-seek').value==='20'`);
  await evaluate(`document.querySelector('.mp-seek').focus()`); await press("ArrowRight");
  assert(Math.abs((await state()).position - 20.5) < 0.01); assert.equal((await state()).index, 0);
  console.log("PASS real search inserts space/moves caret; slider arrows seek rather than switch track");

  const point = await evaluate(`(()=>{const r=document.querySelector('.mp-disc').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...point });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...point });
  await evaluate(`window.__wbKeyboardSmoke.focus=document.activeElement`); await press(" ");
  await wait(`window.__wbKeyboardSmoke.player.playing`); assert.equal((await state()).focusSame, true);
  console.log("PASS first key after clicking noninteractive player content retains focus");

  await evaluate(`document.querySelector('.mp-close').click()`); await wait(`document.querySelector('.mp-mask').classList.contains('hidden')`);
  await press(" "); assert.equal((await state()).playing, true);
  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='打开播放器').click()`);
  await wait(`!!globalThis[Symbol.for('personal-workbench.player-keyboard')]`);
  await evaluate(`(()=>{const f=window.__wbKeyboardSmoke;f.focus=document.querySelector('button[title="列表"]');f.focus.focus();})()`);
  await press(" "); assert.equal((await state()).playing, false);
  console.log("PASS close releases ordinary keys; reopen handles each press once");

  // Touch only this source's timestamp to exercise genuine Vite HMR, preserving
  // its exact contents. The audio module is deliberately not replaced.
  await evaluate(`window.__wbKeyboardSmoke.oldOwner=globalThis[Symbol.for('personal-workbench.player-keyboard')]`);
  const source = fileURLToPath(new URL("../src/lib/playerKeyboard.ts", import.meta.url));
  await utimes(source, new Date(), new Date());
  await wait(`(()=>{const o=globalThis[Symbol.for('personal-workbench.player-keyboard')];return !!o&&o!==window.__wbKeyboardSmoke.oldOwner})()`);
  await evaluate(`(()=>{const f=window.__wbKeyboardSmoke;f.oldOwner.dispose();f.focus=document.querySelector('button[title="列表"]');f.focus.focus();})()`);
  await press(" "); await wait(`window.__wbKeyboardSmoke.player.playing`);
  assert.equal((await state()).sameAudio, true); assert.equal((await state()).focusSame, true);
  console.log("PASS actual Vite keyboard-module HMR, late old disposal, single action and same Audio");
} finally {
  try { if (prepared) {
    const cleaned = await evaluate(`(()=>{const f=window.__wbKeyboardSmoke;if(!f||f.runId!==${JSON.stringify(runId)})return false;const p=f.player;
      if(!p.queueFor('local').every(s=>s.id.startsWith(f.prefix)))throw Error('User changed queue; refusing cleanup');
      p.clearQueue('local');p.playbackSource=f.source;p.emit();URL.revokeObjectURL(f.url);
      if(f.search?.isConnected&&['','Good','Good ','Good Things'].includes(f.search.value)){Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(f.search,'');f.search.dispatchEvent(new Event('input',{bubbles:true}));}
      if(f.theme===undefined)delete document.documentElement.dataset.theme;else document.documentElement.dataset.theme=f.theme;
      if(!f.wasOpen && !document.querySelector('.mp-mask').classList.contains('hidden'))document.querySelector('.mp-close').click();
      if(f.initialFocus?.isConnected)f.initialFocus.focus({preventScroll:true});delete window.__wbKeyboardSmoke;return true;})()`);
    if (cleaned) console.log("PASS own session fixtures cleaned; library and accounts untouched");
  }} finally { socket.close(); }
}
