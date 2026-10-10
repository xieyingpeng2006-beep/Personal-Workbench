import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { TrackArtwork } from "../src/components/music/TrackArtwork";
vi.mock("@tauri-apps/api/core",()=>({invoke:vi.fn()}));
afterEach(()=>{cleanup();vi.resetAllMocks();});
it("renders a quiet placeholder for missing/broken covers and retries a changed identity",()=>{
  const el=render(<TrackArtwork song={{source:"netease",id:"1",pic:"https://cover.test/one.jpg"}}/>);
  fireEvent.error(document.querySelector("img")!);expect(document.querySelector("img")).toBeNull();expect(screen.getByText("♫")).toBeTruthy();
  el.rerender(<TrackArtwork song={{source:"netease",id:"2",pic:"https://cover.test/two.jpg"}}/>);expect(document.querySelector("img")?.src).toBe("https://cover.test/two.jpg");
});
it("cancels local resolution and ignores stale artwork after a row is reused",async()=>{
  let complete!:(value:string)=>void;
  vi.mocked(invoke).mockImplementation(command=>command==="library_resolve_cover"?new Promise<string>(resolve=>{complete=resolve;}):Promise.resolve());
  const el=render(<TrackArtwork song={{source:"local",id:"first",pic:""}}/>);
  expect(invoke).toHaveBeenCalledWith("library_resolve_cover",expect.objectContaining({trackId:"first",requestId:expect.any(String)}));
  el.rerender(<TrackArtwork song={{source:"netease",id:"second",pic:"https://cover.test/current.jpg"}}/>);
  await act(async()=>complete("http://asset.localhost/old.png"));
  expect(document.querySelector("img")?.src).toBe("https://cover.test/current.jpg");expect(invoke).toHaveBeenCalledWith("cancel_request",expect.any(Object));
});
