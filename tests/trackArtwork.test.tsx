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
it("uses each row's own cover and resolves local artwork independently", async () => {
  vi.mocked(invoke).mockImplementation(async command => command === "library_resolve_cover" ? "http://asset.localhost/local.png" : null);
  const { container } = render(<>
    <TrackArtwork song={{ source: "netease", id: "same-id", pic: "//p1.music.126.net/netease.png" }} />
    <TrackArtwork song={{ source: "kugou", id: "same-id", pic: "https://c1.kgimg.com/kugou.png" }} />
    <TrackArtwork song={{ source: "qqmusic", id: "same-id", pic: "https://y.gtimg.cn/qq.png" }} />
    <TrackArtwork song={{ source: "local", id: "same-id", pic: "" }} />
  </>);
  await act(async () => {});
  expect(Array.from(container.querySelectorAll("img"), image => image.src)).toEqual([
    "https://p1.music.126.net/netease.png?param=500y500",
    "https://c1.kgimg.com/kugou.png",
    "https://y.gtimg.cn/qq.png",
    "http://asset.localhost/local.png",
  ]);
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
