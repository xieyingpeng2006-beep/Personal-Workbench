// Isolated browser fixture: no real account, DB or user playback is touched.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.WB_PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 840 }, reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    localStorage.setItem('wb_agent_open', '0');
    let next = 0;
    window.__TAURI_INTERNALS__ = { transformCallback: () => ++next, unregisterCallback() {}, invoke: async (command, args = {}) => {
      if (command === 'plugin:sql|load') return args.db;
      if (command === 'plugin:sql|select') return [];
      if (command === 'plugin:sql|execute') return { rowsAffected: 1, lastInsertId: 1 };
      if (command === 'plugin:event|listen') return ++next;
      if (command === 'system_player_connect' || command === 'playlist_list' || command === 'playlist_items') return [];
      if (command === 'library_list') return { roots: [], tracks: [] };
      if (command === 'lyric_state') return { binding: null, cache: null, generation: 0 };
      if(command==='lx_list_sources') return [{id:'fixture',version:'fixture-v1',name:'自建兼容测试音源',file_hash:'a'.repeat(64),enabled:true,capabilities:{sources:{tx:{type:'music',actions:['musicUrl'],qualitys:['128k']}},extensions:['wb.search.v1']}}];
      if(command==='lx_search') return {items:[{id:'fixture',title:'自建测试歌曲',artist:'测试作者',album:'',durationMs:1000,musicInfo:{songmid:'fixture'}}],nextCursor:null};
      if (command === 'music_search') {
        if (args.source === 'qqmusic' && args.keyword === '受限') throw '[unavailable] QQ音乐暂无匹配或接口/签名受限';
        return [{ source: args.source, id: 'same', name: `${args.source}测试曲`, artist: '歌手', album: '', pic: '', durationMs: 120000 }];
      }
      if (command === 'music_play_url') {
        if (window.__qqSmokeUrl) return window.__qqSmokeUrl;
        throw '[unavailable] 该歌曲暂无版权/需VIP，或解析失败';
      }
      if (command === 'music_lyric') return '[00:00]歌词';
      if (command === 'music_account_status') return { status: 'unconfigured', configured: false };
      if (command === 'default_task_file') return '';
      return false;
    }};
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env.WB_LAYOUT_URL || 'http://localhost:1420');
  const rail = page.getByRole('navigation', {name:'主入口'});
  await rail.getByRole('button',{name:'音乐播放器',exact:true}).click();
  await page.getByRole('button',{name:'LX 音源',exact:true}).click();
  await page.getByLabel('已导入音源').selectOption('fixture');
  await page.getByLabel('插件搜索关键词').fill('fixture');
  await page.getByRole('button',{name:'插件搜索',exact:true}).click();
  await page.getByText('自建测试歌曲 — 测试作者',{exact:false}).waitFor();
  const output=process.env.WB_LAYOUT_OUTPUT_DIR;
  if(output)await mkdir(output,{recursive:true});
  for(const width of [400,736,1280]) {
    await page.setViewportSize({width,height:900});
    for(const theme of ['light','dark']) {
      await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
      const panel=page.getByRole('region',{name:'LX 音源管理'});
      const box=await panel.boundingBox();assert(box&&box.x>=0&&box.x+box.width<=width+1&&box.y+box.height<=900);
      assert(await page.getByRole('button',{name:'选择本地 .js',exact:true}).isVisible());
      assert(await page.getByRole('button',{name:'收起播放器',exact:true}).isVisible());
      assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      if(output)await page.screenshot({path:path.join(output,`lx-${width}-${theme}.png`)});
    }
  }
  assert.deepEqual(errors,[]);console.log('PASS LX management/search: 400/736/1280px light/dark, controls accessible, no horizontal overflow, no page errors.');
} finally {await browser.close();}
