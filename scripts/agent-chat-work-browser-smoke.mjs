// Isolated Edge, synthetic IPC and usage. No credentials or personal database.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
const { chromium } = createRequire(import.meta.url)(process.env.WB_PLAYWRIGHT_PATH || 'playwright');
const output = process.env.WB_UI_OUTPUT; assert(output); await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const report = { scenarios: [], errors: [] };
try {
  for (const [width, height] of [[1440, 900], [960, 640]]) for (const dark of [false, true]) {
    const context = await browser.newContext({ viewport: { width, height } });
    await context.addInitScript(({ dark }) => {
      localStorage.setItem('wb_dark', dark ? '1' : '0'); localStorage.setItem('wb_agent_open', '1');
      localStorage.setItem('wb_chat_drawer_channel', 'api');
      const callbacks = new Map(), listeners = new Map(); let sequence = 0;
      const fileDb = new Promise((resolve,reject)=>{const request=indexedDB.open('work-fixture-files',1);request.onupgradeneeded=()=>request.result.createObjectStore('files');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
      window.__fileAction=async(id,data)=>{const db=await fileDb;return new Promise((resolve,reject)=>{const tx=db.transaction('files',data===undefined?'readonly':'readwrite');const store=tx.objectStore('files');const request=data===undefined?store.get(id):store.put(data,id);tx.oncomplete=()=>resolve(request.result);tx.onerror=()=>reject(tx.error);});};

      window.__web=[]; window.__saved=[]; window.isTauri = true; window.__requests = []; window.__badCatalog = false;
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: callback => { const id = ++sequence; callbacks.set(id, callback); return id; }, unregisterCallback: id => callbacks.delete(id),
        invoke: async (command, args = {}) => {
          if (command === 'plugin:sql|load') { await new Promise(resolve=>setTimeout(resolve,180)); return args.db; }
          if (command === 'plugin:sql|select') {
            if(args.query.includes('FROM agent_session')) { const sessions=JSON.parse(localStorage.getItem('_fixture_sessions')||'{}'); if(args.query.includes('WHERE id=')) return sessions[args.values[0]] ? [{payload:JSON.stringify(sessions[args.values[0]])}] : []; return Object.values(sessions).sort((a,b)=>b.updated-a.updated); }
            if (args.query.includes('AS week_in')) return [{ calls: 80, token_in: 420000, token_out: 180000, week_in: 70000, week_out: 30000, week_calls: 12, month_in: 210000, month_out: 90000, month_calls: 40 }];
            if (args.query.includes('GROUP BY day')) return Array.from({ length: 30 }, (_, i) => { const day = new Date(); day.setDate(day.getDate() - 29 + i); const label = `${day.getFullYear()}-${String(day.getMonth()+1).padStart(2,'0')}-${String(day.getDate()).padStart(2,'0')}`; return { day: label, token_in: (i % 6 + 1) * 800, token_out: (i % 4 + 1) * 300, calls: 2 }; });
            return [];
          }
          if (command === 'plugin:sql|execute') { if(args.query.includes('INSERT INTO agent_session')) { const sessions=JSON.parse(localStorage.getItem('_fixture_sessions')||'{}'); sessions[args.values[0]]=JSON.parse(args.values[3]); localStorage.setItem('_fixture_sessions',JSON.stringify(sessions)); } return [1,1]; }
          if (command === 'execute_transaction') { const sessions=JSON.parse(localStorage.getItem('_fixture_sessions')||'{}'); for(const s of args.statements) if(s.query==='DELETE FROM agent_session WHERE id=$1') delete sessions[s.values[0]]; localStorage.setItem('_fixture_sessions',JSON.stringify(sessions)); return null; }
          if (command === 'plugin:event|listen') { listeners.set(args.event, args.handler); return ++sequence; }
          if (command === 'backgrounds_read') return { app: null, player: null };
          if (command.startsWith('agent_web_')) { window.__web.push({command,args}); return null; }
          if(command==='agent_workspace_pick') return {id:'fixture',path:'D:\\Fixture'};
          if(command==='agent_artifact_save') { window.__saved.push({name:args.name,bytes:atob(args.data).length}); return 'D:\\Fixture\\'+args.name; }
          if (command === 'agent_file_store') { const files=JSON.parse(localStorage.getItem('_fixture_files')||'{}'); const id=String(Object.keys(files).length+1).padStart(64,'0'); files[id]=true; await window.__fileAction(id,args.data); localStorage.setItem('_fixture_files',JSON.stringify(files)); return {id,bytes:atob(args.data).length}; }
          if (command === 'agent_file_read') return window.__fileAction(args.id);
          if (command === 'agent_audio_info') throw Error('Synthetic audio has no metadata');
          if (command === 'agent_audio_key') return false;
          if (command === 'agent_audio_request') { const files=JSON.parse(localStorage.getItem('_fixture_files')||'{}'); const id='f'.repeat(64); files[id]=true; await window.__fileAction(id,btoa('ID3synthetic audio bytes')); localStorage.setItem('_fixture_files',JSON.stringify(files)); return args.operation==='generate_music' ? {id,bytes:23} : {text:'合成测试歌词',words:[{text:'合成测试歌词',start:0,end:2,type:'word'}]}; }

          if (command === 'has_api_key') return !args?.provider || args.provider==='deepseek' || !!JSON.parse(localStorage.getItem('_fixture_provider_keys')||'{}')[args.provider];
          if (command === 'llm_provider_config') return JSON.parse(localStorage.getItem('_fixture_provider_config')||'{}')[args.provider] || {region:args.provider==='qwen'?'qianwen':'cn',workspace:''};
          if (command === 'save_api_key' || command === 'delete_api_key') {
            if(window.__failProviderSave) throw Error('合成保存失败');
            const keys=JSON.parse(localStorage.getItem('_fixture_provider_keys')||'{}'); keys[args.provider]=command==='save_api_key'; localStorage.setItem('_fixture_provider_keys',JSON.stringify(keys));
            if(command==='save_api_key') { const configs=JSON.parse(localStorage.getItem('_fixture_provider_config')||'{}'); configs[args.provider]={region:args.region,workspace:args.workspace}; localStorage.setItem('_fixture_provider_config',JSON.stringify(configs)); }
            return null;
          }
          if (command === 'test_connection') return '合成连接测试完成（不是实际 API 验收）';
          if (command === 'deepseek_models') {
            if(args?.provider && args.provider!=='deepseek') return [{id:({kimi:'kimi-k3.1-pro',glm:'glm-5.3-flash',qwen:'qwen3.8-flash'})[args.provider],input_modalities:['text']}];
            if (window.__badCatalog) throw Error('synthetic unavailable');
            return [ { id: 'deepseek-flash', name: 'DeepSeek V4.1 Flash', input_modalities: ['text', 'image'], effort: { supported_levels: ['low', 'high', 'max'] } }, { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', input_modalities: ['text'], effort: { supported_levels: ['low', 'high', 'max'] } } ];
          }
          if (command === 'chat_stream') {
            window.__requests.push(args);
            if (!args.tools?.some(tool => tool.function.name === 'create_artifact')) {
              setTimeout(() => callbacks.get(listeners.get('agent-done'))?.({event:'agent-done',id:1,payload:{requestId:args.requestId,content:'自定义 Chat 已保留上下文。',tool_calls:[],usage:{token_in:40,token_out:12}}}),100);
              return;
            }
            if (args.messages.some(m=>m.role==='user' && String(m.content).includes('验证多格式输出'))) {
              const done=args.messages.at(-1).role==='tool';
              const files=JSON.parse(localStorage.getItem('_fixture_files')||'{}'); const sourceId=Object.keys(files)[0];
              const calls=done?[]:[
                {id:'pdf',function:{name:'create_artifact',arguments:JSON.stringify({name:'中文报告.pdf',format:'pdf',title:'中文报告',content:'# 中文报告\n这是真正可阅读的中文 PDF。\nEnglish 123'})}},
                {id:'song',function:{name:'generate_music',arguments:JSON.stringify({name:'测试歌曲',prompt:'中文人声歌曲',seconds:30,instrumental:false})}},
                {id:'transcribe',function:{name:'transcribe_audio',arguments:JSON.stringify({sourceId})}},
                {id:'original',function:{name:'export_source',arguments:JSON.stringify({sourceId})}},
              ];
              setTimeout(()=>callbacks.get(listeners.get('agent-done'))?.({event:'agent-done',id:1,payload:{requestId:args.requestId,content:done?'多格式文件处理完成':'',tool_calls:calls,usage:{token_in:80,token_out:30}}}),100);
              return;
            }
            setTimeout(() => callbacks.get(listeners.get('agent-done'))?.({ event: 'agent-done', id: 1, payload: { requestId: args.requestId, content: args.messages.at(-1).role==='tool' ? '任务完成，三份文件已生成。' : '', reasoning_content: 'synthetic context', tool_calls: args.messages.at(-1).role==='tool' ? [] : [{id:'plan',function:{name:'update_work_plan',arguments:JSON.stringify({steps:[{title:'整理附件内容',status:'done'},{title:'制作办公文件',status:'running'}]})}}, ...['pptx','docx','xlsx'].map(format=>({id:format,function:{name:'create_artifact',arguments:JSON.stringify({name:'测试成果.'+format,format,title:'工作区交付测试',content:format==='pptx'?JSON.stringify([{title:'项目计划',body:'目标与范围\n验证实际文件输出'},{title:'下一步',body:'检查成果并完成交付'}]):format==='docx'?'# 项目计划\n这是一份可编辑的 Word 文档。':JSON.stringify([['项目','数量'],['已完成',3]])})}}))], usage: { token_in: 80, token_out: 30 } } }), 200);
          }
          if (command === 'system_player_connect') return [];
          return null;
        },
      };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    }, { dark });
    const page = await context.newPage(); page.on('pageerror', error => report.errors.push(error.message));
    const capture = async path => {
      await page.locator('.agent-panel').evaluate(async el => {
        await Promise.all(el.getAnimations({subtree:true}).filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})));
      });
      await page.screenshot({path});
    };
    await page.goto(process.env.WB_UI_URL || 'http://127.0.0.1:1420');
    await page.locator('.agent-drawer').getByRole('button',{name:'自定义版 · API',exact:true}).click();
    await page.waitForFunction(()=>{const b=document.querySelector('.agent-drawer .agent-head-tools button');return b && !b.disabled;});
    assert.equal(await page.locator('.agent-drawer [role=alert]').count(),0,'Startup must wait for SQLite without a stale read error');
    // The independently draggable desktop pet can cover controls; exclude it from this fixture.
    await page.addStyleTag({ content: '.pet-wrap{display:none!important}' });
    await page.getByRole('navigation', { name: '主入口' }).getByRole('button', { name: 'Agent', exact: true }).click();
    await page.waitForFunction(() => window.__web.some(e=>e.command==='agent_web_show'));
    assert.equal(await page.evaluate(()=>window.__requests.length),0);
    await page.getByRole('button',{name:'本地助手',exact:true}).click();
    await page.locator('.agent-welcome').waitFor();
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-welcome.png');
    await page.getByRole('textbox').fill('今天安排');
    await page.getByRole('button',{name:'发送',exact:true}).click();
    await page.locator('.chat-bubble.assistant').waitFor();
    assert.equal(await page.evaluate(()=>window.__requests.length),0);
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-local.png');
    await page.getByRole('button',{name:'自定义版 · API',exact:true}).click();
    await page.getByRole('button',{name:'模型与思考强度',exact:true}).click();
    await page.getByRole('dialog',{name:'模型与思考设置'}).waitFor();
    assert.equal(await page.getByRole('button',{name:'刷新',exact:true}).count(),0);
    assert.equal(await page.locator('.agent-power-captions,.agent-power-note,.agent-picker-footer').count(),0);
    assert.match(await page.locator('.agent-picker-model').innerText(),/DeepSeek V4.1 Flash/);
    await page.getByRole('slider',{name:'思考强度'}).focus();
    await page.keyboard.press('End');
    const effortSlider=page.getByRole('slider',{name:'思考强度'});
    const sliderBox=await effortSlider.boundingBox();
    const beforeDrag=await page.evaluate(()=>localStorage.getItem('wb_agent_options_v1'));
    await page.mouse.move(sliderBox.x+sliderBox.width-16,sliderBox.y+sliderBox.height/2);
    await page.mouse.down();
    await page.mouse.move(sliderBox.x+16+(sliderBox.width-32)*.34,sliderBox.y+sliderBox.height/2,{steps:8});
    assert.equal(await page.evaluate(()=>localStorage.getItem('wb_agent_options_v1')),beforeDrag);
    assert.equal(await page.locator('.agent-power-slider').evaluate(el=>getComputedStyle(el).outlineStyle),'none');
    await page.mouse.up();
    assert.equal(await effortSlider.getAttribute('aria-valuetext'),'low');
    assert.equal(JSON.parse(await page.evaluate(()=>localStorage.getItem('wb_agent_options_v1'))).effort,'low');
    const bolt=page.getByRole('button',{name:'切换闪电动效'});
    const checkLightning=async level=>{
      assert.equal(await bolt.isDisabled(),false);
      const saved=await page.evaluate(()=>localStorage.getItem('wb_agent_options_v1'));
      const position=await effortSlider.inputValue();
      await bolt.click();
      await page.waitForFunction(()=>getComputedStyle(document.querySelector('.agent-power-stars')).display==='block');
      assert.equal(await effortSlider.getAttribute('aria-valuetext'),level);
      assert.equal(await effortSlider.inputValue(),position);
      assert.equal(await page.evaluate(()=>localStorage.getItem('wb_agent_options_v1')),saved);
      assert.equal(await page.locator('.agent-model-popover').getAttribute('data-max'),'false');
      assert.equal(await page.locator('.agent-power-stars>i').first().evaluate(el=>el.getAnimations()[0]?.playbackRate),1.4);
      assert.equal(await page.locator('.agent-power-stars>i').count(),15);
      await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-'+level+'-lit.png');
      assert.equal(await page.locator('.agent-power-fill').evaluate(el=>getComputedStyle(el).backgroundColor),level==='low'?'rgb(56, 186, 255)':'rgb(82, 126, 255)');
      assert.equal(await bolt.evaluate(el=>getComputedStyle(el).color),level==='low'?(dark?'rgb(149, 237, 255)':'rgb(19, 159, 234)'):(dark?'rgb(181, 211, 255)':'rgb(76, 117, 245)'));
      assert.match(await page.locator('.agent-power-aurora').evaluate(el=>getComputedStyle(el).backgroundImage),level==='low'?/rgb\(53, 214, 255\)/:/rgb\(71, 156, 255\)/);
      assert.equal(await page.locator('.agent-power-stars>i').first().evaluate(el=>getComputedStyle(el,'::before').backgroundColor),level==='low'?'rgb(242, 255, 255)':'rgb(245, 250, 255)');
      await bolt.click();
      assert.equal(await page.locator('.agent-power-stars').evaluate(el=>getComputedStyle(el).display),'none');
      assert.equal(await page.locator('.agent-power-stars>i').count(),10);
      assert.equal(await page.evaluate(()=>localStorage.getItem('wb_agent_options_v1')),saved);
    };
    await checkLightning('low');
    await effortSlider.focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await effortSlider.getAttribute('aria-valuetext'),'high');
    await page.waitForFunction(()=>getComputedStyle(document.querySelector('.agent-power-fill')).backgroundColor==='rgb(62, 99, 245)');
    assert.equal(await page.locator('.agent-power-label').evaluate(el=>getComputedStyle(el).color),dark?'rgb(144, 169, 255)':'rgb(62, 99, 245)');
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-high.png');
    await checkLightning('high');
    await effortSlider.focus();
    await page.keyboard.press('End');
    assert.equal(await bolt.getAttribute('aria-pressed'),'false');
    assert.equal(await bolt.isDisabled(),false);
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-max-unlit.png');
    assert.equal(await page.locator('.agent-power-stars>i').count(),10);
    assert.ok(await page.locator('.agent-power-stars>i').first().evaluate(el=>parseFloat(getComputedStyle(el,'::before').width)<=2),'Max uses fine star points');
    const direction=await page.locator('.agent-power-stars>i').first().evaluate(el=>{
      const animation=el.getAnimations()[0];
      window.__meteor=animation;
      animation.pause(); animation.currentTime=500;
      const start=new DOMMatrix(getComputedStyle(el).transform).m41;
      animation.currentTime=1000;
      const end=new DOMMatrix(getComputedStyle(el).transform).m41;
      animation.play(); window.__meteorTime=animation.currentTime;
      return end<start;
    });
    assert.equal(direction,true,'Star field must travel left');
    assert.equal(await page.locator('.agent-power-aurora').evaluate(el=>{
      const animation=el.getAnimations().find(a=>a.animationName==='agent-aurora');
      animation.pause(); animation.currentTime=500;
      const start=new DOMMatrix(getComputedStyle(el).transform).m41;
      animation.currentTime=1000;
      const end=new DOMMatrix(getComputedStyle(el).transform).m41;
      animation.play(); return end<start;
    }),true,'Aurora must travel left with the stars');
    const maxAppearance=()=>page.evaluate(()=>[
      ['.agent-power-fill',null,'backgroundColor'],['.agent-power-aurora',null,'backgroundImage'],
      ['.agent-power-stars>i','::before','backgroundColor'],['.agent-power-stars>i','::before','boxShadow'],
      ['.agent-power-stars>i:nth-child(3)','::after','backgroundImage'],
      ['.agent-power-track','::after','opacity'],['.agent-power-thumb',null,'boxShadow'],['.agent-power-label',null,'color'],
    ].map(([selector,pseudo,property])=>getComputedStyle(document.querySelector(selector),pseudo)[property]));
    const maxBefore=await maxAppearance();
    await bolt.click();
    await page.waitForFunction(()=>window.__meteor.playbackRate===2.2);
    assert.equal(await page.locator('.agent-power-stars>i').first().evaluate(el=>el.getAnimations()[0]===window.__meteor && window.__meteor.currentTime>=window.__meteorTime),true,'Speed change must preserve the animation timeline');
    assert.equal(await bolt.getAttribute('aria-pressed'),'true');
    assert.equal(JSON.parse(await page.evaluate(()=>localStorage.getItem('wb_agent_options_v1'))).effort,'max');
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-max-lit.png');
    assert.equal(await page.locator('.agent-power-stars>i').count(),15);
    assert.deepEqual(await maxAppearance(),maxBefore,'Max colors and rim must stay unchanged when lightning is toggled');
    await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true}); document.dispatchEvent(new Event('visibilitychange'));});
    assert.equal(await page.locator('.agent-power-stars>i').first().evaluate(el=>el.getAnimations()[0]?.playState),'paused');
    await page.evaluate(()=>{delete document.hidden; document.dispatchEvent(new Event('visibilitychange'));});
    await page.waitForFunction(()=>document.querySelector('.agent-power-stars>i').getAnimations()[0]?.playState==='running');
    assert.equal(await page.locator('.agent-power-stars>i').first().evaluate(el=>el.getAnimations()[0]?.playbackRate),2.2);
    if(process.env.WB_UI_PERF && width===1440 && !dark) {
      const cdp=await context.newCDPSession(page); await cdp.send('Performance.enable');
      const before=await cdp.send('Performance.getMetrics');
      const frames=await page.evaluate(()=>new Promise(resolve=>{const samples=[];let last=performance.now();const tick=now=>{samples.push(now-last);last=now;if(samples.length<120)requestAnimationFrame(tick);else resolve(samples.slice(1));};requestAnimationFrame(tick);}));
      const after=await cdp.send('Performance.getMetrics');const metric=(r,n)=>r.metrics.find(m=>m.name===n)?.value??0;
      frames.sort((a,b)=>a-b);
      report.motionSample={frames:frames.length,medianMs:frames[Math.floor(frames.length*.5)],p95Ms:frames[Math.floor(frames.length*.95)],over34ms:frames.filter(n=>n>34).length,layoutCount:metric(after,'LayoutCount')-metric(before,'LayoutCount'),layoutSeconds:metric(after,'LayoutDuration')-metric(before,'LayoutDuration'),animatedParticles:15};
      await cdp.detach();
    }
    assert.equal(await bolt.evaluate(el=>getComputedStyle(el).color),dark?'rgb(228, 174, 255)':'rgb(182, 92, 255)');
    assert.match(await page.locator('.agent-power-aurora').evaluate(el=>getComputedStyle(el).backgroundImage),/rgb\(147, 98, 235\)/);
    if(process.env.WB_UI_MOTION && !dark && width===1440) {
      for(let frame=0;frame<8;frame++) {
        await page.locator('.agent-model-popover').screenshot({path:output+'/motion-'+frame+'.png'});
        await page.waitForTimeout(180);
      }
    }
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await page.locator('.agent-power-stars>i').first().evaluate(el=>el.getAnimations().length),0);
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.waitForFunction(()=>document.querySelector('.agent-power-stars>i').getAnimations()[0]?.playbackRate===2.2);
    await page.evaluate(()=>document.body.classList.add('reduce-motion'));
    assert.equal(await page.locator('.agent-power-aurora').evaluate(el=>el.getAnimations().length),0);
    await page.evaluate(()=>document.body.classList.remove('reduce-motion'));
    await page.waitForFunction(()=>document.querySelector('.agent-power-stars>i').getAnimations()[0]?.playbackRate===2.2);
    await bolt.click();
    await page.waitForFunction(()=>document.querySelector('.agent-power-stars>i').getAnimations()[0]?.playbackRate===1);
    assert.equal(await bolt.getAttribute('aria-pressed'),'false');
    assert.equal(JSON.parse(await page.evaluate(()=>localStorage.getItem('wb_agent_options_v1'))).effort,'max');
    await effortSlider.focus(); await page.keyboard.press('End');
    assert.equal(await page.locator('.agent-power-slider').evaluate(el=>getComputedStyle(el).outlineStyle),'solid');
    await page.waitForFunction(()=>getComputedStyle(document.querySelector('.agent-power-aurora')).opacity==='1');
    const animationBefore=await page.locator('.agent-power-aurora').evaluate(el=>getComputedStyle(el).transform);
    await page.waitForFunction(previous=>getComputedStyle(document.querySelector('.agent-power-aurora')).transform!==previous,animationBefore);
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await page.locator('.agent-power-aurora').evaluate(el=>getComputedStyle(el).animationName),'none');
    await page.emulateMedia({reducedMotion:'no-preference'});
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-effort.png');
    await page.getByRole('button',{name:'选择模型',exact:true}).click();
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-models.png');
    await page.getByRole('button',{name:'DeepSeek V4 Pro',exact:true}).click();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog',{name:'模型与思考设置'}).count(),0);
    assert.equal(await page.getByRole('button',{name:'模型与思考强度'}).evaluate(el=>el===document.activeElement),true);
    await page.getByRole('textbox').fill('验证自定义 Chat');
    await page.getByRole('button',{name:'发送',exact:true}).click();
    await page.getByText('自定义 Chat 已保留上下文。',{exact:true}).waitFor();
    await page.getByRole('textbox').fill('切换后保留草稿');
    await page.getByRole('button',{name:'官网版',exact:true}).click();
    await page.getByRole('button',{name:'自定义版 · API',exact:true}).click();
    await page.getByText('自定义 Chat 已保留上下文。',{exact:true}).waitFor();
    assert.equal(await page.getByRole('textbox').inputValue(),'切换后保留草稿');
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-api-chat.png');
    await page.getByRole('button',{name:'历史会话',exact:true}).click();
    await page.locator('.agent-history-row[data-current="true"] .agent-history-more').click();
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-history-menu.png');
    await page.getByRole('button',{name:'重命名',exact:true}).click();
    await page.getByLabel('会话名称',{exact:true}).fill('项目研究记录');
    await page.getByRole('button',{name:'保存名称',exact:true}).click();
    await page.getByRole('button',{name:'会话操作 项目研究记录',exact:true}).click();
    await page.getByRole('button',{name:'置顶',exact:true}).click();
    await page.getByLabel('搜索会话',{exact:true}).fill('项目研究');
    await page.getByRole('region',{name:'置顶',exact:true}).waitFor();
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-history-pinned.png');
    await page.keyboard.press('Escape');
    await page.locator('.agent-panel-head').getByRole('button',{name:'Work',exact:true}).click();
    await page.locator('.agent-welcome').waitFor();
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-work-welcome.png');
    assert.equal(await page.locator('.chat-list').evaluate(el=>{
      const area=el.getBoundingClientRect(), pet=el.querySelector('.pet-stand-wrap').getBoundingClientRect(), chips=el.querySelector('.welcome-chips').getBoundingClientRect();
      return el.scrollTop===0 && pet.top>=area.top && chips.bottom<=area.bottom+1;
    }),true,'Work welcome must fit without clipping');
    await page.getByRole('button',{name:'选择工作区'}).click();
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-workspace-empty.png');
    await page.getByRole('button',{name:'选择文件夹…'}).click();
    await page.getByRole('button',{name:'选择工作区'}).click();
    await page.getByLabel('搜索工作区').fill('Fixture');
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-workspace-recent.png');
    await page.getByRole('button',{name:'不在工作区中工作'}).click();
    await page.getByRole('button',{name:'选择工作区'}).click();
    await page.locator('.agent-workspace-recents button').click();
    await page.locator('input[type=file]').setInputFiles([{name:'song.flac',mimeType:'audio/flac',buffer:Buffer.from('synthetic')},{name:'notes.md',mimeType:'text/markdown',buffer:Buffer.from('Synthetic project notes.')}]);
    await page.getByRole('textbox').fill('请按附件制作三份文件');
    await page.getByRole('button',{name:'发送',exact:true}).click();
    await page.getByText('任务完成，三份文件已生成。',{exact:true}).waitFor({timeout:60000});
    assert.equal(await page.locator('.agent-artifact').count(),3);
    assert.equal(await page.getByText('音频 · song.flac',{exact:true}).count(),1);
    assert.equal(await page.getByText('（图片）',{exact:true}).count(),0);
    const saved=await page.evaluate(()=>window.__saved); assert.equal(saved.length,3); assert(saved.every(s=>s.bytes>1000));
    const request=await page.evaluate(()=>window.__requests.find(r=>r.tools.some(t=>t.function.name==='create_artifact'))); assert(JSON.stringify(request.messages).includes('song.flac')); assert(JSON.stringify(request.messages).includes('Synthetic project notes.'));
    await page.getByLabel('上下文使用情况').click();
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-work.png');
    const workOverflow=await page.locator('.agent-panel').evaluate(el=>el.scrollWidth>el.clientWidth+1); assert.equal(workOverflow,false);
    await page.getByRole('textbox').fill('验证多格式输出：生成 PDF、带人声歌曲、转录和原文件导出');
    await page.getByRole('button',{name:'发送',exact:true}).click();
    await page.getByText('多格式文件处理完成',{exact:true}).waitFor({timeout:60000});
    assert.equal(await page.locator('.agent-artifact').count(),9);
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-work-media.png');
    const pdfBase64=await page.evaluate(()=>{const sessions=Object.values(JSON.parse(localStorage.getItem('_fixture_sessions')||'{}'));const a=sessions.find(s=>s.mode==='work').artifacts.find(a=>a.name==='中文报告.pdf');return window.__fileAction(a.sourceId);});
    await writeFile(output+'/'+(dark?'dark':'light')+'-'+width+'-report.pdf',Buffer.from(pdfBase64,'base64'));

    await page.getByRole('navigation',{name:'主入口'}).getByRole('button',{name:'设置',exact:true}).click();
    await page.getByText('ElevenLabs 音频服务',{exact:true}).scrollIntoViewIfNeeded();
    assert.equal(await page.getByLabel('ElevenLabs API Key').getAttribute('type'),'password');
    await page.screenshot({path:output+'/'+(dark?'dark':'light')+'-'+width+'-audio-settings.png'});
    await page.getByTitle('Agent 抽屉',{exact:true}).click();
    const drawer=page.locator('.agent-drawer'); assert.equal(await drawer.getByRole('button',{name:'Work',exact:true}).count(),0);
    await drawer.getByRole('button',{name:'自定义版 · API',exact:true}).click();
    await drawer.getByText('自定义 Chat 已保留上下文。',{exact:true}).waitFor();
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-drawer.png');
    await drawer.getByRole('button',{name:'模型与思考强度'}).click();
    const popup=drawer.getByRole('dialog',{name:'模型与思考设置'});
    const pb=await popup.boundingBox(), db=await drawer.boundingBox();
    assert(pb.x>=db.x && pb.y>=db.y && pb.x+pb.width<=db.x+db.width && pb.y+pb.height<=db.y+db.height);
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-drawer-picker.png');
    await page.keyboard.press('Escape');
    await drawer.getByRole('textbox').fill('多行草稿\n'.repeat(12));
    const sendBox=await drawer.getByRole('button',{name:'发送',exact:true}).boundingBox();
    assert(sendBox.y+sendBox.height<=db.y+db.height);
    await drawer.getByRole('textbox').fill('');
    await drawer.getByLabel('会话工具',{exact:true}).click();
    await drawer.getByRole('button',{name:'Token 用量',exact:true}).click();
    await drawer.getByRole('button',{name:'30 天',exact:true}).click();
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-drawer-usage.png');
    await drawer.getByLabel('会话工具',{exact:true}).click();
    await drawer.getByRole('button',{name:'操作记录',exact:true}).click();
    await drawer.getByText('暂无 Agent 写操作记录').waitFor();
    await drawer.getByLabel('会话工具',{exact:true}).click();
    await drawer.getByRole('button',{name:'操作记录',exact:true}).click();
    await drawer.getByRole('button',{name:'新会话',exact:true}).click();
    await drawer.locator('.agent-welcome').waitFor();
    const beforeNew=await page.evaluate(()=>Object.keys(JSON.parse(localStorage.getItem('_fixture_sessions')||'{}')).length);
    await drawer.getByRole('button',{name:'新会话',exact:true}).click();
    await drawer.getByRole('button',{name:'新会话',exact:true}).click();
    assert.equal(await page.evaluate(()=>Object.keys(JSON.parse(localStorage.getItem('_fixture_sessions')||'{}')).length),beforeNew);
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-drawer-welcome.png');
    await drawer.getByRole('button',{name:'历史会话'}).click();
    await drawer.getByRole('button',{name:'会话操作 项目研究记录',exact:true}).click();
    await drawer.getByRole('button',{name:'多选',exact:true}).click();
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-history-multi.png');
    await drawer.getByRole('button',{name:'删除所选 (1)',exact:true}).click();
    await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-history-delete.png');
    await drawer.getByRole('button',{name:'确认删除',exact:true}).click();
    await drawer.getByRole('button',{name:'关闭会话记录'}).click();
    assert.equal(await drawer.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
    await page.reload();
    await page.addStyleTag({ content: '.pet-wrap{display:none!important}' });
    await page.getByRole('navigation',{name:'主入口'}).getByRole('button',{name:'Agent',exact:true}).click();
    await page.locator('.agent-panel-head').getByRole('button',{name:'Work',exact:true}).click();
    await page.getByText('任务完成，三份文件已生成。',{exact:true}).waitFor();
    assert.equal(await page.locator('.agent-artifact').count(),9);
    await page.locator('.agent-artifact').filter({hasText:'测试歌曲.mp3'}).getByRole('button',{name:'另存为'}).click();
    await page.getByRole('navigation',{name:'主入口'}).getByRole('button',{name:'设置',exact:true}).click();
    const providerSettings=page.locator('.agent-provider-form');
    for(const [provider,label,model] of [['kimi','Kimi','kimi-k3.1-pro'],['glm','智谱 GLM','glm-5.3-flash'],['qwen','千问','qwen3.8-flash']]) {
      await page.getByRole('group',{name:'配置 API 服务商'}).getByRole('button',{name:label,exact:true}).click();
      await providerSettings.getByLabel(label+' API Key',{exact:true}).fill('synthetic-browser-key');
      if(provider==='qwen') {
        assert.equal(await providerSettings.getByLabel('密钥地域').inputValue(),'qianwen');
        await providerSettings.evaluate(el=>el.closest('.card').scrollIntoView({block:'start'}));
        await page.screenshot({path:output+'/'+(dark?'dark':'light')+'-'+width+'-qianwen-settings.png'});
        await providerSettings.getByLabel('密钥地域').selectOption('sg');
        await providerSettings.getByLabel('千问工作空间 ID').fill('ws-fixture');
      }
      await providerSettings.getByRole('button',{name:'保存密钥',exact:true}).click();
      await providerSettings.getByText('已加密保存到本机',{exact:true}).waitFor();
      assert.equal(await providerSettings.getByLabel(label+' API Key',{exact:true}).inputValue(),'');
      assert.equal(await providerSettings.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
      await providerSettings.evaluate(el=>el.closest('.card').scrollIntoView({block:'start'}));
      await page.screenshot({path:output+'/'+(dark?'dark':'light')+'-'+width+'-'+provider+'-settings.png'});
      await page.getByRole('navigation',{name:'主入口'}).getByRole('button',{name:'Agent',exact:true}).click();
      await page.locator('.agent-panel-head').getByRole('button',{name:'Chat',exact:true}).click();
      await page.getByRole('button',{name:'自定义版 · API',exact:true}).click();
      await page.getByRole('button',{name:'模型与思考强度',exact:true}).click();
      await page.getByRole('button',{name:'选择模型',exact:true}).click();
      await page.getByLabel('API 服务商',{exact:true}).selectOption(provider);
      await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-'+provider+'-models.png');
      await page.locator('.agent-model-entry').filter({hasText:model}).getByRole('button').first().click();
      const providerSlider=page.getByRole('slider',{name:'思考强度'});
      assert.equal(await providerSlider.count(),1);
      await providerSlider.focus(); await page.keyboard.press('End');
      assert.equal(JSON.parse(await page.evaluate(()=>localStorage.getItem('wb_agent_options_v1'))).effort,'max');
      await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-'+provider+'-effort.png');
      await page.getByRole('button',{name:'选择模型',exact:true}).click();
      await page.getByRole('button',{name:'添加自定义模型',exact:true}).click();
      await page.getByLabel('自定义模型 ID',{exact:true}).fill('legacy-model-v1');
      await page.getByLabel('自定义模型名称',{exact:true}).fill('保留的旧模型');
      await capture(output+'/'+(dark?'dark':'light')+'-'+width+'-'+provider+'-custom.png');
      await page.getByRole('button',{name:'保存并使用',exact:true}).click();
      await page.evaluate(()=>window.dispatchEvent(new Event('online')));
      assert.equal(JSON.parse(await page.evaluate(()=>localStorage.getItem('wb_agent_options_v1'))).model,'legacy-model-v1');
      await page.getByRole('button',{name:'选择模型',exact:true}).click();
      await page.locator('.agent-model-entry').filter({hasText:model}).getByRole('button').first().click();
      await page.getByRole('button',{name:'重置思考强度',exact:true}).click();
      await page.keyboard.press('Escape');
      await page.getByRole('textbox').fill('验证服务商 '+provider);
      await page.getByRole('button',{name:'发送',exact:true}).click();
      await page.waitForFunction(p=>window.__requests.at(-1)?.options?.provider===p,provider);
      assert.equal(await page.evaluate(()=>window.__requests.at(-1).options.effort),'none');
      await page.waitForFunction(()=>!document.querySelector('button[aria-label="停止生成"]'));
      await page.getByRole('navigation',{name:'主入口'}).getByRole('button',{name:'设置',exact:true}).click();
    }
    report.scenarios.push({width,height,dark,workOverflow,saved,restored:true,webAndLocalApiCalls:0,customChatApiCalls:1,channelSwitch:true,providers:['kimi','glm','qwen']});
    await context.close();
  }
  assert.deepEqual(report.errors, []);
} catch(error) { report.failure=String(error); const pages=browser.contexts().flatMap(c=>c.pages()); if(pages[0]) { await pages[0].screenshot({path:output+'/failure.png'}); report.visible=await pages[0].locator('body').innerText(); } throw error; } finally { await writeFile(output+'/report.json',JSON.stringify(report,null,2)); await browser.close(); }
