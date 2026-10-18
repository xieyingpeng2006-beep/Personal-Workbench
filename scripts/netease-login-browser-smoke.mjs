import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.WB_PLAYWRIGHT_PATH || 'playwright');
const output = process.env.WB_UI_OUTPUT;
if (!output) throw Error('Set WB_UI_OUTPUT');
await mkdir(output, {recursive:true});
const browser = await chromium.launch({channel:'msedge',headless:true});
const page = await browser.newPage();
const errors=[]; page.on('pageerror',e=>errors.push(e.message));
await page.addInitScript(()=>{
  let seq=0; const callbacks={}; const listeners={};
  window.__login={sessionId:'fixture',sequence:0,phase:'idle'};
  window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
  window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}}, transformCallback:cb=>{callbacks[++seq]=cb; return seq;}, unregisterCallback:id=>delete callbacks[id],
    invoke:async(command,args={})=>{
      if(command==='plugin:event|listen'){listeners[args.event]=callbacks[args.handler];return ++seq;}
      if(command==='plugin:sql|load')return args.db;
      if(command==='plugin:sql|select')return [];
      if(command==='plugin:sql|execute')return {rowsAffected:1,lastInsertId:1};
      if(command==='system_player_connect'||command==='playlist_list')return [];
      if(command==='music_account_status')return {status:'unconfigured',configured:false};
      if(command==='netease_login_status')return window.__login;
      if(command==='open_netease_login_webview'){window.__login={sessionId:'fixture',sequence:1,phase:'waiting'}; return window.__login;}
      if(command==='backgrounds_read')return {app:null,player:null};
      if(command==='library_list')return {tracks:[],roots:[]};
      if(command==='default_task_file')return '';
      if(command==='lyric_state')return {binding:null,cache:null,generation:0};
      if(command==='has_music_cookie'||command==='has_api_key')return false;
      return null;
    }};
  window.__saved=()=>{window.__login={sessionId:'fixture',sequence:3,phase:'saved'};listeners['netease-login-state']?.({payload:window.__login});};
});
const report=[];
try {
  await page.goto(process.env.WB_LAYOUT_URL||'http://localhost:1420');
  await page.getByRole('button',{name:'音乐播放器',exact:true}).click();
  await page.getByRole('button',{name:'账号',exact:true}).click();
  for(const theme of ['light','dark']) for(const [width,height] of [[1440,900],[800,600],[390,720]]){
    await page.setViewportSize({width,height});
    await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
    const metrics=await page.locator('.music-account-panel').evaluate(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,scrollWidth:el.scrollWidth,clientWidth:el.clientWidth};});
    assert(metrics.left>=0&&metrics.right<=width+1&&metrics.top>=0&&metrics.bottom<=height+1);
    assert(metrics.scrollWidth<=metrics.clientWidth+1);
    await page.screenshot({path:`${output}/${theme}-${width}.png`}); report.push({theme,width,height,metrics});
  }
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole('button',{name:/打开官方登录窗口/}).click();
  await page.getByText('等待扫码中…').waitFor();
  await page.screenshot({path:`${output}/waiting.png`});
  await page.evaluate(()=>window.__saved());
  await page.getByText('登录会话已保存').waitFor();
  await page.screenshot({path:`${output}/saved.png`});
  await writeFile(`${output}/report.json`,JSON.stringify({report,errors},null,2));assert.equal(errors.length,0,JSON.stringify(errors));
  console.log('PASS: light/dark desktop and narrow layouts, waiting and saved states, no page errors');
}finally{await browser.close();}
