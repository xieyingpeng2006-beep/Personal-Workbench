import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';
import {expect,it,vi} from 'vitest';
import {createHash} from 'node:crypto';

const compat=readFileSync('src-tauri/src/music/lx_source/compat.js','utf8');
const polyfills=readFileSync('src-tauri/src/music/lx_source/polyfills.js','utf8');
const init="lx.send('inited',{sources:{tx:{actions:['musicUrl'],qualitys:['128k']}}});";
function fixture(script:string, replies:object[]=[]){
 const context=createContext({});
 const log=vi.fn();
 const codec=(action:string,value:string,format:BufferEncoding)=>action==='from'
  ? JSON.stringify(Array.from(Buffer.from(value,format)))
  : Buffer.from(JSON.parse(value)).toString(format);
 const cryptoApi=runInContext(polyfills,context)(codec,(value:string)=>createHash('md5').update(value).digest('hex'),()=> '[]');
 let polled=false;
 const bindings=runInContext(compat,context)(()=>{},()=> {if(!polled){polled=true;return '[]';}return JSON.stringify(replies.splice(0));},()=>0,cryptoApi,codec,{metadata:{},operation:{kind:'resolve',catalog:'tx',quality:'128k',music_info:{}}},{inited:()=>{},error:log});
 runInContext(init+script,context,{filename:'lx-source.js'});
 return {...bindings,log};
}
it('records synchronous error type, message and source stack while keeping IPC generic',()=>{
 const f=fixture("lx.on('request',()=>lx.utils.crypto.aesEncrypt('x')); ");
 expect(JSON.parse(f.drive())).toEqual({error:'script_error'});
 expect(f.log).toHaveBeenCalledOnce();
 expect(f.log.mock.calls[0][0]).toBe('UnsupportedAPIError');
 expect(f.log.mock.calls[0][1]).toBe('Unsupported API: lx.utils.crypto.aesEncrypt');
 expect(f.log.mock.calls[0][2]).toContain('lx-source.js');
});
it('supports console grouping used at the real source resolve entry',async()=>{
 const f=fixture("lx.on('request',async()=>{console.group('track');console.groupCollapsed('detail');console.info('ignored');console.groupEnd();console.groupEnd();return 'ok'});");
 f.drive();await Promise.resolve();await Promise.resolve();
 expect(JSON.parse(f.drive())).toEqual({result:'ok'});
 expect(f.log).not.toHaveBeenCalled();
});
it('identifies unavailable WebCrypto APIs rather than returning fake crypto results',async()=>{
 const f=fixture("lx.on('request',async()=>crypto.subtle.encrypt({},null,new Uint8Array()));");
 f.drive();await Promise.resolve();await Promise.resolve();await Promise.resolve();
 expect(JSON.parse(f.drive())).toEqual({error:'script_error'});
 expect(f.log.mock.calls[0][0]).toBe('UnsupportedAPIError');
 expect(f.log.mock.calls[0][1]).toBe('Unsupported API: crypto.subtle.encrypt');
});
it('identifies blocked request header names without exposing values and preserves source location',async()=>{
 const f=fixture("lx.on('request',()=>lx.request('https://example.com/',{headers:{'User-Agent':'private-user','X-Request-Key':'private-key'}}));",[{sequence:1,error:'header_forbidden'}]);
 f.drive();f.drive();await Promise.resolve();await Promise.resolve();
 expect(JSON.parse(f.drive())).toEqual({error:'script_error'});
 expect(f.log.mock.calls[0][0]).toBe('UnsupportedAPIError');
 expect(f.log.mock.calls[0][1]).toBe('Unsupported API: lx.request headers User-Agent, X-Request-Key (header_forbidden)');
 expect(f.log.mock.calls[0][2]).toContain('lx-source.js:');
 expect(JSON.stringify(f.log.mock.calls)).not.toContain('private-');
});
it('records asynchronous rejection details',async()=>{
 const f=fixture("lx.on('request',async()=>{throw new SyntaxError('empty JSON parameter')});");
 f.drive();await Promise.resolve();await Promise.resolve();
 expect(JSON.parse(f.drive())).toEqual({error:'script_error'});
 expect(f.log.mock.calls[0][0]).toBe('SyntaxError');
 expect(f.log.mock.calls[0][1]).toBe('empty JSON parameter');
});
it('bounds diagnostics once even for broken getters and long messages',()=>{
 const f=fixture("lx.on('request',async()=> 'ok');");
 f.report({name:'X'.repeat(1000),message:'m'.repeat(10000),stack:'s'.repeat(10000)});
 f.report(new Error('late'));
 expect(f.log).toHaveBeenCalledOnce();
 expect(f.log.mock.calls[0].map((s:string)=>s.length)).toEqual([64,512,2048]);
 const broken=fixture("lx.on('request',async()=> 'ok');");
 broken.report({get name(){throw Error()},get message(){throw Error()},get stack(){throw Error()}});
 expect(broken.log).toHaveBeenCalledWith('ThrownValue','Unreadable exception','');
});
