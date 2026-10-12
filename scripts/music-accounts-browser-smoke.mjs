// Isolated account fixture; never reads or writes native credentials or the user database.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
const {chromium}=createRequire(import.meta.url)(process.env.WB_PLAYWRIGHT_PATH || 'playwright');
const browser=await chromium.launch({channel:'msedge',headless:true});
try {
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  await context.addInitScript(()=>{
    localStorage.setItem('wb_agent_open','0');let next=0;
    const accounts={netease:{status:'verified',configured:true},kugou:{status:'unconfigured',configured:false},qqmusic:{status:'unverified',configured:true}};
    window.__accountFixture={accounts,writes:[]};
    window.__TAURI_INTERNALS__={transformCallback:()=>++next,unregisterCallback(){},invoke:async(command,args={})=>{
      if(command==='plugin:sql|load')return args.db;
      if(command==='plugin:sql|select')return [];
      if(command==='plugin:sql|execute')return {rowsAffected:1,lastInsertId:1};
      if(command==='plugin:event|listen')return ++next;
      if(command==='library_list')return {roots:[],tracks:[]};
      if(command==='playlist_list'||command==='playlist_items'||command==='system_player_connect')return [];
      if(command==='music_account_status')return {...accounts[args.platform]};
      if(command==='set_music_cookie'){
        window.__accountFixture.writes.push(args.platform);
        accounts[args.platform]={status:args.cookie?'verifying':'unconfigured',configured:!!args.cookie};
        if(args.cookie)setTimeout(()=>{accounts[args.platform]={status:args.platform==='qqmusic'?'unverified':'verified',configured:true,checked_at:1};},1200);
        return;
      }
      if(command==='default_task_file')return '';
      return false;
    }};
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}};
  });
  const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto('http://localhost:1420');
  await page.getByRole('navigation',{name:'主入口'}).getByRole('button',{name:'音乐播放器',exact:true}).click();
  await page.getByText('账号',{exact:true}).click();
  const qq=page.getByLabel('QQ音乐账号'),kg=page.getByLabel('酷狗账号'),ne=page.getByLabel('网易云账号');
  await ne.getByText('已验证 · 账号有效',{exact:true}).waitFor();await kg.getByText('未配置',{exact:true}).waitFor();
  await qq.getByText('已保存/未验证',{exact:true}).waitFor();
  const qqInput=qq.getByPlaceholder('QQ音乐完整 Cookie（uin / qqmusic_key）');
  await qqInput.fill('uin=123; qqmusic_key=fixture-only');await qq.getByText('保存',{exact:true}).click();
  await qq.getByText('验证中…',{exact:true}).waitFor();assert(await qq.getByText('保存',{exact:true}).isDisabled());
  await qq.getByText('已保存/未验证',{exact:true}).waitFor();
  assert.equal(await qqInput.inputValue(),'uin=123; qqmusic_key=fixture-only');
  assert.equal(await page.locator('[role="alert"]').count(),0);
  await page.getByText('账号已保存，但暂无法在线验证（可能受网络或风控影响）',{exact:true}).waitFor();
  await kg.getByPlaceholder('酷狗网页版 Cookie（可选，提升直链成功率）').fill('userid=123; token=old; token=new');
  await kg.getByText('保存',{exact:true}).click();await kg.getByText('验证中…',{exact:true}).waitFor();
  await kg.getByText('已验证 · 账号有效',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.__accountFixture.writes),['qqmusic','kugou']);
  const output=process.env.WB_LAYOUT_OUTPUT_DIR;
  if(output){await mkdir(output,{recursive:true});for(const theme of ['light','dark']){
    await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;},theme);
    await page.screenshot({path:path.join(output,`accounts-${theme}.png`)});
  }}
  assert.deepEqual(errors,[]);
  console.log('PASS: saved before verification; verifying disables buttons; rejected QQ retains input and shows gentle Toast; duplicate Kugou input saved; async green status; light/dark; no native credentials touched.');
}finally{await browser.close();}
