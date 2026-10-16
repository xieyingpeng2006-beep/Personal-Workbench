import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';
import {expect,it,vi} from 'vitest';

const script=readFileSync('examples/lx/netease-official-test.js','utf8');
it('keeps the repository credential placeholder empty',()=>{
 expect(script.includes("const MUSIC_U = '';" )).toBe(true);
});
const compat=readFileSync('src-tauri/src/music/lx_source/compat.js','utf8');
async function run(body:unknown,options:{status?:number;token?:string;id?:string;musicInfo?:unknown;probe?:boolean;error?:string}={}) {
 const context=createContext({}); const emit=vi.fn(); const errors=vi.fn();const log=vi.fn();
 let reply=false;
 const bindings=runInContext(compat,context)(emit,()=>reply?JSON.stringify([{sequence:1,status:options.status??200,body:typeof body==='string'?body:JSON.stringify(body),headers:{'content-type':'application/json'},error:options.error}]):'[]',()=>0,{},()=>{},
  {metadata:{},operation:options.probe?{kind:'probe'}:{kind:'resolve',catalog:'wy',quality:'128k',music_info:options.musicInfo??{songmid:options.id??'123'}}},
  {inited:()=>{},error:errors,console:log,consoleEnabled:true});
 runInContext(script.replace("const MUSIC_U = '';",`const MUSIC_U = ${JSON.stringify(options.token??'')};`),context,{filename:'lx-source.js'});
 let result=bindings.drive();reply=true;
 for(let i=0;i<5&&!result;i++){await Promise.resolve();result=bindings.drive();}
 return {result:JSON.parse(result),requests:emit.mock.calls.map(([raw])=>JSON.parse(raw)),errors,log};
}
it('uses only the official form endpoint without crypto and returns validated HTTPS CDN audio',async()=>{
 const f=await run({code:200,data:[{id:123,code:200,url:'http://m1.music.126.net/song.mp3?sign=fixture'}]});
 expect(f.result).toEqual({result:'https://m1.music.126.net/song.mp3?sign=fixture'});
 expect(f.requests).toHaveLength(1);
 const request=f.requests[0];
 expect(request.url).toBe('https://music.163.com/api/song/enhance/player/url');
 expect(request.options).toMatchObject({method:'POST',body:'ids=%5B123%5D&br=128000',headers:{Referer:'https://music.163.com/','content-type':'application/x-www-form-urlencoded'}});
 expect(request.options.headers.Cookie).toBeUndefined();
 expect(JSON.stringify(f.log.mock.calls)).not.toContain('sign=fixture');
});
it('extracts the requested ID from object, JSON string and JSON pasted into songmid',async()=>{
 const info={songmid:'1430287528'};
 for(const musicInfo of [info,JSON.stringify(info),{songmid:JSON.stringify(info)},{songmid:1430287528},{songmid:' 1430287528 '}]){
  const f=await run({code:200,data:[{id:1430287528,code:200,url:'https://m1.music.126.net/song.mp3'}]},{musicInfo});
  expect(f.result).toHaveProperty('result');
  expect(f.requests[0].options.body).toBe('ids=%5B1430287528%5D&br=128000');
 }
});
it('filters a pasted full browser Cookie to MUSIC_U and rejects ambiguous or injected credentials',async()=>{
 for(const token of ['tracking=discard; MUSIC_U=fixture-private-token; __csrf=discard;','MUSIC_U=fixture-private-token','fixture-private-token']) {
  const f=await run({code:200,data:[]},{token});
  expect(f.requests[0].options.headers.Cookie).toBe('MUSIC_U=fixture-private-token');
  expect(JSON.stringify(f.log.mock.calls)).not.toContain('fixture-private-token');
 }
 for(const token of ['tracking=x; __csrf=y','MUSIC_U=first; MUSIC_U=second','MUSIC_U=','MUSIC_U=x\r\nHost: evil']){
  const f=await run({}, {token});expect(f.requests).toHaveLength(0);expect(f.result).toEqual({error:'script_error'});
 }
});
it('probe performs no network and manually supplied MUSIC_U is never logged',async()=>{
 expect((await run({}, {probe:true})).requests).toHaveLength(0);
 const f=await run({code:200,data:[{id:123,code:404,url:null}]},{token:'fixture-private-token'});
 expect(f.requests[0].options.headers.Cookie).toBe('MUSIC_U=fixture-private-token');
 expect(f.errors.mock.calls[0][1]).toBe('official_no_url_404');
 expect(JSON.stringify([f.errors.mock.calls,f.log.mock.calls])).not.toContain('fixture-private-token');
});
it('distinguishes invalid input, HTTP, business, empty URL, trial and untrusted host failures',async()=>{
 for(const [body,options,message] of [
  [{},{id:'not-a-song'},'official_invalid_songmid'],
  [{},{status:403},'official_http_403'],
  [{code:301},{},'official_api_301'],
  [{code:200,data:[]},{},'official_missing_track'],
  [{code:200,data:[{id:456,code:200,url:'https://m1.music.126.net/a'}]},{},'official_missing_track'],
  [{code:200,data:[{id:123,code:200,url:'https://m1.music.126.net/a',freeTrialInfo:{}}]},{},'official_trial_only'],
  [{code:200,data:[{id:123,code:200,url:'https://music.126.net.evil.com/a'}]},{},'official_unexpected_media_host'],
  [{},{error:'http_timeout'},'http_timeout'],
 ] as const){
  const f=await run(body,options);expect(f.result).toEqual({error:'script_error'});expect(f.errors.mock.calls[0][1]).toBe(message);
 }
});
