import { invoke } from '@tauri-apps/api/core';
import { assertCurrent } from '../context';
import { MusicError } from '../errors';
import type { MusicSourceAdapter } from '../types';
export const lx:MusicSourceAdapter={
  id:'lx',capabilities:{search:'unsupported',playback:'supported',lyrics:'unsupported',account:'unsupported',playlists:'unsupported'},
  async search(){throw new MusicError('unsupported','请在 LX 音源面板选择插件搜索');},
  async resolvePlayback(track,ctx){
    if(track.ref.source!=='lx'||!track.lx)throw new MusicError('unsupported','LX 曲目信息缺失');
    assertCurrent(ctx);
    const id=crypto.randomUUID();
    const release=()=>{void invoke('music_release_session',{sessionId:id}).catch(()=>{});};
    const cancel=()=>{void invoke('cancel_request',{requestId:id}).catch(()=>{});release();};
    ctx.signal.addEventListener('abort',cancel,{once:true});
    try{
      const resource=await invoke<{url:string;session_id:string;version:string}>('lx_get_play_url',{args:{...track.lx,requestId:id}});
      assertCurrent(ctx);
      return {requestedRef:track.ref,resolvedTrack:track,url:resource.url,release,
        suspend:()=>invoke<void>('music_suspend_session',{sessionId:id})};
    }catch(error){release();throw error;}
    finally{ctx.signal.removeEventListener('abort',cancel);}
  },
  async lyrics(){return {status:'unsupported',lrc:''};},
  async accountStatus(){return {status:'unsupported'};},
  async saveAccount(){throw new MusicError('unsupported','插件不能读取账号');},
  async clearAccount(){throw new MusicError('unsupported','插件没有账号权限');},
};
