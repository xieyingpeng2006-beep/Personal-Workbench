import { beforeEach,expect,it,vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { lxImport,lxSong } from '../src/lib/music/lx';
import { fromSong,toSong } from '../src/lib/music/bridge';
import { MusicService } from '../src/lib/music/service';
import { musicContext } from '../src/lib/music/context';
import { RequestScope } from '../src/lib/requests';
import { playlists } from '../src/lib/music/playlists';
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}));
const item={id:'same',title:'歌曲',artist:'作者',album:'',durationMs:1000,musicInfo:{songmid:'same'}};
const ctx=()=>{const scope=new RequestScope();return musicContext(scope,scope.start());};
beforeEach(()=>vi.mocked(invoke).mockReset());
it('separates plugin, catalog and quality identities through Song and Track',()=>{
 const a=lxSong('one','tx',item,'128k');
 expect(a.id).not.toBe(lxSong('two','tx',item,'128k').id);
 expect(a.id).not.toBe(lxSong('one','kw',item,'128k').id);
 expect(a.id).not.toBe(lxSong('one','tx',item,'320k').id);
 expect(toSong(fromSong(a))).toMatchObject(a);
});
it('imports only a native picker token or explicit URL grants',async()=>{
 vi.mocked(invoke).mockResolvedValue({});
 await lxImport('fixture',{kind:'file',token:'one-shot'},['api.example.com']);
 expect(invoke).toHaveBeenCalledWith('lx_import_source',{args:{name:'fixture',input:{kind:'file',token:'one-shot'},allowedDomains:['api.example.com'],sourceId:undefined}});
});
it('does not cache plugin media URLs across resolutions and never queries account cookies',async()=>{
 vi.mocked(invoke).mockResolvedValue({url:'http://127.0.0.1/proxy'});
 const service=new MusicService(),track=fromSong(lxSong('one','tx',item,'128k'));
 await service.resolvePlayback(track,ctx());await service.resolvePlayback(track,ctx());
 expect(vi.mocked(invoke).mock.calls.filter(([name])=>name==='lx_get_play_url')).toHaveLength(2);
 expect(await service.accountStatus('lx')).toEqual({status:'unsupported'});
 expect(vi.mocked(invoke).mock.calls.every(([name])=>name==='lx_get_play_url')).toBe(true);
});
it('cancels the worker and releases a late media session using the caller-known id',async()=>{
 let resolve!:(r:unknown)=>void;
 const pending=new Promise(r=>{resolve=r;});
 vi.mocked(invoke).mockImplementation(name=>name==='lx_get_play_url'?pending:Promise.resolve());
 const scope=new RequestScope(),context=musicContext(scope,scope.start());
 const task=new MusicService().resolvePlayback(fromSong(lxSong('one','tx',item,'128k')),context);
 const result=task.catch(e=>e);
 const args=vi.mocked(invoke).mock.calls.find(([n])=>n==='lx_get_play_url')![1] as {args:{requestId:string}};
 scope.cancel();resolve({url:'http://127.0.0.1/late'});await result;
 expect(invoke).toHaveBeenCalledWith('cancel_request',{requestId:args.args.requestId});
 expect(invoke).toHaveBeenCalledWith('music_release_session',{sessionId:args.args.requestId});
});
it('rejects persistent LX playlist snapshots before IPC',async()=>{
 await expect(playlists.add('list',[lxSong('one','tx',item,'128k')])).rejects.toThrow('暂不支持');
 expect(invoke).not.toHaveBeenCalled();
});
