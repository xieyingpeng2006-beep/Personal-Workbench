// Run with an otherwise idle tauri dev WebView2 and a temporary localhost CDP
// port. Native key/close actions are performed separately, never faked as IPC.
// No database, account or disk media files are touched.
import assert from "node:assert/strict";

const mode = process.argv[2] ?? "read";
assert(["prepare", "read", "cleanup"].includes(mode), "Use prepare/read/cleanup");
const port = process.env.WB_TEST_CDP_PORT ?? "19223";
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = targets.find(t => t.type === "page" && /^http:\/\/localhost:1420\//.test(t.url));
assert(target, "Development WebView not found");
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});
try {
  const expression = `(async () => {
    const { player } = await import('/src/lib/player.ts');
    const bridge = globalThis[Symbol.for('personal-workbench.system-controls')]?.owner;
    if (!bridge?.connected) throw Error('System bridge is not ready');
    const mode = ${JSON.stringify(mode)};
    if (mode === 'prepare') {
      if (player.audio.src || ['netease','kugou','local'].some(s => player.queueFor(s).length)) throw Error('Player must be idle with empty queues');
      if (window.__wbSystemSmoke) throw Error('Fixture already exists');
      const rate=8000, seconds=180, bytes=new ArrayBuffer(44+rate*seconds*2), view=new DataView(bytes);
      const str=(offset,text)=>{for(let i=0;i<text.length;i++)view.setUint8(offset+i,text.charCodeAt(i));};
      str(0,'RIFF');view.setUint32(4,bytes.byteLength-8,true);str(8,'WAVEfmt ');view.setUint32(16,16,true);
      view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,rate,true);view.setUint32(28,rate*2,true);
      view.setUint16(32,2,true);view.setUint16(34,16,true);str(36,'data');view.setUint32(40,bytes.byteLength-44,true);
      const url=URL.createObjectURL(new Blob([bytes],{type:'audio/wav'}));
      const prefix='p4-system-smoke-'+crypto.randomUUID();
      window.__wbSystemSmoke={audio:player.audio,url,prefix,source:player.queueSource};
      await player.setQueue([0,1].map(i=>({source:'local',id:prefix+'-'+i,name:prefix+'-'+i,artist:'',album:'',pic:'',localUrl:url,durationMs:180000})),0);
      player.seek(30);
      if (!player.playing) throw Error('Fixture failed to play: '+player.error);
    }
    const fixture=window.__wbSystemSmoke;
    if (mode === 'cleanup' && fixture) {
      if (!player.queueFor('local').every(s=>s.id.startsWith(fixture.prefix))) throw Error('User changed queue; refuse cleanup');
      player.clearQueue('local');
      // Restore the original empty active source without loading anything.
      player.playbackSource=fixture.source;
      player.emit();
      URL.revokeObjectURL(fixture.url);delete window.__wbSystemSmoke;
    }
    return {connected:bridge.connected,playing:player.playing,loading:player.loading,paused:player.audio.paused,
      readyState:player.audio.readyState,position:player.audio.currentTime,index:player.index,
      fixtureSong:!!fixture&&!!player.song?.id.startsWith(fixture.prefix),sameAudio:!fixture||fixture.audio===player.audio,
      mediaError:!!player.audio.error,lastNativeCommand:bridge.lastCommand};
  })()`;
  const response = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("CDP timeout")), 15000);
    socket.addEventListener("message", event => {
      const message = JSON.parse(event.data);
      if (message.id !== 1) return;
      clearTimeout(timer);
      if (message.error) reject(new Error(JSON.stringify(message.error)));
      else resolve(message.result);
    });
    socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } }));
  });
  assert(!response.exceptionDetails, response.exceptionDetails?.exception?.description ?? "Evaluation failed");
  console.log(JSON.stringify(response.result.value));
} finally { socket.close(); }
