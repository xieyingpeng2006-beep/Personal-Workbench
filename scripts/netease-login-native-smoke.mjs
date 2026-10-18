import {createRequire} from 'node:module';
import {writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.WB_PLAYWRIGHT_PATH||'playwright');
const output=process.env.WB_UI_OUTPUT;
if(!output)throw Error('Set WB_UI_OUTPUT');
const browser=await chromium.connectOverCDP('http://127.0.0.1:19227');
try{
 const page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith('http://localhost:1420'));
 if(!page)throw Error('Developer main WebView missing');
 if(await page.locator('[aria-modal="true"]').count())throw Error('User dialog already open; leaving it intact');
 const start=await page.evaluate(async()=>{
  const {invoke}=await import('/node_modules/@tauri-apps/api/core.js');
  const state=await invoke('netease_login_status');
  if(['waiting','saving'].includes(state.phase))throw Error('User login already in progress');
  const {player}=await import('/src/lib/player.ts');window.__loginAudio={audio:player.audio,src:player.audio.src,queue:player.queue,index:player.index,paused:player.audio.paused};
  const status=await invoke('music_account_status',{platform:'netease'});return {revision:status.revision,phase:state.phase};
 });
 if(await page.locator('.mp-mask').evaluate(el=>el.classList.contains('hidden')))await page.getByRole('button',{name:'音乐播放器',exact:true}).click();
 await page.getByRole('button',{name:'账号',exact:true}).click();
 await page.locator('.music-account-panel').waitFor();
 await page.screenshot({path:`${output}/native-panel.png`});
 await page.getByRole('button',{name:/打开官方登录窗口/}).click();
 await page.getByText('等待扫码中…').waitFor();
 await page.waitForTimeout(2000);
 const loginPage=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith('https://music.163.com'));
 let official={debugPageVisible:!!loginPage};
 if(loginPage){await loginPage.waitForLoadState('domcontentloaded',{timeout:15000}).catch(()=>{});official={...official,url:loginPage.url(),title:await loginPage.title()};await loginPage.screenshot({path:`${output}/native-official.png`});}
 await page.getByRole('button',{name:'取消登录',exact:true}).click();
 await page.getByText('已取消登录').waitFor();
 const end=await page.evaluate(async()=>{const {invoke}=await import('/node_modules/@tauri-apps/api/core.js');const {player}=await import('/src/lib/player.ts');const f=window.__loginAudio;const status=await invoke('music_account_status',{platform:'netease'});return {revision:status.revision,audioPreserved:f.audio===player.audio&&f.src===player.audio.src&&f.queue===player.queue&&f.index===player.index&&f.paused===player.audio.paused,state:await invoke('netease_login_status')};});
 assert.equal(start.revision,end.revision);assert(end.audioPreserved);assert.equal(end.state.phase,'cancelled');
 await writeFile(`${output}/native-report.json`,JSON.stringify({start,end,official},null,2));console.log(JSON.stringify({audioPreserved:end.audioPreserved,credentialsUnchanged:start.revision===end.revision,official,phase:end.state.phase}));
}finally{await browser.close();}
