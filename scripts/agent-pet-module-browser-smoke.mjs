import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {installAgentFixture} from './agent-browser-fixture.mjs';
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
      localStorage.setItem('wb_agent_custom_models_v1',JSON.stringify({kimi:[{id:'my-kimi-test',name:'跨服务商模型'}]}));
    });
    const page=await context.newPage();page.on('pageerror',e=>report.errors.push(e.message));
    const shot=async name=>{await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{}))));await page.screenshot({path:`${output}/${dark?'dark':'light'}-${width}-${name}.png`});};
    const enter=async()=>{await page.getByRole('navigation',{name:'主入口'}).getByRole('button',{name:'Agent',exact:true}).click();await page.getByRole('button',{name:'助手设置',exact:true}).waitFor();};
    await page.goto(process.env.WB_UI_URL||'http://127.0.0.1:1423');await enter();
    await page.getByRole('button',{name:'模型与思考强度'}).click();await page.getByRole('button',{name:'选择模型',exact:true}).click();
    await page.getByLabel('搜索模型',{exact:true}).fill('跨服务商');
    await page.getByRole('button',{name:'跨服务商模型',exact:true}).waitFor();
    assert.equal(await page.getByLabel('API 服务商').inputValue(),'deepseek');await shot('global-search');
    await page.getByRole('button',{name:'跨服务商模型',exact:true}).click();
    assert.equal(JSON.parse(await page.evaluate(()=>localStorage.getItem('wb_agent_options_v1'))).provider,'kimi');
    await page.keyboard.press('Escape');
    await page.getByRole('button',{name:'助手设置',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'助手设置',exact:true});
    await page.getByRole('button',{name:'桌宠模组',exact:true}).click();
    const close=await page.getByRole('button',{name:'关闭助手设置',exact:true}).evaluate(el=>{
      const r=el.getBoundingClientRect(),s=el.querySelector('svg').getBoundingClientRect(),h=el.parentElement.querySelector('h3').getBoundingClientRect();
      return {width:r.width,height:r.height,icon:s.width,dx:(r.x+r.width/2)-(s.x+s.width/2),dy:(r.y+r.height/2)-(s.y+s.height/2),titleDy:(r.y+r.height/2)-(h.y+h.height/2)};
    });
    assert.equal(close.width,44);assert.equal(close.height,44);assert.equal(close.icon,22);assert(Math.abs(close.dx)<.1&&Math.abs(close.dy)<.1&&Math.abs(close.titleDy)<1);
    const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=120;c.height=160;const g=c.getContext('2d');g.fillStyle='#518fda';g.beginPath();g.arc(60,80,50,0,Math.PI*2);g.fill();return c.toDataURL().split(',')[1];});
    await page.getByLabel('上传桌宠常驻形象').setInputFiles({name:'pet-test.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
    await page.locator('.pet-module-preview img').waitFor();
    assert(await page.locator('.pet-module-preview img').evaluate(el=>el.getBoundingClientRect().height<=el.parentElement.getBoundingClientRect().height),'Portrait media must fit inside preview');
    await page.getByLabel('自动小动作',{exact:true}).uncheck();
    await page.getByRole('button',{name:'添加动作',exact:true}).click();
    await page.getByLabel(/^动作名称 /).fill('挥手测试');await page.getByLabel(/^动作台词 /).fill('这是我的新动作');await page.getByLabel(/^触发方式 /).selectOption('click');
    await page.getByLabel(/^上传动作素材 /).setInputFiles({name:'wave.webm',mimeType:'video/webm',buffer:await readFile(new URL('../public/whale/anim/click_hello.webm',import.meta.url))});
    await page.getByText('wave.webm',{exact:true}).waitFor();await page.getByRole('button',{name:'预览动作',exact:true}).click();
    await page.waitForFunction(()=>{const v=document.querySelector('.pet-module-preview video');return v&&v.readyState>=2&&v.currentTime>0;}).catch(async error=>{await shot('preview-failed');console.log(await page.locator('.pet-module-preview').innerHTML(),await page.evaluate(()=>JSON.parse(localStorage.getItem('_fixture_files')||'{}')));throw error;});await shot('action-editor');
    assert.equal(await dialog.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
    await page.getByRole('button',{name:'保存设置',exact:true}).click();await page.getByText('助手设置已保存',{exact:true}).waitFor();
    await page.getByRole('button',{name:'关闭助手设置',exact:true}).click();
    await page.locator('.pet-wrap img.pet-custom-visual').waitFor();await page.locator('.pet-stand-wrap img.pet-custom-visual').waitFor();await shot('custom-idle');
    await page.locator('.pet-stand-wrap').click();await page.waitForFunction(()=>document.querySelector('.pet-stand-wrap video')?.readyState>=2);await shot('welcome-action');
    const pet=page.locator('.pet-wrap .pet-video');await pet.click();await page.waitForFunction(()=>document.querySelector('.pet-wrap video')?.readyState>=2);
    await page.getByText('这是我的新动作',{exact:true}).last().waitFor();
    const before=await page.locator('.pet-wrap').boundingBox();const box=await page.locator('.pet-wrap .pet-video').boundingBox();
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2-120,box.y+box.height/2-60,{steps:8});await page.mouse.up();
    const after=await page.locator('.pet-wrap').boundingBox();assert(Math.abs(after.x-before.x+120)<2&&Math.abs(after.y-before.y+60)<2,'Dragging survives video/image replacement');
    await page.locator('.pet-wrap .pet-video').click({button:'right'});await page.getByRole('button',{name:'动作 ▸',exact:true}).click();await page.getByRole('button',{name:'挥手测试',exact:true}).click();await shot('floating-action');
    await page.reload();await enter();await page.locator('.pet-wrap img.pet-custom-visual').waitFor();await page.locator('.pet-stand-wrap img.pet-custom-visual').waitFor();
    const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('_fixture_profile')));assert.equal(saved.pet.actions[0].name,'挥手测试');assert.equal(saved.pet.idle.mime,'image/png');
    await page.getByRole('button',{name:'助手设置',exact:true}).click();await page.getByRole('button',{name:'桌宠模组',exact:true}).click();await shot('reloaded');
    report.scenarios.push({width,height,dark,close,globalSearch:true,uploadedImageAndVideo:true,dragAcrossMedia:true,persisted:true});await context.close();
  }
  assert.deepEqual(report.errors,[]);
}catch(error){report.failure=String(error);throw error;}
finally{await writeFile(output+'/report.json',JSON.stringify(report,null,2));await browser.close();}
console.log(JSON.stringify(report,null,2));
