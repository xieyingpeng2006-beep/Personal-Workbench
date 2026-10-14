import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {invoke} from '@tauri-apps/api/core';
import {LxSources} from '../src/components/music/LxSources';
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}));
vi.mock('../src/lib/player',()=>({player:{setQueue:vi.fn(),invalidateUrls:vi.fn()}}));
const source={id:'fixture',version:'version',file_hash:'abc',name:'测试',enabled:true,capabilities:{sources:{kw:{type:'music',actions:['musicUrl'],qualitys:['320k']}},extensions:[]}};
beforeEach(()=>{vi.mocked(invoke).mockReset();vi.mocked(invoke).mockResolvedValue([source]);});
afterEach(cleanup);
it('shows persisted grants separately and saves edits before asking for a fresh probe',async()=>{
 let stored={...source,allowed_domains:[] as string[]};
 vi.mocked(invoke).mockImplementation(async (name,args)=>{
  if(name==='lx_set_source_domains'){stored={...stored,enabled:false,allowed_domains:(args as {allowedDomains:string[]}).allowedDomains};return;}
  return [stored];
 });
 render(<LxSources/>);await act(async()=>{});
 fireEvent.change(screen.getByLabelText('已导入音源'),{target:{value:'fixture'}});
 expect(screen.getByText(/空（禁止所有网络和音频地址）/)).toBeTruthy();
 fireEvent.change(screen.getByLabelText('运行域名白名单'),{target:{value:'example.com'}});
 expect((screen.getByLabelText('已选音源运行域名') as HTMLInputElement).value).toBe('');
 fireEvent.change(screen.getByLabelText('已选音源运行域名'),{target:{value:'www.soundhelix.com'}});
 fireEvent.click(screen.getByText('保存运行域名'));await act(async()=>{});
 expect(invoke).toHaveBeenCalledWith('lx_set_source_domains',{sourceId:'fixture',expectedVersion:'version',allowedDomains:['www.soundhelix.com']});
 expect(screen.getByText('检查并启用')).toBeTruthy();
 expect(screen.getByText('已保存的运行域名：www.soundhelix.com')).toBeTruthy();
});
it('initialization timeout explains the failure and leaves the source disabled',async()=>{
 vi.mocked(invoke).mockImplementation(name=>name==='lx_set_source_status'?Promise.reject('init_timeout'):Promise.resolve([{...source,enabled:false}]));
 render(<LxSources/>);await act(async()=>{});
 fireEvent.change(screen.getByLabelText('已导入音源'),{target:{value:'fixture'}});
 fireEvent.click(screen.getByText('检查并启用'));await act(async()=>{});
 expect(screen.getByText('插件初始化超时，可能是脚本过大或包含复杂的同步网络请求')).toBeTruthy();
 expect(screen.getByText('检查并启用')).toBeTruthy();
 expect(vi.mocked(invoke).mock.calls.filter(([name])=>name==='lx_list_sources')).toHaveLength(1);
});
it('standard LX offers parsing and selects its actual platform and quality',async()=>{
 render(<LxSources/>);await act(async()=>{});
 fireEvent.change(screen.getByLabelText('已导入音源'),{target:{value:'fixture'}});
 expect(screen.getByText('此音源仅支持解析。标准 LX 不提供搜索能力。')).toBeTruthy();
 expect((screen.getByLabelText('插件平台') as HTMLSelectElement).value).toBe('kw');
 expect((screen.getByLabelText('插件音质') as HTMLSelectElement).value).toBe('320k');
 expect(screen.queryByText('插件搜索')).toBeNull();
});
it('import commit cannot be falsely cancelled and refreshes only after successful save',async()=>{
 let finish!:(v:unknown)=>void;const pending=new Promise(r=>{finish=r;});
 vi.mocked(invoke).mockImplementation(name=>name==='lx_import_source'?pending:Promise.resolve([]));
 render(<LxSources/>);await act(async()=>{});
 fireEvent.change(screen.getByLabelText('脚本 URL'),{target:{value:'https://example.com/source.js'}});
 fireEvent.click(screen.getByText('从 URL 导入'));await act(async()=>{});
 expect(screen.queryByText('取消等待')).toBeNull();
 expect((screen.getByText('从 URL 导入') as HTMLButtonElement).disabled).toBe(true);
 expect(vi.mocked(invoke).mock.calls.filter(([n])=>n==='lx_list_sources')).toHaveLength(1);
 await act(async()=>{finish(source);});
 expect(vi.mocked(invoke).mock.calls.filter(([n])=>n==='lx_list_sources')).toHaveLength(2);
});
it('unmount cancels an asynchronous probe without touching another playback source',async()=>{
 vi.mocked(invoke).mockImplementation(name=>name==='lx_set_source_status'?new Promise(()=>{}):Promise.resolve([source]));
 const view=render(<LxSources/>);await act(async()=>{});
 fireEvent.change(screen.getByLabelText('已导入音源'),{target:{value:'fixture'}});
 fireEvent.click(screen.getByText('检查能力'));await act(async()=>{});
 const args=vi.mocked(invoke).mock.calls.find(([n])=>n==='lx_set_source_status')![1];
 view.unmount();
 expect(invoke).toHaveBeenCalledWith('cancel_request',{requestId:args!.requestId});
 expect(vi.mocked(invoke).mock.calls.some(([n])=>n==='music_play_url')).toBe(false);
});
