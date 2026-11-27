import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AppBrandIcon } from "../src/components/AppBrandIcon";
import { DEFAULT_APPS } from "../src/lib/apps";
import { applicationIcon } from "../src/lib/appIcons";
import { readAppIcon, validAppIcon } from "../src/lib/appIconUpload";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const data = "data:image/png;base64,aGVsbG8=";

it("uses the bundled official NetEase mark for the existing sidebar application", () => {
  const netease = DEFAULT_APPS.find(app => app.name === "网易云音乐")!;
  expect(netease.target).toBe("https://music.163.com");
  const view = render(<AppBrandIcon app={netease} />);
  expect(view.container.querySelector("img")?.getAttribute("src")).toBe("/brands/music.svg");
  expect(view.container.querySelector("img")?.getAttribute("data-icon")).toBe("netease");
});

it("prefers uploaded artwork, recovers to the brand after removal, and falls back on decode failure", () => {
  const view = render(<AppBrandIcon app={{ ...DEFAULT_APPS[0], iconData: data }} />);
  expect(view.container.querySelector("img")?.src).toBe(data);
  view.rerender(<AppBrandIcon app={DEFAULT_APPS[0]} />);
  expect(view.container.querySelector("img")?.getAttribute("src")).toBe("/brands/video.svg");
  fireEvent.error(view.container.querySelector("img")!);
  expect(view.container.querySelector("svg")?.getAttribute("data-icon")).toBe("film");
});
it("recognises added common apps and rejects remote or active custom icon sources", () => {
  expect(applicationIcon({ id:"custom", name:"ChatGPT", target:"https://chatgpt.com", category:"AI" })).toBe("chatgpt");
  expect(applicationIcon({ id:"custom", name:"ChatGPT", target:"https://different.example.com", category:"AI" })).toBe("ai");
  expect(applicationIcon({ id:"custom", name:"constructor", target:"x", category:"工具" })).toBe("gear");
  for (const value of ["https://example.com/icon.png", "data:image/svg+xml,<svg/>", data.repeat(10000)]) expect(validAppIcon(value)).toBe(false);
  expect(validAppIcon(data)).toBe(true);
});
it("uses cached official artwork only for its original target and preserves upload priority",()=>{
  const app={id:"new",name:"Other",category:"工具",target:"https://example.com",autoIconData:data,autoIconTarget:"https://example.com"};
  const view=render(<AppBrandIcon app={app}/>);expect(view.container.querySelector("img")?.src).toBe(data);
  view.rerender(<AppBrandIcon app={{...app,target:"https://different.example.com"}}/>);
  expect(view.container.querySelector("img")).toBeNull();
  const uploaded="data:image/png;base64,dXBsb2Fk";
  view.rerender(<AppBrandIcon app={{...app,iconData:uploaded}}/>);expect(view.container.querySelector("img")?.src).toBe(uploaded);
});

it("adds a contrasting backing to transparent monochrome icons without recoloring the source", () => {
  const pixels = new Uint8ClampedArray(16 * 16 * 4);
  for (let offset = 0; offset < pixels.length / 2; offset += 4) pixels[offset + 3] = 255;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(), getImageData: () => ({ data: pixels }),
  } as unknown as CanvasRenderingContext2D);
  const entry = { ...DEFAULT_APPS[0], autoIconData: data, autoIconTarget: DEFAULT_APPS[0].target };
  const view = render(<AppBrandIcon app={entry} />);
  const icon = view.container.querySelector("img")!;
  fireEvent.load(icon);
  expect(icon.style.backgroundColor).toBe("rgb(246, 248, 250)");
  expect(icon.src).toBe(data);
});
function decoder() {
  const img = document.createElement("img");
  vi.stubGlobal("Image", function() { return img; });
  const revoke = vi.fn();
  vi.stubGlobal("URL", { createObjectURL: () => "blob:icon-test", revokeObjectURL: revoke });
  return { img, revoke };
}
it("normalises uploaded icons to a bounded square PNG and releases the decoder", async () => {
  const { img, revoke } = decoder(), drawImage = vi.fn();
  Object.defineProperties(img, { naturalWidth: { value:200 }, naturalHeight: { value:100 } });
  vi.spyOn(HTMLCanvasElement.prototype,"getContext").mockReturnValue({drawImage} as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype,"toDataURL").mockReturnValue(data);
  const result = readAppIcon(new File(["bytes"], "icon.png", { type:"image/png" }), new AbortController().signal);
  img.onload?.(new Event("load"));
  expect(await result).toBe(data); expect(drawImage).toHaveBeenCalledWith(img,0,24,96,48);
  expect(revoke).toHaveBeenCalledWith("blob:icon-test"); expect(img.hasAttribute("src")).toBe(false);
});
it("aborts a pending upload and ignores late decode completion", async () => {
  const { img, revoke } = decoder(), controller = new AbortController();
  const result = readAppIcon(new File(["bytes"], "icon.png", {type:"image/png"}),controller.signal);
  const late = img.onload;
  controller.abort(); await expect(result).rejects.toThrow("已取消");
  expect(img.onload).toBeNull(); expect(revoke).toHaveBeenCalledTimes(1);
  expect(late).toBeTruthy(); expect(img.hasAttribute("src")).toBe(false);
});
it("rejects oversized and unsupported files before allocating a decoder", async () => {
  const image = vi.fn(); vi.stubGlobal("Image",image);
  await expect(readAppIcon(new File(["<svg/>"], "icon.svg", {type:"image/svg+xml"}),new AbortController().signal)).rejects.toThrow("PNG");
  await expect(readAppIcon(new File([new Uint8Array(2*1024*1024+1)], "big.png", {type:"image/png"}),new AbortController().signal)).rejects.toThrow("2 MiB");
  expect(image).not.toHaveBeenCalled();
});
