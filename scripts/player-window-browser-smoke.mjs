import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { installAgentFixture } from './agent-browser-fixture.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.WB_PLAYWRIGHT_PATH||'playwright');
const output=process.env.WB_UI_OUTPUT;assert(output);await mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
const report={scenarios:[],errors:[]};
try {
  for(const [width,height] of [[1440,900],[960,640]]) for(const dark of [false,true]) {
    const context=await browser.newContext({viewport:{width,height}});
    await context.addInitScript(installAgentFixture,{dark});
    await context.addInitScript(()=>{
      localStorage.setItem('wb_agent_open','0');localStorage.setItem('wb_chat_channel','api');
      localStorage.setItem('wb_pet_pos',JSON.stringify({x:8,y:64}));
      window.__full=false;window.__fullCalls=[];window.__max=true;window.__windowCalls=[];
      const invoke=window.__TAURI_INTERNALS__.invoke;
      window.__TAURI_INTERNALS__.invoke=async(command,args)=>{
        if(command==='plugin:window|is_maximized')return window.__max;
        if(command==='plugin:window|maximize'){window.__max=true;window.__windowCalls.push('maximize');return;}
        if(command==='plugin:window|unmaximize'){window.__max=false;window.__windowCalls.push('unmaximize');return;}
        if(command==='plugin:window|is_fullscreen')return window.__full;
        if(command==='plugin:window|set_fullscreen'){window.__full=args.value;window.__fullCalls.push(args.value);window.__windowCalls.push(`full:${args.value}`);return;}
        if(command==='plugin:window|close'){window.__windowCalls.push('close');return;}
        if(command==='library_list')return {roots:[],tracks:[]};
        if(command==='playlist_list'||command==='playlist_items')return [];
        if(command==='music_account_status')return {status:'unconfigured',configured:false};
        return invoke(command,args);
      };
    });
    const page=await context.newPage();page.on('pageerror',e=>report.errors.push(e.message));
    const shot=async name=>page.screenshot({path:`${output}/${dark?'dark':'light'}-${width}-${name}.png`});
    await page.goto(process.env.WB_UI_URL||'http://127.0.0.1:1423');
    const nav=page.getByRole('navigation',{name:'主入口'});
    await nav.getByRole('button',{name:'音乐播放器',exact:true}).click();
    const returnButton=page.getByRole('button',{name:'返回',exact:true});
    const hiddenChrome=async()=>{
      assert.equal(await page.locator('.window-chrome').evaluate(el=>getComputedStyle(el).display),'none');
      const button=await returnButton.boundingBox();
      assert(button&&button.x<64&&button.y<80&&button.width>=66,JSON.stringify(button));
    };
    for(const label of ['网易云','酷狗','QQ音乐','本地曲库']){
      await page.locator('.mp-tabs').getByRole('button',{name:label,exact:true}).click();
      await hiddenChrome();await shot(label);
    }
    await page.locator('.mp-tabs').getByRole('button',{name:'网易云',exact:true}).click();
    await page.locator('.mp-tabs').getByRole('button',{name:'账号',exact:true}).click();
    await page.getByRole('dialog',{name:'音乐账号'}).waitFor();await hiddenChrome();await shot('accounts');
    await page.getByLabel('关闭账号面板').click();
    await page.locator('.mp-tabs').getByRole('button',{name:'我的歌单',exact:true}).click();
    await hiddenChrome();await shot('playlists');await page.keyboard.press('Escape');
    await page.locator('.mp-full-toggle').click();await page.locator('.mp-pure').waitFor();
    assert.equal(await page.evaluate(()=>window.__full),true);await hiddenChrome();
    const box=await page.locator('.mp-mask').boundingBox();assert.deepEqual(box,{x:0,y:0,width,height});
    await page.mouse.move(1,height/2);
    const alignedControls=await page.locator('.mp-pure .mp-top :is(.mp-close,.mp-full-toggle)').evaluateAll(nodes=>nodes.map(node=>{
      const box=node.getBoundingClientRect(), style=getComputedStyle(node);
      return {x:box.x,centerY:box.y+box.height/2,height:box.height,glass:[style.backgroundColor,style.border,style.boxShadow,style.backdropFilter,style.borderRadius,style.fontSize]};
    }));
    const [back,exit]=alignedControls;
    assert(back.x<64&&exit.x>width/2&&Math.abs(back.centerY-exit.centerY)<1&&back.height===exit.height,JSON.stringify(alignedControls));
    assert.deepEqual(back.glass,exit.glass);assert(back.glass[3].includes('blur(8px)'));
    await shot('fullscreen');await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!window.__full);assert.equal(await page.locator('.mp-pure').count(),0);
    await page.locator('.mp-full-toggle').click();await page.locator('.mp-pure').waitFor();
    const returnRect=await returnButton.boundingBox();
    await returnButton.click();await page.locator('.mp-mask.hidden').waitFor({state:'attached'});
    await page.mouse.click(returnRect.x+returnRect.width/2,returnRect.y+returnRect.height/2);
    assert.equal(await page.evaluate(()=>window.__full),false);assert(await page.locator('.window-controls').isVisible());
    assert.deepEqual(await page.evaluate(()=>window.__fullCalls),[true,false,true,false]);await shot('restored');
    assert.deepEqual(await page.evaluate(()=>window.__windowCalls),['full:true','full:false','full:true','full:false']);
    await nav.getByRole('button',{name:'Agent',exact:true}).click();await page.locator('.pet-wrap').waitFor();
    const initial=await page.locator('.pet-wrap').evaluate(el=>el.style.transform);
    assert.notEqual(initial,'translate(8px, 64px)');
    await shot('pet-default');
    const pet=page.locator('.pet-video:visible').first();const rect=await pet.boundingBox();
    await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);await page.mouse.down();
    await page.mouse.move(rect.x+rect.width/2-180,rect.y+rect.height/2-100,{steps:8});await page.mouse.up();
    const dragged=await page.locator('.pet-wrap').evaluate(el=>el.style.transform);assert.notEqual(dragged,initial);
    await nav.getByRole('button',{name:'设置',exact:true}).click();
    await nav.getByRole('button',{name:'Agent',exact:true}).click();await page.locator('.pet-wrap').waitFor();
    assert.equal(await page.locator('.pet-wrap').evaluate(el=>el.style.transform),dragged);await shot('pet-retained');
    await page.reload();await nav.getByRole('button',{name:'Agent',exact:true}).click();await page.locator('.pet-wrap').waitFor();
    assert.equal(await page.locator('.pet-wrap').evaluate(el=>el.style.transform),initial);
    report.scenarios.push({width,height,dark,systemControlsHidden:true,nativeCallsAndRestore:true,viewportCovered:true,petDragRetained:true,petRestartReset:true});
    await context.close();
  }
  assert.deepEqual(report.errors,[]);
}catch(error){report.failure=String(error);const page=browser.contexts().flatMap(c=>c.pages())[0];if(page)await page.screenshot({path:output+'/failure.png'});throw error;}
finally{await writeFile(output+'/report.json',JSON.stringify(report,null,2));await browser.close();}
console.log(JSON.stringify(report,null,2));
