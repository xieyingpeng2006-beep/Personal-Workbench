import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { installAgentFixture } from './agent-browser-fixture.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.WB_PLAYWRIGHT_PATH||'playwright');
const output=process.env.WB_UI_OUTPUT;assert(output);await mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
const report={scenarios:[],errors:[]};
try {
  for(const [width,height] of [[1440,900],[960,640]]) for(const dark of [false,true]) for(const wallpaper of [false,true]) {
    const context=await browser.newContext({viewport:{width,height}});
    await context.addInitScript(installAgentFixture,{dark});
    await context.addInitScript(({wallpaper})=>{
      localStorage.setItem('wb_agent_open','0');localStorage.setItem('wb_chat_channel','api');
      const invoke=window.__TAURI_INTERNALS__.invoke;
      const url='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#101e31"/><stop offset=".45" stop-color="#7ccde7"/><stop offset="1" stop-color="#f4f7fa"/></linearGradient></defs><path fill="url(#g)" d="M0 0h1440v900H0z"/><path fill="#f9e9ca" d="M120 100L1440 380v150L0 270z"/><path fill="#13293c" d="M0 600l1440-350v120L0 780z"/></svg>');
      window.__TAURI_INTERNALS__.invoke=async(command,args)=>{
        if(command==='backgrounds_read')return {app:wallpaper?{entry:{path:'synthetic.svg',kind:'image',width:1440,height:900,bytes:100,modified:0},url,error:null}:null,player:null};
        if(command==='plugin:window|is_maximized')return true;
        return invoke(command,args);
      };
    },{wallpaper});
    const page=await context.newPage();page.on('pageerror',e=>report.errors.push(e.message));
    const shot=async name=>page.screenshot({path:`${output}/${dark?'dark':'light'}-${width}-${wallpaper?'wallpaper':'plain'}-${name}.png`});
    await page.goto(process.env.WB_UI_URL||'http://127.0.0.1:1423');
    await page.addStyleTag({content:'.pet-wrap{display:none!important}'});
    await page.getByRole('button',{name:'快速添加待办',exact:true}).waitFor();
    if(wallpaper)await page.waitForFunction(()=>[...document.querySelectorAll('.chrome-surface')].every(el=>el.dataset.liquidGlass==='ready'));
    const header=await page.evaluate(()=>{
      const rect=s=>document.querySelector(s).getBoundingClientRect().toJSON();
      return {identity:rect('.topbar-identity'),actions:rect('.topbar-actions'),controls:rect('.window-controls'),
        titleSize:parseFloat(getComputedStyle(document.querySelector('.topbar h1')).fontSize),dateSize:parseFloat(getComputedStyle(document.querySelector('.today-sub')).fontSize),
        weight:getComputedStyle(document.querySelector('.topbar h1')).fontWeight,
        filter:getComputedStyle(document.querySelector('.window-controls')).backdropFilter,
        glass:document.querySelector('.window-controls').hasAttribute('data-liquid-glass')};
    });
    assert(header.titleSize>=18 && header.titleSize-header.dateSize>=6);assert(+header.weight>=700);
    assert.equal(header.identity.height,36);assert.equal(header.actions.height,36);assert.equal(header.controls.height,36);
    assert(Math.abs(header.identity.y-header.actions.y)<1 && Math.abs(header.actions.y-header.controls.y)<1);
    assert(header.identity.x+header.identity.width<=header.actions.x);assert(header.actions.x+header.actions.width<header.controls.x);
    assert.equal(header.glass,wallpaper);if(wallpaper)assert(header.filter.includes('url('));
    const clock = page.locator('.topbar-time');
    const clockText = await clock.textContent();
    const glassBefore = await page.locator('.topbar-identity').evaluate(el => el.style.getPropertyValue('--liquid-filter'));
    assert.match(clockText, /^\d{2}:\d{2}:\d{2}$/);
    assert.equal(await clock.evaluate(el => getComputedStyle(el).fontVariantNumeric), 'tabular-nums');
    await page.waitForFunction(initial => document.querySelector('.topbar-time').textContent !== initial, clockText);
    assert.deepEqual(await page.locator('.topbar-identity').boundingBox(), {
      x:header.identity.x, y:header.identity.y, width:header.identity.width, height:header.identity.height,
    });
    assert.equal(await page.locator('.topbar-identity').evaluate(el => el.style.getPropertyValue('--liquid-filter')), glassBefore);
    assert(await clock.evaluate(el => {
      const time=el.getBoundingClientRect();
      const date=document.querySelector('.today-sub').getBoundingClientRect();
      return Math.abs((time.y + time.height/2) - (date.y + date.height/2)) < 1 && time.left >= date.right;
    }));
    await shot('header');
    await page.getByRole('button',{name:'快速添加待办',exact:true}).click();
    const modal=page.getByRole('dialog',{name:'新建待办',exact:true});await modal.waitFor();await page.waitForTimeout(220);
    const rect=await modal.boundingBox();assert(Math.abs(rect.x+rect.width/2-width/2)<1);assert(Math.abs(rect.y+rect.height/2-height/2)<1);
    const color=await modal.evaluate(el=>({bg:getComputedStyle(el).backgroundColor,image:getComputedStyle(el).backgroundImage,color:getComputedStyle(el).color}));
    if(!dark){assert.equal(color.bg,'rgb(255, 255, 255)');assert.equal(color.image,'none');assert.equal(color.color,'rgb(44, 62, 80)');}else assert(color.image.includes('gradient'));
    assert(await page.getByRole('button',{name:'保存',exact:true}).evaluate(el=>el.getBoundingClientRect().bottom<innerHeight-20));
    await page.getByPlaceholder('例如：写本周周报').fill('适配检查草稿');
    await modal.locator('.record-modal-body').evaluate(el=>el.scrollTop=el.scrollHeight);
    await shot('todo');
    await page.keyboard.press('Escape');await modal.waitFor({state:'hidden'});
    assert(await page.getByRole('button',{name:'快速添加待办',exact:true}).evaluate(el=>el===document.activeElement));
    const shortcutBefore=await page.locator('.topbar-actions').boundingBox();
    await page.getByRole('button',{name:'Agent 抽屉',exact:true}).click();await page.locator('.agent-drawer .chat-input').waitFor();
    assert.deepEqual(await page.locator('.topbar-actions').boundingBox(),shortcutBefore,'Opening the drawer must not move shortcuts');
    assert(await page.getByRole('button',{name:'Agent 抽屉',exact:true}).evaluate(el=>{const b=el.getBoundingClientRect();return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));}));
    await shot('drawer');
    await page.getByRole('button',{name:'Agent 抽屉',exact:true}).click();
    assert.deepEqual(await page.locator('.topbar-actions').boundingBox(),shortcutBefore,'Closing the drawer must not move shortcuts');
    await page.getByRole('navigation',{name:'主入口'}).getByRole('button',{name:'Agent',exact:true}).click();
    await page.locator('.agent-composer').waitFor();assert(await page.locator('.agent-panel').evaluate(el=>el.getBoundingClientRect().top<=70));
    assert(await page.locator('.agent-composer').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight));await shot('agent');
    await page.evaluate(()=>document.body.classList.add('reduce-transparency'));
    await page.waitForFunction(()=>!document.querySelector('.window-controls').hasAttribute('data-liquid-glass'));
    assert.equal(await page.locator('.window-controls').evaluate(el=>getComputedStyle(el).backdropFilter),'none');await shot('reduced');
    report.scenarios.push({width,height,dark,wallpaper,titleProminent:true,aligned:true,centeredTodo:true,themeCorrect:true,drawerEntryVisible:true,glass:header.glass,reducedTransparency:true});
    await context.close();
  }
  assert.deepEqual(report.errors,[]);
} catch(error) {report.failure=String(error);const page=browser.contexts().flatMap(c=>c.pages())[0];if(page)await page.screenshot({path:output+'/failure.png'});throw error;}
finally {await writeFile(output+'/report.json',JSON.stringify(report,null,2));await browser.close();}
console.log(JSON.stringify(report,null,2));
