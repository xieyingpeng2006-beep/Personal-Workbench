import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useTranscriptScroll } from "../src/hooks/useTranscriptScroll";
let resize: () => void;
let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
const disconnect = vi.fn();
function Harness({id = "session"}: {id?:string}) {
  const scroll = useTranscriptScroll(id);
  return <><div data-testid="viewport" ref={scroll.viewport}><div ref={scroll.content}>content</div></div><button onClick={scroll.jumpToBottom}>bottom</button><span>{scroll.detached ? "detached" : "following"}</span></>;
}
function paint() { act(() => { const pending=[...frames.values()];frames.clear();pending.forEach(fn=>fn(0)); }); }
beforeEach(() => {
  frames=new Map();nextFrame=0;disconnect.mockClear();
  vi.stubGlobal("requestAnimationFrame",(fn:FrameRequestCallback)=>{const id=++nextFrame;frames.set(id,fn);return id;});
  vi.stubGlobal("cancelAnimationFrame",(id:number)=>frames.delete(id));
  vi.stubGlobal("ResizeObserver",class { constructor(fn:()=>void) { resize=fn; } observe() {} disconnect=disconnect; });
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it("coalesces response and artifact growth into one write per paint and follows newly rendered content",()=>{
  render(<Harness/>);const el=screen.getByTestId("viewport");
  Object.defineProperty(el,"scrollHeight",{value:1200,configurable:true});Object.defineProperty(el,"clientHeight",{value:400});
  const write=vi.spyOn(el,"scrollTop","set");
  act(()=>{resize();resize();resize();}); expect(frames.size).toBe(1); paint(); expect(write).toHaveBeenCalledTimes(1);expect(el.scrollTop).toBe(1200);
  Object.defineProperty(el,"scrollHeight",{value:1600}); act(()=>resize());paint();expect(el.scrollTop).toBe(1600);
});
it("does not pull the user down while reading, resumes on demand, and cleans up pending work",()=>{
  const view=render(<Harness/>);const el=screen.getByTestId("viewport");
  Object.defineProperty(el,"scrollHeight",{value:1800});Object.defineProperty(el,"clientHeight",{value:400});paint();
  fireEvent.wheel(el,{deltaY:-500});el.scrollTop=900;fireEvent.scroll(el);
  act(()=>{resize();resize();});paint();expect(el.scrollTop).toBe(900);expect(screen.getByText("detached")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"bottom"}));paint();expect(el.scrollTop).toBe(1800);expect(screen.getByText("following")).toBeTruthy();
  act(()=>resize());view.unmount();expect(frames.size).toBe(0);expect(disconnect).toHaveBeenCalled();
});
