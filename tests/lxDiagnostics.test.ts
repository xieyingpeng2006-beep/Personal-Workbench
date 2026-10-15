import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';
import {expect,it,vi} from 'vitest';
import {createHash} from 'node:crypto';

const compat=readFileSync('src-tauri/src/music/lx_source/compat.js','utf8');
const polyfills=readFileSync('src-tauri/src/music/lx_source/polyfills.js','utf8');
const init="lx.send('inited',{sources:{tx:{actions:['musicUrl'],qualitys:['128k']}}});";
function fixture(script:string, replies:object[]=[], consoleEnabled=true){
 const context=createContext({});
 const log=vi.fn();
 const consoleLog=vi.fn();
 const codec=(action:string,value:string,format:BufferEncoding)=>action==='from'
  ? JSON.stringify(Array.from(Buffer.from(value,format)))
  : Buffer.from(JSON.parse(value)).toString(format);
 const cryptoApi=runInContext(polyfills,context)(codec,(value:string)=>createHash('md5').update(value).digest('hex'),()=> '[]');
 let polled=false;
 const bindings=runInContext(compat,context)(()=>{},()=> {if(!polled){polled=true;return '[]';}return JSON.stringify(replies.splice(0));},()=>0,cryptoApi,codec,{metadata:{},operation:{kind:'resolve',catalog:'tx',quality:'128k',music_info:{}}},{inited:()=>{},error:log,console:consoleLog,consoleEnabled});
 runInContext(init+script,context,{filename:'lx-source.js'});
 return {...bindings,log,consoleLog};
}
it('forwards bounded console milestones and numeric API codes without bodies, URLs or credentials',()=>{
 const f=fixture(`lx.on('request',async()=> 'ok');
 console.group('Handle Action(musicUrl)');
 console.log('--- start --- https://example.com/path?key=private-url');
 console.log('API Response:',{code:403,data:'private-body',get statusCode(){throw Error('getter executed')}});
 console.warn('X-Request-Key','private-key');
 console.log('Cookie','private-cookie');
 console.log({toString(){throw Error('coercion executed')},toJSON(){throw Error('json executed')}});
 for(let i=0;i<100;i++)console.log('step',i);
 `);
 expect(f.consoleLog).toHaveBeenCalledTimes(32);
 const data=JSON.stringify(f.consoleLog.mock.calls);
 expect(data).toContain('Handle Action(musicUrl)');
 expect(data).toContain('code=403');
 expect(data).toContain('lx-source.js');
 expect(data).not.toContain('private-');
 expect(data).not.toContain('executed');
 expect(f.log).not.toHaveBeenCalled();
 for(const [,message,stack] of f.consoleLog.mock.calls){expect(message.length).toBeLessThanOrEqual(512);expect(stack.length).toBeLessThanOrEqual(2048);}
});
it('keeps release console silent and preserves assert truthiness',()=>{
 const f=fixture(`lx.on('request',async()=> 'ok');console.assert(true,'hidden');console.assert(false,'failed');`);
 expect(f.consoleLog).toHaveBeenCalledOnce();
 expect(f.consoleLog.mock.calls[0][1]).toBe('failed');
 const release=fixture(`lx.on('request',async()=> 'ok');console.log('hidden');`,[],false);
 expect(release.consoleLog).not.toHaveBeenCalled();
});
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
 const f=fixture("lx.on('request',()=>lx.request('https://example.com/',{headers:{Cookie:'private-cookie',Authorization:'private-token',Host:'private-host'}}));",[{sequence:1,error:'header_forbidden'}]);
 f.drive();f.drive();await Promise.resolve();await Promise.resolve();
 expect(JSON.parse(f.drive())).toEqual({error:'script_error'});
 expect(f.log.mock.calls[0][0]).toBe('UnsupportedAPIError');
 expect(f.log.mock.calls[0][1]).toBe('Unsupported API: lx.request headers Cookie, Authorization, Host (header_forbidden)');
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
