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
      localStorage.setItem('wb_chat_channel','api');localStorage.setItem('wb_agent_open','0');
      const invoke=window.__TAURI_INTERNALS__.invoke;let maximized=true;
      window.__windowActions=[];
      window.__TAURI_INTERNALS__.invoke=async(command,args)=>{
        if(command==='plugin:window|is_maximized') return maximized;
        if(command.startsWith('plugin:window|')) {window.__windowActions.push(command);if(command.endsWith('|toggle_maximize'))maximized=!maximized;return null;}
        return invoke(command,args);
      };
    });
    const page=await context.newPage();page.on('pageerror',e=>report.errors.push(e.message));
    await page.goto(process.env.WB_UI_URL||'http://127.0.0.1:1423');
    await page.addStyleTag({content:'.pet-wrap{display:none!important}'});
    const shot=async name=>page.screenshot({path:`${output}/${dark?'dark':'light'}-${width}-${name}.png`});
    const bg=async selector=>page.locator(selector).first().evaluate(el=>({color:getComputedStyle(el).backgroundColor,image:getComputedStyle(el).backgroundImage}));
    const palette=async selector=>{const b=await bg(selector);if(!dark){assert.equal(b.color,'rgb(255, 255, 255)');assert.equal(b.image,'none');}else assert(b.image.includes('gradient'));};
    await page.getByRole('button',{name:'还原窗口',exact:true}).click();
    await page.getByRole('button',{name:'最大化窗口',exact:true}).click();
    await page.getByRole('button',{name:'最小化窗口',exact:true}).click();
    await page.getByRole('button',{name:'关闭窗口',exact:true}).click();
    const actions=await page.evaluate(()=>window.__windowActions);
    assert.deepEqual(actions,['plugin:window|toggle_maximize','plugin:window|toggle_maximize','plugin:window|minimize','plugin:window|close']);
    await page.getByRole('navigation',{name:'主入口'}).getByRole('button',{name:'Agent',exact:true}).click();
    await page.getByRole('button',{name:'助手设置',exact:true}).waitFor();await palette('.agent-panel');
    await page.waitForFunction(()=>document.querySelector('.chat-input'));
    assert(await page.locator('.agent-composer').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight));
    assert(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1),'Agent must not scroll the entire app');
    await shot('chat');
    await page.getByRole('button',{name:'助手设置',exact:true}).click();
    await page.waitForTimeout(240);await palette('.agent-profile-dialog');
    const dialog=page.getByRole('dialog',{name:'助手设置',exact:true});
    const rect=await dialog.boundingBox();
    assert(Math.abs(rect.x+rect.width/2-width/2)<1);assert(Math.abs(rect.y+rect.height/2-height/2)<1);
    assert(rect.y>=30 && rect.y+rect.height<=height-30);
    await page.getByLabel('助手名字',{exact:true}).fill('未保存的名字');await shot('profile');
    await page.getByRole('button',{name:'记忆管理',exact:true}).click();
    assert.equal(await page.locator('.agent-profile-body').evaluate(el=>getComputedStyle(el).animationName),'agent-page-enter');
    await page.waitForTimeout(220);assert.deepEqual(await dialog.boundingBox(),rect);await shot('memory');
    await page.getByRole('button',{name:'名字与形象',exact:true}).click();assert.equal(await page.getByLabel('助手名字',{exact:true}).inputValue(),'未保存的名字');
    await page.evaluate(()=>document.body.classList.add('reduce-transparency'));await palette('.agent-profile-dialog');await palette('.agent-panel');
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.getByRole('button',{name:'记忆管理',exact:true}).click();
    assert.equal(await page.locator('.agent-profile-body').evaluate(el=>getComputedStyle(el).animationName),'none');
    await page.getByRole('button',{name:'关闭助手设置',exact:true}).click();
    await page.getByRole('navigation',{name:'主入口'}).getByRole('button',{name:'工作台',exact:true}).click();
    await page.getByRole('navigation',{name:'工作台子项'}).getByRole('button',{name:'今日',exact:true}).click();
    await page.getByTitle('Agent 抽屉',{exact:true}).click();await palette('.agent-drawer');
    await page.locator('.agent-drawer .chat-input').waitFor();await shot('drawer');
    assert(await page.locator('.agent-drawer .agent-composer').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight));
    assert.equal(await page.locator('.agent-drawer').evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
    report.scenarios.push({width,height,dark,centered:true,stableTabs:true,draftKept:true,reducedMotion:true,opaqueSurface:true,windowControls:true});
    await context.close();
  }
  assert.deepEqual(report.errors,[]);
} catch(error) { report.failure=String(error);const page=browser.contexts().flatMap(c=>c.pages())[0];if(page)await page.screenshot({path:output+'/failure.png'});throw error; }
finally {await writeFile(output+'/report.json',JSON.stringify(report,null,2));await browser.close();}
console.log(JSON.stringify(report,null,2));
