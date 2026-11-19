export function installAgentFixture({dark}) {
      localStorage.setItem('wb_dark', dark ? '1' : '0'); localStorage.setItem('wb_agent_open', '1');
      localStorage.setItem('wb_chat_drawer_channel', 'api'); localStorage.setItem('wb_chat_channel', 'web');
      const callbacks = new Map(), listeners = new Map(); let sequence = 0;
      const fileDb = new Promise((resolve,reject)=>{const request=indexedDB.open('work-fixture-files',1);request.onupgradeneeded=()=>request.result.createObjectStore('files');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
      window.__fileAction=async(id,data)=>{const db=await fileDb;return new Promise((resolve,reject)=>{const tx=db.transaction('files',data===undefined?'readonly':'readwrite');const store=tx.objectStore('files');const request=data===undefined?store.get(id):store.put(data,id);tx.oncomplete=()=>resolve(request.result);tx.onerror=()=>reject(tx.error);});};

      window.__emit=(event,payload)=>callbacks.get(listeners.get(event))?.({event,id:1,payload});
      window.__web=[]; window.__saved=[]; window.__workspaceActions=[]; window.isTauri = true; window.__requests = []; window.__badCatalog = false;
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: callback => { const id = ++sequence; callbacks.set(id, callback); return id; }, unregisterCallback: id => callbacks.delete(id),
        invoke: async (command, args = {}) => {
          if (command === 'plugin:sql|select') {
            if (args.query === 'SELECT 1 AS ready') { await new Promise(resolve=>setTimeout(resolve,180)); return [{ready:1}]; }
            if(args.query.includes('FROM meta WHERE key=') && args.values[0]==='agent_profile') { const profile=localStorage.getItem('_fixture_profile'); return profile ? [{value:profile}] : []; }
            if(args.query.includes('FROM memory')) return JSON.parse(localStorage.getItem('_fixture_memory')||'[]')
              .filter(row => (row.scope ?? 'legacy') === args.values[0]
                && (!args.query.includes('source_session_id=') || row.source_session_id === args.values[1] || (args.values[2] && row.source_session_id == null)));
            if(args.query.includes('FROM agent_session')) { const sessions=JSON.parse(localStorage.getItem('_fixture_sessions')||'{}'); if(args.query.includes('WHERE id=')) return sessions[args.values[0]] ? [{payload:JSON.stringify(sessions[args.values[0]])}] : []; return Object.values(sessions).sort((a,b)=>b.updated-a.updated); }
            if (args.query.includes('AS week_in')) return [{ calls: 80, token_in: 420000, token_out: 180000, week_in: 70000, week_out: 30000, week_calls: 12, month_in: 210000, month_out: 90000, month_calls: 40 }];
            if (args.query.includes('GROUP BY day')) return Array.from({ length: 30 }, (_, i) => { const day = new Date(); day.setDate(day.getDate() - 29 + i); const label = `${day.getFullYear()}-${String(day.getMonth()+1).padStart(2,'0')}-${String(day.getDate()).padStart(2,'0')}`; return { day: label, token_in: (i % 6 + 1) * 800, token_out: (i % 4 + 1) * 300, calls: 2 }; });
            return [];
          }
          if (command === 'plugin:sql|execute') {
            if(args.query.includes('INSERT INTO meta') && args.values[0]==='agent_profile') localStorage.setItem('_fixture_profile',args.values[1]);
            const memory=JSON.parse(localStorage.getItem('_fixture_memory')||'[]');
            if(args.query.startsWith('INSERT INTO memory')) memory.unshift({id:args.values[0],content:args.values[1],created_at:args.values[2],scope:args.values[3],source_session_id:args.values[4]});
            if(args.query.startsWith('UPDATE memory')) { const row=memory.find(r=>r.id===args.values[0] && (r.scope ?? 'legacy')===args.values[2]);if(!row)return [0,null];row.content=args.values[1]; }
            if(args.query.startsWith('DELETE FROM memory')) { const i=memory.findIndex(r=>r.id===args.values[0] && (r.scope ?? 'legacy')===args.values[1]);if(i<0)return [0,null];memory.splice(i,1); }
            localStorage.setItem('_fixture_memory',JSON.stringify(memory)); if(args.query.includes('INSERT INTO agent_session')) { const sessions=JSON.parse(localStorage.getItem('_fixture_sessions')||'{}'); sessions[args.values[0]]=JSON.parse(args.values[3]); localStorage.setItem('_fixture_sessions',JSON.stringify(sessions)); } return [1,1]; }
          if (command === 'execute_transaction') { const sessions=JSON.parse(localStorage.getItem('_fixture_sessions')||'{}'); for(const s of args.statements) if(s.query==='DELETE FROM agent_session WHERE id=$1') delete sessions[s.values[0]]; localStorage.setItem('_fixture_sessions',JSON.stringify(sessions)); return null; }
          if (command === 'plugin:event|listen') { listeners.set(args.event, args.handler); return ++sequence; }
          if (command === 'backgrounds_read') return { app: null, player: null };
          if (command.startsWith('agent_web_')) { window.__web.push({command,args}); return null; }
          if(command==='agent_workspace_pick') return {id:'fixture',path:'D:\\Fixture',permission:'assist'};
          if(command==='agent_workspace_permission' || command==='agent_workspace_revoke') { window.__workspaceActions.push({command,args}); return true; }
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
            if(command==='save_api_key') { const configs=JSON.parse(localStorage.getItem('_fixture_provider_config')||'{}'); configs[args.provider]={region:args.region,workspace:args.workspace,baseUrl:args.baseUrl}; localStorage.setItem('_fixture_provider_config',JSON.stringify(configs)); }
            return null;
          }
          if (command === 'test_connection') return '合成连接测试完成（不是实际 API 验收）';
          if (command === 'deepseek_models') {
            if(args?.provider && args.provider!=='deepseek') {
              const model = { kimi:'kimi-k3.1-pro', glm:'glm-5.3-flash', qwen:'qwen3.8-flash',
                codex:'gpt-6.1-sol', grok:'grok-4.7', openai:'gpt-5.4-mini', xai:'grok-4.7', gemini:'models/gemini-3.8-flash' }[args.provider];
              return [{ id: model, ...(['kimi', 'glm', 'qwen'].includes(args.provider) ? { input_modalities: ['text'] } : {}) }];
            }
            if (window.__badCatalog) throw Error('synthetic unavailable');
            return [ { id: 'deepseek-flash', name: 'DeepSeek V4.1 Flash', input_modalities: ['text', 'image'], effort: { supported_levels: ['low', 'high', 'max'] } }, { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', input_modalities: ['text'], effort: { supported_levels: ['low', 'high', 'max'] } } ];
          }
          if (command === 'chat_stream') {
            window.__requests.push(args);
            if(window.__streamManually) { window.__activeRequest=args.requestId; return; }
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

}
