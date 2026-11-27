import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import {installAgentFixture} from './agent-browser-fixture.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.WB_PLAYWRIGHT_PATH||'playwright');
const output=process.env.WB_UI_OUTPUT;assert(output);await mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true}),report={scenarios:[],errors:[]};
try {
  for(const [width,height] of [[1440,900],[960,640]])for(const dark of [false,true]){
    const context=await browser.newContext({viewport:{width,height}});
    await context.addInitScript(installAgentFixture,{dark});
    await context.addInitScript(()=>{localStorage.setItem('wb_chat_channel','api');localStorage.setItem('wb_agent_open','0');});
    const page=await context.newPage();page.on('pageerror',e=>report.errors.push(e.message));
    const shot=async name=>{await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{}))));await page.screenshot({path:`${output}/${dark?'dark':'light'}-${width}-${name}.png`});};
    await page.goto(process.env.WB_UI_URL||'http://127.0.0.1:1423');
    await page.getByRole('navigation',{name:'主入口'}).getByRole('button',{name:'Agent',exact:true}).click();
    const welcome=page.locator('.pet-stand-wrap'),list=page.getByLabel('对话内容',{exact:true}),menu=page.locator('.pet-menu');
    await page.getByRole('button',{name:'模型与思考强度'}).click();
    await page.getByRole('button',{name:'选择模型',exact:true}).click();
    const provider=page.getByLabel('模型来源',{exact:true});
    assert.deepEqual(await provider.locator('option').allTextContents(),['本地模型','深度求索DeepSeek','月之暗面Kimi','智谱GLM','千问Qwen','第三方 API']);
    const providerBox=await provider.boundingBox(),searchBox=await page.getByLabel('搜索模型',{exact:true}).boundingBox();
    assert(Math.abs(providerBox.x-searchBox.x)<1&&Math.abs(providerBox.width-searchBox.width)<1);
    const floating=page.locator('.pet-wrap');
    const petPosition=await floating.evaluate(el=>el.style.transform);
    await floating.waitFor({state:'hidden'});
    await shot('provider-names');
    await page.getByRole('button',{name:'关闭模型设置',exact:true}).click();
    await floating.waitFor({state:'visible'});
    assert.equal(await floating.evaluate(el=>el.style.transform),petPosition);

    const visibleVideo='video:not([data-pet-pending])';
    for (const [surface,trigger] of [[welcome,welcome],[floating,floating.locator(visibleVideo)]]) {
      await surface.locator(visibleVideo).evaluate(video => video.readyState >= 2 || new Promise(resolve => video.addEventListener('loadeddata', resolve, {once:true})));
      let release;
      const held = new Promise(resolve => { release = resolve; });
      const fail = async route => { await held; await route.abort(); };
      await page.route('**/act_hum.webm',fail);
      try {
        await trigger.click({button:'right'});
        await menu.getByRole('button',{name:'动作 ▸',exact:true}).click();
        await menu.getByRole('button',{name:'悠闲哼歌',exact:true}).click();
        const pending=surface.locator('video[data-pet-pending]');
        await pending.waitFor({state:'attached'});
        assert.equal(await pending.evaluate(video=>getComputedStyle(video).opacity),'0');
        assert.match(await surface.locator(visibleVideo).getAttribute('src'),/idle\.webm$/);
        release();
        await pending.waitFor({state:'detached'});
        assert.match(await surface.locator(visibleVideo).getAttribute('src'),/idle\.webm$/);
        assert.equal(await surface.locator('img').count(),0);
      } finally {
        release();
        await page.unroute('**/act_hum.webm',fail);
      }
    }
    await shot('pet-fallback');
    await welcome.waitFor();await welcome.click({button:'right'});await menu.waitFor();await shot('welcome-open');
    await list.click({position:{x:12,y:12}});assert.equal(await menu.count(),0);
    assert.equal(await list.evaluate(el=>getComputedStyle(el).outlineStyle),'none');await shot('blank-dismissed');
    await welcome.click({button:'right'});await menu.getByRole('button',{name:'动作 ▸',exact:true}).click();
    await menu.getByRole('button',{name:'◂ 返回',exact:true}).waitFor();await shot('actions-open');
    await page.keyboard.press('Escape');assert.equal(await menu.count(),0);
    await welcome.click({button:'right'});await page.getByRole('button',{name:'Work',exact:true}).click();
    assert.equal(await menu.count(),0);assert.equal(await page.getByRole('button',{name:'Work',exact:true}).getAttribute('aria-pressed'),'true');
    await welcome.click({button:'right'});await menu.getByRole('button',{name:'对话',exact:true}).click();
    assert.equal(await menu.count(),0);
    assert.equal(await page.getByRole('textbox').evaluate(el=>document.activeElement===el),true);
    await page.locator('.pet-wrap .pet-video').click({button:'right'});await menu.waitFor();await list.click({position:{x:12,y:12}});assert.equal(await menu.count(),0);
    await page.locator('.pet-wrap .pet-video').click({button:'right'});await page.keyboard.press('Escape');assert.equal(await menu.count(),0);
    await list.focus();await page.keyboard.press('ArrowDown');assert.notEqual(await list.evaluate(el=>getComputedStyle(el).outlineStyle),'none');await shot('keyboard-focus');
    await page.getByRole('button',{name:'助手设置',exact:true}).click();await page.getByRole('button',{name:'桌宠模组',exact:true}).click();
    await page.getByRole('button',{name:'添加动作',exact:true}).click();
    const styles=await page.locator('.pet-module-editor select').evaluateAll(selects=>selects.map(el=>{
      const s=getComputedStyle(el),o=getComputedStyle(el.options[0]);return {scheme:s.colorScheme,fg:o.color,bg:o.backgroundColor};
    }));
    assert.equal(styles.length,3);
    for(const s of styles){assert.equal(s.scheme,dark?'dark':'light');assert.equal(s.fg,dark?'rgb(234, 243, 250)':'rgb(44, 62, 80)');assert.equal(s.bg,dark?'rgb(23, 54, 78)':'rgb(255, 255, 255)');}
    for(const [label,select] of [['builtin',page.getByLabel('选择内置动作')],['trigger',page.getByLabel(/^触发方式 /)],['operation',page.getByLabel(/^菜单操作 /)]]){
      await select.click();await shot(`options-${label}`);await page.keyboard.press('Escape');
    }
    report.scenarios.push({width,height,dark,providerNames:true,petFallback:true,outside:true,escape:true,submenu:true,oneClickNavigation:true,commandFocus:true,keyboardFocusPreserved:true,selectStyles:styles});await context.close();
  }
  assert.deepEqual(report.errors,[]);
}catch(error){report.failure=String(error);throw error;}
finally{await writeFile(output+'/report.json',JSON.stringify(report,null,2));await browser.close();}
console.log(JSON.stringify(report,null,2));
