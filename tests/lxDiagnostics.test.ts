import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';
import {expect,it,vi} from 'vitest';

const compat=readFileSync('src-tauri/src/music/lx_source/compat.js','utf8');
const init="lx.send('inited',{sources:{tx:{actions:['musicUrl'],qualitys:['128k']}}});";
function fixture(script:string){
 const context=createContext({});
 const log=vi.fn();
 const bindings=runInContext(compat,context)(()=>{},()=> '[]',()=>0,()=>'',()=>'',{metadata:{},operation:{kind:'resolve',catalog:'tx',quality:'128k',music_info:{}}},{inited:()=>{},error:log});
 runInContext(init+script,context,{filename:'lx-source.js'});
 return {...bindings,log};
}
it('records synchronous error type, message and source stack while keeping IPC generic',()=>{
 const f=fixture("lx.on('request',()=>lx.utils.crypto.aesEncrypt('x')); ");
 expect(JSON.parse(f.drive())).toEqual({error:'script_error'});
 expect(f.log).toHaveBeenCalledOnce();
 expect(f.log.mock.calls[0][0]).toBe('TypeError');
 expect(f.log.mock.calls[0][1]).toContain('aesEncrypt');
 expect(f.log.mock.calls[0][2]).toContain('lx-source.js');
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
