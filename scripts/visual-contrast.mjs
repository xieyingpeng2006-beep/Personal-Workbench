// Sample the composited glass background in the isolated browser, with only
// text hidden. This includes backdrop blur, gradients, highlights and opacity.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import path from "node:path";
const require=createRequire(import.meta.url);
const {PNG}=require(process.env.WB_PNGJS_PATH || (process.env.WB_PLAYWRIGHT_PATH
  ? path.join(path.dirname(process.env.WB_PLAYWRIGHT_PATH),"pngjs") : "pngjs"));
const luminance=rgb=>rgb.map(value=>value/255).map(value=>value<=.04045?value/12.92:((value+.055)/1.055)**2.4)
  .reduce((sum,value,index)=>sum+value*[.2126,.7152,.0722][index],0);
export async function assertReadableGlass(page,selectors) {
  const samples=await page.locator(selectors).evaluateAll(nodes=>nodes.flatMap(node=>{
    const rect=node.getBoundingClientRect(),style=getComputedStyle(node);
    if(rect.width<1||rect.height<1||rect.bottom<=0||rect.top>=innerHeight)return [];
    let opacity=1;for(let parent=node;parent;parent=parent.parentElement)opacity*=Number(getComputedStyle(parent).opacity);
    const color=style.color.match(/[\d.]+/g).map(Number);opacity*=color[3]??1;
    node.setAttribute("data-contrast-sample","");
    const left=Math.max(0,rect.left),top=Math.max(0,rect.top),right=Math.min(innerWidth,rect.right),bottom=Math.min(innerHeight,rect.bottom);
    const points=[];
    for(const across of [.2,.5,.8])for(const down of [.3,.5,.7]){
      const x=Math.floor(left+(right-left)*across),y=Math.floor(top+(bottom-top)*down);
      if(node.contains(document.elementFromPoint(x,y)))points.push([x,y]);
    }
    return points.length ? [{label:node.getAttribute("aria-label")||node.textContent.trim().slice(0,30),color,opacity,points}] : [];
  }));
  assert(samples.length>0,`No contrast samples: ${selectors}`);
  const hidden=await page.addStyleTag({content:"[data-contrast-sample],[data-contrast-sample] * {color:transparent!important;text-shadow:none!important;}"});
  let png;
  try{png=PNG.sync.read(await page.screenshot({scale:"css"}));}
  finally{await hidden.evaluate(node=>node.remove());await page.locator("[data-contrast-sample]").evaluateAll(nodes=>nodes.forEach(node=>node.removeAttribute("data-contrast-sample")));}
  let minimum=Infinity;
  for(const sample of samples){
    for(const [x,y] of sample.points){
      const background=[...png.data.subarray((y*png.width+x)*4,(y*png.width+x)*4+3)];
      const foreground=sample.color.slice(0,3).map((value,index)=>value*sample.opacity+background[index]*(1-sample.opacity));
      const a=luminance(background),b=luminance(foreground),ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
      assert(ratio>=4.5,`${sample.label}: contrast ${ratio.toFixed(2)} on ${background}, foreground ${sample.color}, opacity ${sample.opacity}`);
      minimum=Math.min(minimum,ratio);
    }
  }
  return Number(minimum.toFixed(2));
}

// Transparent glass cannot guarantee flat text/background contrast on every
// wallpaper. Verify the foreground edge separately without whitening the glass;
// use pixel-based flat contrast for opaque accessibility fallbacks.
export async function assertGlassForeground(page,selectors) {
  if(await page.evaluate(()=>document.body.classList.contains('reduce-transparency')))return assertReadableGlass(page,selectors);
  const samples=await page.locator(selectors).evaluateAll(nodes=>nodes.flatMap(node=>{
    const r=node.getBoundingClientRect(),s=getComputedStyle(node);
    if(r.width<1||r.height<1||r.bottom<=0||r.top>=innerHeight)return [];
    const icon=node.querySelector('.icon');
    return [{label:node.textContent.trim().slice(0,30),color:s.color,shadow:s.textShadow,stroke:s.webkitTextStrokeWidth,edge:s.webkitTextStrokeColor,
      play:node.classList.contains('mp-play'),icon:icon?getComputedStyle(icon).filter:null}];
  }));
  assert(samples.length>0);
  for(const sample of samples){
    if(sample.play){await assertReadableGlass(page,`${selectors.split(',').find(selector=>selector.includes('mp-ctrl button'))}.mp-play`);continue;}
    const ink=sample.color.match(/[\d.]+/g).map(Number),edge=sample.edge.match(/[\d.]+/g).map(Number);
    assert(ink.slice(0,3).every(c=>c>=224),JSON.stringify(sample));
    assert(sample.shadow.includes('rgb(7, 17, 28)')&&parseFloat(sample.stroke)>=.3,JSON.stringify(sample));
    const outline=edge.slice(0,3).map(c=>c*(edge[3]??1)+255*(1-(edge[3]??1)));
    assert((luminance(ink.slice(0,3))+.05)/(luminance(outline)+.05)>=4.5,JSON.stringify(sample));
    if(sample.icon)assert(sample.icon.includes('drop-shadow'),JSON.stringify(sample));
  }
  return `outlined foreground verified (${samples.length} labels)`;
}
