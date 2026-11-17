// Isolated real-browser QA: all IPC is stubbed; never opens user data or native UI.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { assertGlassForeground } from "./visual-contrast.mjs";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.WB_PLAYWRIGHT_PATH || "playwright");
const browser = await chromium.launch({ channel:"msedge", headless:true });
const context = await browser.newContext({viewport:{width:1280,height:840}});
await context.addInitScript(() => {
  localStorage.setItem("wb_agent_open","0");
  window.isTauri=true;
  let sequence=0;
  window.fixtureChoices={app:null,player:null,player_fullscreen:null};
  const canvas=document.createElement("canvas");canvas.width=1280;canvas.height=720;
  const ctx=canvas.getContext("2d");
  ["#e8384f","#16b2b5","#325bdd","#f4c435"].forEach((color,i)=>{ctx.fillStyle=color;ctx.fillRect(i*320,0,320,720);});
  const resource={entry:{path:"C:\\fixture.png",kind:"image",width:1280,height:720,bytes:10000,modified:1},url:canvas.toDataURL(),error:null};
  window.fixtureResource=resource;
  window.fixtureIcon=canvas.toDataURL();window.iconRequests=0;
  window.__TAURI_INTERNALS__={transformCallback:()=>++sequence,unregisterCallback:()=>{},invoke:async(command,args={})=>{
    if(command==="backgrounds_read")return window.fixtureChoices;
    if(command==="application_icon"){window.iconRequests++;if(window.fixtureIconFailure)throw Error('offline fixture');return window.fixtureIcon;}
    if(command==="backgrounds_pick")return {token:"fixture",...window.fixtureResource};
    if(command==="backgrounds_commit"){window.fixtureChoices[args.target]=window.fixtureResource;return window.fixtureResource;}
    if(command==="backgrounds_reset"){window.fixtureChoices[args.target]=null;return;}
    if(command==="plugin:sql|load")return args.db;
    if(command==="plugin:sql|select")return [];
    if(command==="plugin:sql|execute")return {rowsAffected:1,lastInsertId:1};
    if(command==="plugin:event|listen")return ++sequence;
    if(command==="system_player_connect"||command==="playlist_list"||command==="playlist_items")return [];
    if(command==="lyric_state")return {binding:null,cache:null,generation:0};
    if(command==="library_list")return {roots:[],tracks:[]};
    if(command==="default_task_file")return "";
    if(command==="has_music_cookie"||command==="has_api_key"||command==="plugin:notification|is_permission_granted")return false;
    return null;
  }};
  window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
});
const page=await context.newPage(), errors=[];
page.on("pageerror",error=>errors.push(error.message));
const output=process.env.WB_LAYOUT_OUTPUT_DIR;
if(output)await mkdir(output,{recursive:true});
const rail=()=>page.getByRole("navigation",{name:"主入口"});
const geometry=()=>page.locator(".mp-mask").evaluate(root=>{
  const rect=node=>{const r=node.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(n=>Math.round(n*10)/10);};
  return {stage:rect(root.querySelector(".music-stage")),record:rect(root.querySelector(".mp-record")),lyric:rect(root.querySelector(".mp-lyric-panel")),bar:rect(root.querySelector(".mp-bar"))};
});
const assertBackground=async target=>{
  const info=await page.locator(`.custom-background-${target}`).evaluate(node=>{
    const s=getComputedStyle(node),media=node.firstElementChild,m=getComputedStyle(media),r=node.getBoundingClientRect();
    return {position:s.position,z:s.zIndex,filter:s.filter,opacity:s.opacity,backdrop:s.backdropFilter,children:node.children.length,mediaFilter:m.filter,mediaOpacity:m.opacity,fit:m.objectFit,rect:[r.x,r.y,r.width,r.height],size:[innerWidth,innerHeight],loaded:media.tagName==='IMG'?media.naturalWidth>0:true};
  });
  assert.equal(info.position,target==="app"?"fixed":"absolute");assert.equal(info.z,"-1");
  assert.equal(info.filter,"none");assert.equal(info.backdrop,"none");assert.equal(info.mediaFilter,"none");
  assert.equal(info.opacity,"1");assert.equal(info.mediaOpacity,"1");assert.equal(info.fit,"cover");assert.equal(info.children,1);
  assert.deepEqual(info.rect,[0,0,...info.size]);assert(info.loaded);return info;
};
const assertLyrics=async()=>{
  const panels=await page.locator('.mp-lyric-panel,.mp-full-copy,.mp-lyric').evaluateAll(nodes=>nodes.map(node=>{
    const s=getComputedStyle(node);return {background:s.backgroundColor,image:s.backgroundImage,filter:s.backdropFilter,shadow:s.boxShadow,border:s.borderTopWidth};
  }));
  for(const panel of panels){assert.equal(panel.background,'rgba(0, 0, 0, 0)');assert.equal(panel.image,'none');assert.equal(panel.filter,'none');assert.equal(panel.shadow,'none');assert.equal(panel.border,'0px');}
  if(await page.locator('.custom-background-player').count()){
    assert.notEqual(await page.locator('.mp-line.on').evaluate(node=>getComputedStyle(node).textShadow),'none');
    assert.equal(await page.locator('.mp-line.on').evaluate(node=>getComputedStyle(node).color),'rgb(255, 221, 168)');
    for(const node of await page.locator('.music-stage .mp-song-name,.music-stage .mp-song-artist').all()){
      assert.equal(await node.evaluate(n=>getComputedStyle(n).color),'rgb(245, 248, 252)');
      if(await node.evaluate(n=>n.classList.contains('mp-song-name'))){
        const style=await node.evaluate(n=>{const s=getComputedStyle(n);return {shadow:s.textShadow,filter:s.filter,overflow:s.overflow,textOverflow:s.textOverflow};});
        assert.equal(style.shadow,'none');assert(style.filter.includes('drop-shadow('));assert.equal(style.overflow,'hidden');assert.equal(style.textOverflow,'ellipsis');
      }else assert.notEqual(await node.evaluate(n=>getComputedStyle(n).textShadow),'none');
    }
    assert.equal(await page.locator('.mp-line:not(.on)').first().evaluate(node=>getComputedStyle(node).color),'rgb(245, 248, 252)');
  }
  assert.equal(await page.locator('.lg-dev-entry,.lg-preview').count(),0);
  const info=await page.locator('.mp-mask .music-stage').evaluate(stage=>{
    const copy=stage.querySelector('.mp-left,.mp-full-copy'),name=copy.querySelector('.mp-song-name'),artist=copy.querySelector('.mp-song-artist'),lyrics=stage.querySelector('.mp-lyric-panel');
    const n=name.getBoundingClientRect(),a=artist.getBoundingClientRect(),l=lyrics.getBoundingClientRect();
    return {name:name.textContent,artist:artist.textContent,ordered:n.bottom<=a.top+1,full:copy.classList.contains('mp-full-copy'),above:a.bottom<=l.top+1,nonempty:n.width>0&&n.height>0&&a.height>0,visible:n.top>=0&&a.bottom<=innerHeight,position:getComputedStyle(copy).position};
  });
  assert(info.name.includes('背景布局验收曲目')&&info.artist.includes('示例歌手')&&info.ordered&&(!info.full||info.above)&&info.nonempty&&info.visible,JSON.stringify(info));
};
// Sample final composite pixels, including the SVG filter, on extreme and busy
// wallpapers. Change only the isolated fixture's image, then restore its source.
const contrastMatrix=async(target,selectors,label)=>{
  const wallpaper=page.locator(`.custom-background-${target} img`),original=await wallpaper.getAttribute('src');
  for(const scene of ['white','black','pattern']){
    await wallpaper.evaluate((img,scene)=>{
      const c=document.createElement('canvas');c.width=1280;c.height=840;const ctx=c.getContext('2d');
      ctx.fillStyle=scene==='black'?'#000':'#fff';ctx.fillRect(0,0,c.width,c.height);
      if(scene==='pattern')for(let x=0;x<1280;x+=36)for(let y=0;y<840;y+=36){ctx.fillStyle=['#000','#fff','#00ffff','#ffdf00'][(x/36+y/36)%4];ctx.fillRect(x,y,36,36);}
      img.src=c.toDataURL();
    },scene);
    await wallpaper.evaluate(img=>img.decode());
    const surfaces=await page.locator('.sidebar-shell>.island-surface,.mp-mask>.mp-bar,.player-dock').evaluateAll(nodes=>nodes.filter(n=>n.offsetWidth&&n.offsetHeight).map(n=>{const s=getComputedStyle(n);return {background:s.backgroundColor,filter:s.backdropFilter,full:n.parentElement.classList.contains('mp-pure')};}));
    for(const surface of surfaces){assert(surface.filter.includes('blur(3px)')&&surface.filter.includes('url('),JSON.stringify(surface));assert.equal(Number(surface.background.match(/[\d.]+/g)[3]),surface.full?.18:.1,JSON.stringify(surface));}
    await page.mouse.move(0,0);await page.waitForTimeout(220);
    console.log(`${label}/${scene} foreground:`,await assertGlassForeground(page,selectors));
    if(output)await page.screenshot({path:path.join(output,`${label}-${scene}.png`)});
  }
  await wallpaper.evaluate((img,src)=>{img.src=src;},original);await wallpaper.evaluate(img=>img.decode());
};
const assertDrawers=async label=>{
  for(const kind of ['queue','playlists']){
    await (kind==='queue'?page.getByTitle('列表',{exact:true}):page.locator('.mp-bar-playlists')).click();
    const drawer=page.getByRole('dialog',{name:kind==='queue'?'播放队列':'我的歌单',exact:true});
    await drawer.waitFor();await page.waitForTimeout(260);
    if(kind==='queue'&&await page.evaluate(()=>document.documentElement.dataset.theme==='light')){
      const copy=await drawer.evaluate(node=>{const empty=node.querySelector('.mp-list-body>.mp-lyric-empty'),s=getComputedStyle(empty);return {color:s.color,heading:getComputedStyle(node.querySelector('h2')).color,shadow:s.textShadow};});
      assert.equal(copy.color,copy.heading);assert.equal(copy.shadow,'none');
    }
    const result=await drawer.evaluate(node=>{
      const s=getComputedStyle(node),parent=node.parentElement,p=getComputedStyle(parent),r=node.getBoundingClientRect();
      const bar=parent.querySelector('.mp-bar').getBoundingClientRect();
      const hit=document.elementFromPoint(r.left+r.width/2,r.top+24);
      return {position:s.position,z:s.zIndex,parent:parent.className,parentPosition:p.position,bodyPortal:parent.parentElement===document.body,
        right:innerWidth-r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height,barTop:bar.top,
        viewport:[innerWidth,innerHeight],onTop:node.contains(hit),count:document.querySelectorAll('.music-drawer').length,
        animation:s.animationName};
    });
    if(output&&result.position!=='absolute')await page.screenshot({path:path.join(output,'drawer-regression.png')});
    assert.equal(result.position,'absolute',`${label}/${kind}: ${JSON.stringify(result)}`);
    assert.equal(result.parentPosition,'fixed');assert(result.bodyPortal);assert(result.parent.includes('mp-mask'));
    assert.equal(result.count,1);assert.equal(result.animation,'music-drawer-in');assert(+result.z>=9);
    assert(Math.abs(result.right-(result.viewport[0]<=650?10:16))<1,`${label}/${kind}: right anchoring ${JSON.stringify(result)}`);
    assert(Math.abs(result.top-(result.viewport[0]<=650?70:88))<1);assert(result.height>100);
    assert(result.bottom<result.barTop&&result.bottom<result.viewport[1]);assert(result.onTop,`${label}/${kind}: drawer occluded`);
    if(output&&result.viewport[0]===1280)await page.screenshot({path:path.join(output,`drawer-${label}-${kind}.png`)});
    await drawer.getByRole('button',{name:'关闭抽屉',exact:true}).click();
    assert.equal(await page.locator('.music-drawer').count(),0);
    assert(await page.evaluate(()=>{const f=window.mediaFixture;return f.audio===f.player.audio&&f.audio.src===f.url&&f.audio.paused&&f.audio.currentTime===12&&f.player.queue===f.queue;}));
  }
};
try {
  await page.goto(process.env.WB_LAYOUT_URL||"http://localhost:1420");
  await rail().getByRole("button",{name:"应用",exact:true}).click();
  await page.waitForFunction(()=>[...document.querySelectorAll('.nav-third-level img.brand-icon')].length===11&&[...document.querySelectorAll('.nav-third-level img.brand-icon')].every(img=>img.complete&&img.naturalWidth>0));
  for(const theme of ["light","dark"]){
    await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
    if(output)await page.screenshot({path:path.join(output,`brands-${theme}.png`)});
  }
  await page.getByRole("button",{name:"管理应用",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"管理应用"}),first=dialog.locator('.item').first();
  await first.getByTitle("编辑",{exact:true}).click();
  const icon=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=c.height=64;const x=c.getContext('2d');x.fillStyle='#ff3333';x.fillRect(0,0,64,64);return c.toDataURL().split(',')[1];});
  await dialog.getByLabel("上传爱奇艺图标",{exact:true}).setInputFiles({name:"custom.png",mimeType:"image/png",buffer:Buffer.from(icon,"base64")});
  await dialog.locator('.brand-icon-custom').waitFor();
  await dialog.getByRole("button",{name:"保存",exact:true}).click();
  await dialog.getByRole("button",{name:"完成",exact:true}).click();
  await page.reload();await rail().getByRole("button",{name:"应用",exact:true}).click();
  assert((await page.getByRole("button",{name:"爱奇艺",exact:true}).locator('img').getAttribute('src')).startsWith('data:image/png;base64,'));
  await page.getByRole("button",{name:"管理应用",exact:true}).click();
  await dialog.locator('.item').first().getByTitle("编辑",{exact:true}).click();
  await dialog.getByRole("button",{name:"恢复默认图标",exact:true}).click();
  await dialog.getByRole("button",{name:"保存",exact:true}).click();await dialog.getByRole("button",{name:"完成",exact:true}).click();
  await page.evaluate(async()=>{
    const {player}=await import('/src/lib/player.ts');
    const buffer=new ArrayBuffer(44+8000*30*2),v=new DataView(buffer),text=(o,s)=>[...s].forEach((c,i)=>v.setUint8(o+i,c.charCodeAt(0)));
    text(0,'RIFF');v.setUint32(4,buffer.byteLength-8,true);text(8,'WAVE');text(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,8000,true);v.setUint32(28,16000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);text(36,'data');v.setUint32(40,buffer.byteLength-44,true);
    const url=URL.createObjectURL(new Blob([buffer],{type:'audio/wav'}));
    await player.setQueue([{id:'background-fixture',source:'local',localUrl:url,name:'背景布局验收曲目',artist:'示例歌手',album:'示例专辑',pic:'',durationMs:30000}],0);
    if(player.playing)player.toggle();player.lyrics='[00:00]保持背景原本色彩\n[00:06]歌词浮在背景之上\n[00:12]布局和进度不变\n[00:20]品牌清晰可辨';player.emit();
    window.mediaFixture={player,audio:player.audio,url,queue:player.queue};
  });
  await page.waitForFunction(()=>window.mediaFixture.audio.readyState===4);
  await page.evaluate(()=>window.mediaFixture.player.seek(12));
  const baseline={};
  await rail().getByRole("button",{name:"音乐播放器",exact:true}).click();
  for(const width of [640,1280,1920])for(const full of [false,true]){
    await page.setViewportSize({width,height:840});
    if((await page.locator('.mp-pure').count()>0)!==full)await page.locator('.mp-full-toggle').click();
    await page.waitForTimeout(180);await assertLyrics();baseline[`${width}-${full}`]=await geometry();
    for(const theme of ['light','dark']){
      await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
      await assertDrawers(`default-${theme}-${width}-${full?'full':'normal'}`);
    }
  }
  await page.getByRole('button',{name:'收起播放器',exact:true}).click();
  await page.setViewportSize({width:1280,height:840});await rail().getByRole('button',{name:'设置',exact:true}).click();
  await page.getByRole('button',{name:'选择主界面背景',exact:true}).click();await page.locator('.custom-background-app img').waitFor();
  await page.getByRole('button',{name:'选择播放器背景',exact:true}).click();await page.waitForFunction(()=>window.fixtureChoices.player!==null);
  await page.getByRole('button',{name:'选择全屏播放器背景',exact:true}).click();await page.waitForFunction(()=>window.fixtureChoices.player_fullscreen!==null);
  for(const theme of ['light','dark']){
    await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await assertBackground('app');
    if(theme==='light'){
      await rail().getByRole('button',{name:'工作台',exact:true}).click();await page.locator('.auxiliary-rail').waitFor();
      await contrastMatrix('app','.sidebar-shell .brand-name,.sidebar-shell .brand-sub,.sidebar-shell .nav-item,.sidebar-shell .rail-entry:not(:has(img)),.auxiliary-player,.player-dock-song strong,.player-dock-song span,.player-dock .mp-time,.player-dock .mp-ctrl button', 'light-sidebar-dock');
      await rail().getByRole('button',{name:'设置',exact:true}).click();
    }
    if(output)await page.screenshot({path:path.join(output,`app-background-${theme}.png`)});
    await rail().getByRole('button',{name:'音乐播放器',exact:true}).click();
    for(const width of [640,1280,1920])for(const full of [false,true]){
      await page.setViewportSize({width,height:840});
      if((await page.locator('.mp-pure').count()>0)!==full)await page.locator('.mp-full-toggle').click();
      await page.waitForTimeout(180);await assertBackground('player');await assertLyrics();
      assert.deepEqual(await geometry(),baseline[`${width}-${full}`],`${theme}/${width}/full=${full}: background changed layout`);
      await assertDrawers(`custom-${theme}-${width}-${full?'full':'normal'}`);
      assert(await page.evaluate(()=>{const f=window.mediaFixture;return f.audio===f.player.audio&&f.audio.src===f.url&&f.audio.paused&&f.audio.currentTime===12&&f.player.queue===f.queue;}),'audio/seek/queue changed');
      if(theme==='light'&&width===1280)await contrastMatrix('player','.mp-bar .mp-time,.mp-bar .mp-ctrl button,.mp-bar-playlists',`light-capsule-${full?'full':'normal'}`);
      if(output&&width===1280)await page.screenshot({path:path.join(output,`player-${theme}-${full?'full':'normal'}.png`)});
    }
    await page.getByRole('button',{name:'收起播放器',exact:true}).click();await page.setViewportSize({width:1280,height:840});
  }
  // Exercise a real muted video decoder; the temporary WebM tests the same video
  // element/layout lifecycle. MP4 acceptance remains with the native chooser.
  await page.evaluate(async()=>{
    const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;
    const ctx=canvas.getContext('2d'),stream=canvas.captureStream(10),chunks=[];
    const recorder=new MediaRecorder(stream,{mimeType:'video/webm'});
    recorder.ondataavailable=e=>chunks.push(e.data);
    const stopped=new Promise(resolve=>recorder.onstop=resolve);recorder.start();
    for(let i=0;i<5;i++){ctx.fillStyle=i%2?'#16b2b5':'#e8384f';ctx.fillRect(0,0,640,360);await new Promise(resolve=>setTimeout(resolve,100));}
    recorder.stop();await stopped;stream.getTracks().forEach(track=>track.stop());
    window.fixtureResource={...window.fixtureResource,entry:{...window.fixtureResource.entry,kind:'video',width:640,height:360},url:URL.createObjectURL(new Blob(chunks,{type:'video/webm'}))};
  });
  await page.getByRole('button',{name:'选择播放器背景',exact:true}).click();
  await page.waitForFunction(()=>window.fixtureChoices.player.entry.kind==='video');
  await rail().getByRole('button',{name:'音乐播放器',exact:true}).click();
  if(await page.locator('.mp-pure').count())await page.locator('.mp-full-toggle').click();
  await page.waitForFunction(()=>document.querySelector('.custom-background-player video')?.readyState>=2);
  await assertBackground('player');assert.deepEqual(await geometry(),baseline['1280-false']);
  assert(await page.locator('.custom-background-player video').evaluate(v=>v.muted&&v.loop));
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.waitForFunction(()=>document.querySelector('.custom-background-player video').paused);
  assert(await page.evaluate(()=>{const f=window.mediaFixture;return f.audio===f.player.audio&&f.audio.src===f.url&&f.audio.paused&&f.audio.currentTime===12&&f.player.queue===f.queue;}));
  if(process.env.WB_MOTION_PHOTO_SAMPLE){
    const file=await readFile(process.env.WB_MOTION_PHOTO_SAMPLE);
    const length=Number(file.subarray(0,65536).toString('utf8').match(/Item:Semantic="MotionPhoto"\s+Item:Length="(\d+)"/)?.[1]);
    assert(length>24&&length<file.length,'sample lacks expected MotionPhoto metadata');
    const offset=file.length-length;assert.equal(file.toString('ascii',offset+4,offset+8),'ftyp');
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.getByRole('button',{name:'收起播放器',exact:true}).click();await rail().getByRole('button',{name:'设置',exact:true}).click();
    await page.evaluate(({base64,offset,length})=>{
      const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(base64),x=>x.charCodeAt(0))],{type:'video/mp4'}));
      window.fixtureResource={entry:{path:'Videoshot_motion_photo.jpg',kind:'video',width:1280,height:720,bytes:offset+length,modified:1,motion_photo:{offset,length}},url,error:null};
    },{base64:file.subarray(offset).toString('base64'),offset,length});
    await page.getByRole('button',{name:'选择主界面背景',exact:true}).click();
    await page.waitForFunction(()=>{const v=document.querySelector('.custom-background-app video');return v?.currentTime>0.2&&!v.paused;});
    await page.evaluate(()=>{
      const video=document.querySelector('.custom-background-app video');window.motionFixture={video,src:video.src,loads:0};video.addEventListener('loadstart',()=>window.motionFixture.loads++);
      const c=document.createElement('canvas');c.width=128;c.height=72;c.getContext('2d').drawImage(video,0,0,128,72);window.motionFixture.pixels=c.toDataURL();
    });
    await page.getByRole('switch',{name:'主界面背景声音',exact:true}).click();
    await page.waitForFunction(()=>!document.querySelector('.custom-background-app video').muted);
    await page.getByRole('switch',{name:'主界面背景声音',exact:true}).click();
    await page.waitForTimeout(700);
    const motion=await page.evaluate(()=>{
      const f=window.motionFixture,v=document.querySelector('.custom-background-app video');
      const c=document.createElement('canvas');c.width=128;c.height=72;c.getContext('2d').drawImage(v,0,0,128,72);
      return {same:f.video===v,src:f.src===v.src,loads:f.loads,muted:v.muted,paused:v.paused,time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames,changed:f.pixels!==c.toDataURL()};
    });
    assert(motion.same&&motion.src&&motion.muted&&!motion.paused&&motion.changed&&motion.frames>5&&motion.loads===0,JSON.stringify(motion));
    assert(await page.evaluate(()=>{const f=window.mediaFixture;return f.audio===f.player.audio&&f.audio.paused&&f.audio.currentTime===12;}));
    if(output)await page.screenshot({path:path.join(output,'motion-photo-sound-off.png')});
    console.log('PASS: supplied HEVC Motion Photo changes pixels; sound on/off preserves the same source and video, no reload, music Audio/seek unchanged.',motion);
  }
  await page.emulateMedia({reducedMotion:'no-preference'});
  await rail().getByRole('button',{name:'应用',exact:true}).click();
  await page.getByRole('button',{name:'管理应用',exact:true}).click();
  await dialog.getByPlaceholder('应用名称',{exact:true}).fill('自动图标测试');
  await page.mouse.move(0,0);await page.mouse.click(0,0);
  const inputRect=await dialog.getByPlaceholder('应用名称',{exact:true}).boundingBox();
  await page.mouse.move(inputRect.x+20,inputRect.y+10);await page.mouse.down();await page.mouse.move(0,0);await page.mouse.up();
  assert(await dialog.isVisible());assert.equal(await dialog.getByPlaceholder('应用名称',{exact:true}).inputValue(),'自动图标测试');
  await dialog.getByPlaceholder('网址（https://…）或本地程序路径',{exact:true}).fill('https://www.workbuddy.cn/login/?platform=agents&state=0&redirect_uri=https%3A%2F%2Fwww.workbuddy.cn%2Fapp');
  await dialog.getByText('已识别应用图标',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'添加应用',exact:true}).click();
  assert(await page.evaluate(()=>JSON.parse(localStorage.getItem('wb_apps')).find(a=>a.name==='自动图标测试').autoIconData.startsWith('data:image/png;base64,')));
  await page.evaluate(()=>{window.fixtureIconFailure=true;});
  await dialog.getByPlaceholder('应用名称',{exact:true}).fill('WorkBuddy 本地测试');
  await dialog.getByPlaceholder('网址（https://…）或本地程序路径',{exact:true}).fill('"D:\\Workbuddy\\WorkBuddy.exe"');
  await dialog.getByText('暂时无法获取图标，使用默认图标或手动上传',{exact:true}).waitFor();
  await page.evaluate(()=>{window.fixtureIconFailure=false;});
  await dialog.getByRole('button',{name:'重新识别图标',exact:true}).click();
  await dialog.getByText('已识别应用图标',{exact:true}).waitFor();
  if(output)await page.screenshot({path:path.join(output,'apps-quoted-path-retry.png')});
  await dialog.getByRole('button',{name:'添加应用',exact:true}).click();
  assert(await page.evaluate(()=>{const a=JSON.parse(localStorage.getItem('wb_apps')).find(a=>a.name==='WorkBuddy 本地测试');return a.target==='D:\\Workbuddy\\WorkBuddy.exe'&&a.autoIconTarget===a.target&&a.autoIconData.startsWith('data:image/png;base64,');}));
  await dialog.getByRole('button',{name:'完成',exact:true}).click();await page.reload();
  await rail().getByRole('button',{name:'应用',exact:true}).click();
  assert((await page.getByRole('button',{name:'自动图标测试',exact:true}).locator('img').getAttribute('src')).startsWith('data:image/png;base64,'));
  assert((await page.getByRole('button',{name:'WorkBuddy 本地测试',exact:true}).locator('img').getAttribute('src')).startsWith('data:image/png;base64,'));
  console.log('PASS: app draft stays open after pointer exit/outside click/drag release; WorkBuddy URL and quoted EXE icon retry/save/reload (isolated IPC fixture).');
  await page.goto((process.env.WB_LAYOUT_URL||'http://localhost:1420')+'?preview=liquid-glass');
  await rail().waitFor();assert.equal(await page.locator('.lg-dev-entry,.lg-preview').count(),0);assert.equal(await page.getByRole('button',{name:/液态玻璃预览/}).count(),0);
  assert.deepEqual(errors,[]);console.log('PASS: transparent lyrics normal/full all themes; retired DEV/query entry; original transparent glass and outlined light foreground on white/black/patterned wallpapers; queue/playlist drawers right-anchored, above content, body-portal player, normal/full, light/dark, default/custom backgrounds, 640/1280/1920; 11 logos/upload; image/video backgrounds; same Audio/src/seek/queue.');
} finally {await browser.close();}
