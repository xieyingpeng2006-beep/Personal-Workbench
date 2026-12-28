import { StrictMode, useRef } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { PlayerKeyboard } from "../src/lib/playerKeyboard";
import type { Song } from "../src/lib/player";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));
let keyboards: PlayerKeyboard[] = [];
const controls = () => ({ toggle: vi.fn(), prev: vi.fn(), next: vi.fn() });
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
function key(target: EventTarget, type: "keydown" | "keyup", value: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent(type, { key: value, bubbles: true, cancelable: true, composed: true, ...init });
  target.dispatchEvent(event);
  return event;
}
function press(target: EventTarget, value: string, init: KeyboardEventInit = {}) {
  return [key(target, "keydown", value, init), key(target, "keyup", value, init)];
}
async function attach(active = () => true) {
  const { PlayerKeyboard } = await import("../src/lib/playerKeyboard");
  const player = controls(); const keyboard = new PlayerKeyboard(player, active); keyboards.push(keyboard);
  return { player, keyboard };
}
function button() {
  const element = document.createElement("button"); element.textContent = "列表";
  document.body.append(element); element.focus(); return element;
}

class AudioStub extends EventTarget {
  static instances: AudioStub[] = [];
  src = ""; currentSrc = ""; currentTime = 0; duration = 100; volume = 1; paused = true; ended = false; error = null;
  constructor() { super(); AudioStub.instances.push(this); }
  play = vi.fn(async () => { this.paused = false; this.currentSrc = this.src; this.dispatchEvent(new Event("durationchange")); this.dispatchEvent(new Event("play")); });
  pause = vi.fn(() => { this.paused = true; this.dispatchEvent(new Event("pause")); });
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
  load() { this.currentTime = 0; this.currentSrc = ""; this.ended = false; }
}
const song = (id: string): Song => ({ id, source: "local", name: id, artist: "", album: "", pic: "", durationMs: 100000, localUrl: "blob:" + id });

beforeEach(() => {
  vi.resetModules(); vi.resetAllMocks(); localStorage.clear(); keyboards = [];
  AudioStub.instances = []; vi.stubGlobal("Audio", AudioStub);
  vi.mocked(invoke).mockImplementation(async name => name === "music_account_status" ? {status:"unconfigured"} : name === "library_list" ? { roots: [], tracks: [] } : "");
});
afterEach(async () => {
  cleanup(); keyboards.forEach(keyboard => keyboard.dispose());
  const owner = (globalThis as Record<symbol, { dispose(): void }>)[Symbol.for("personal-workbench.audio-owner")]; owner?.dispose();
  document.body.replaceChildren(); vi.unstubAllGlobals();
});

it("cancels the first keydown synchronously before target and React/bubble handlers", async () => {
  const { player } = await attach(); const target = button();
  const targetHandler = vi.fn(), bubbleHandler = vi.fn();
  target.addEventListener("keydown", targetHandler); window.addEventListener("keydown", bubbleHandler);
  const event = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
  player.toggle.mockImplementation(() => { expect(event.defaultPrevented).toBe(true); expect(document.activeElement).toBe(target); });
  try {
    target.dispatchEvent(event);
    expect(player.toggle).toHaveBeenCalledTimes(1); expect(targetHandler).not.toHaveBeenCalled(); expect(bubbleHandler).not.toHaveBeenCalled();
    expect(key(target, "keyup", " ").defaultPrevented).toBe(true);
  } finally { window.removeEventListener("keydown", bubbleHandler); }
});

it("space toggles on every first press while retaining a focused button without extra keyup actions", async () => {
  const { player } = await attach(); const target = button(); const focus = vi.fn(), click = vi.fn();
  document.addEventListener("focusin", focus); target.addEventListener("click", click);
  try {
    expect(press(target, " ").every(event => event.defaultPrevented)).toBe(true);
    expect(player.toggle).toHaveBeenCalledTimes(1); expect(document.activeElement).toBe(target);
    press(target, " "); expect(player.toggle).toHaveBeenCalledTimes(2);
    expect(focus).not.toHaveBeenCalled(); expect(click).not.toHaveBeenCalled();
  } finally { document.removeEventListener("focusin", focus); }
});

it.each(["ArrowLeft", "ArrowRight"])("%s switches once from a focused button without moving focus", async value => {
  const { player } = await attach(); const target = button();
  expect(press(target, value).every(event => event.defaultPrevented)).toBe(true);
  expect(value === "ArrowLeft" ? player.prev : player.next).toHaveBeenCalledTimes(1);
  expect(player.toggle).not.toHaveBeenCalled(); expect(document.activeElement).toBe(target);
});

it("works from blank body focus and leaves it there", async () => {
  const { player } = await attach();
  expect(document.activeElement).toBe(document.body); press(document.body, " ");
  expect(player.toggle).toHaveBeenCalledTimes(1); expect(document.activeElement).toBe(document.body);
});

it.each(["search", "password", "textarea", "select", "range"])("preserves native space/arrows in %s controls", async kind => {
  const { player } = await attach();
  const input = document.createElement(kind === "textarea" || kind === "select" ? kind : "input");
  if (input instanceof HTMLInputElement) input.type = kind;
  document.body.append(input); input.focus(); const handler = vi.fn(); input.addEventListener("keydown", handler);
  for (const value of [" ", "ArrowLeft", "ArrowRight"]) expect(press(input, value).some(event => event.defaultPrevented)).toBe(false);
  expect(handler).toHaveBeenCalledTimes(3);
  expect(player.toggle).not.toHaveBeenCalled(); expect(player.prev).not.toHaveBeenCalled(); expect(player.next).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(input);
});

it("preserves inherited and plaintext-only editable content", async () => {
  const { player } = await attach();
  for (const mode of ["", "true", "plaintext-only"]) {
    const editor = document.createElement("div"); editor.setAttribute("contenteditable", mode);
    const text = document.createElement("span"); text.textContent = "输入文字"; editor.append(text); document.body.append(editor);
    expect(press(text, " ").some(event => event.defaultPrevented)).toBe(false);
    expect(press(text, "ArrowLeft").some(event => event.defaultPrevented)).toBe(false);
    editor.remove();
  }
  expect(player.toggle).not.toHaveBeenCalled(); expect(player.prev).not.toHaveBeenCalled();
});

it("does not steal keys from ARIA editors, sliders or dialogs", async () => {
  const { player } = await attach();
  for (const role of ["textbox", "searchbox", "combobox", "slider", "spinbutton", "dialog"]) {
    const control = document.createElement("div"); control.setAttribute("role", role); const child = document.createElement("button");
    control.append(child); document.body.append(control); child.focus();
    expect(press(child, " ").some(event => event.defaultPrevented)).toBe(false); control.remove();
  }
  expect(player.toggle).not.toHaveBeenCalled();
});

it("recognizes editable targets inside shadow roots", async () => {
  const { player } = await attach(); const host = document.createElement("div"); document.body.append(host);
  const shadow = host.attachShadow({ mode: "open" }); const input = document.createElement("input"); shadow.append(input); input.focus();
  expect(document.activeElement).toBe(host);
  expect(press(input, " ").some(event => event.defaultPrevented)).toBe(false); expect(player.toggle).not.toHaveBeenCalled();
});

it("also respects the active editor when events are dispatched at window", async () => {
  const { player } = await attach(); const input = document.createElement("input"); document.body.append(input); input.focus();
  expect(press(window, " ").some(event => event.defaultPrevented)).toBe(false); expect(player.toggle).not.toHaveBeenCalled();
});

it("ignores modifiers, IME composition and pre-consumed keys", async () => {
  const { player } = await attach(); const target = button();
  for (const init of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { isComposing: true }, { keyCode: 229 }]) {
    expect(press(target, " ", init).some(event => event.defaultPrevented)).toBe(false);
  }
  const handled = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }); handled.preventDefault(); target.dispatchEvent(handled);
  expect(player.toggle).not.toHaveBeenCalled();
});

it("leaves native Media keys, Tab, Enter and other shortcuts to their existing owners", async () => {
  const { player } = await attach(); const target = button();
  for (const value of ["MediaPlayPause", "MediaTrackNext", "MediaTrackPrevious", "Tab", "Enter", "Escape", "k"]) {
    expect(press(target, value).some(event => event.defaultPrevented)).toBe(false);
  }
  expect(player.toggle).not.toHaveBeenCalled(); expect(player.prev).not.toHaveBeenCalled(); expect(player.next).not.toHaveBeenCalled();
});

it("blocks repeat defaults without repeatedly toggling or skipping tracks", async () => {
  const { player } = await attach(); const target = button();
  key(target, "keydown", " ");
  expect(key(target, "keydown", " ", { repeat: true }).defaultPrevented).toBe(true);
  expect(key(target, "keydown", " ").defaultPrevented).toBe(true);
  key(target, "keyup", " "); expect(player.toggle).toHaveBeenCalledTimes(1);
  key(target, "keydown", "ArrowRight", { repeat: true }); key(target, "keyup", "ArrowRight");
  expect(player.next).not.toHaveBeenCalled();
  press(target, "ArrowRight"); expect(player.next).toHaveBeenCalledTimes(1);
});

it("suppresses only captured key releases even if focus/modifiers change", async () => {
  const { player } = await attach(); const target = button(); key(target, "keydown", " ");
  const input = document.createElement("input"); document.body.append(input); input.focus();
  expect(key(input, "keyup", " ", { shiftKey: true }).defaultPrevented).toBe(true);
  expect(key(input, "keyup", "ArrowLeft").defaultPrevented).toBe(false);
  expect(player.toggle).toHaveBeenCalledTimes(1);
});

it("resets held keys on window blur so a lost keyup does not swallow the next press", async () => {
  const { player } = await attach(); const target = button();
  key(target, "keydown", " "); window.dispatchEvent(new Event("blur")); press(target, " ");
  expect(player.toggle).toHaveBeenCalledTimes(2);
});

it("does not handle a hidden/inactive player and removes all listeners idempotently", async () => {
  let active = false; const { player, keyboard } = await attach(() => active); const target = button();
  expect(press(target, " ").some(event => event.defaultPrevented)).toBe(false);
  active = true; press(target, " "); expect(player.toggle).toHaveBeenCalledTimes(1);
  keyboard.dispose(); keyboard.dispose();
  expect(press(target, " ").some(event => event.defaultPrevented)).toBe(false); expect(player.toggle).toHaveBeenCalledTimes(1);
});

it("module replacement and late old disposal leave exactly one effective owner", async () => {
  const old = await attach(); const target = button();
  vi.resetModules(); const next = await attach(); old.keyboard.dispose(); press(target, " ");
  expect(old.player.toggle).not.toHaveBeenCalled(); expect(next.player.toggle).toHaveBeenCalledTimes(1);
  expect((globalThis as Record<symbol, unknown>)[Symbol.for("personal-workbench.player-keyboard")]).toBe(next.keyboard);
  expect(AudioStub.instances).toHaveLength(0);
});

it("StrictMode and open/close cycles keep one listener without creating another Audio", async () => {
  const { usePlayerKeyboard } = await import("../src/hooks/usePlayerKeyboard"); const { player } = await import("../src/lib/player");
  const toggle = vi.spyOn(player, "toggle");
  function Harness({ open }: { open: boolean }) {
    const root = useRef<HTMLDivElement>(null); usePlayerKeyboard(open, root);
    return <div ref={root} className={open ? "" : "hidden"}><button>播放按钮</button></div>;
  }
  const { rerender, unmount } = render(<StrictMode><Harness open /></StrictMode>); const target = screen.getByText("播放按钮"); target.focus();
  press(target, " "); expect(toggle).toHaveBeenCalledTimes(1);
  rerender(<StrictMode><Harness open={false} /></StrictMode>); expect(press(target, " ").some(event => event.defaultPrevented)).toBe(false);
  rerender(<StrictMode><Harness open /></StrictMode>); press(target, " "); expect(toggle).toHaveBeenCalledTimes(2);
  unmount(); expect(press(window, " ").some(event => event.defaultPrevented)).toBe(false);
  expect(AudioStub.instances).toHaveLength(1);
});

it("real focused player buttons toggle/switch the singleton on the first press and keep seek on resume", async () => {
  const { player } = await import("../src/lib/player"); const { MusicPlayer } = await import("../src/components/MusicPlayer");
  await player.setQueue([song("a"), song("b")], 0); player.seek(42); const audio = player.audio;
  render(<MusicPlayer open onClose={vi.fn()} />); await act(flush);
  const target = screen.getByTitle("播放队列"); target.focus();
  await act(async () => { press(target, " "); });
  expect(player.playing).toBe(false); expect(audio.currentTime).toBe(42); expect(document.activeElement).toBe(target);
  expect(document.querySelector(".mp-list")).toBeNull();
  await act(async () => { press(target, " "); await flush(); });
  expect(player.playing).toBe(true); expect(audio.currentTime).toBe(42);
  await act(async () => { press(target, "ArrowRight"); await flush(); }); expect(player.song?.id).toBe("b");
  await act(async () => { press(target, "ArrowLeft"); await flush(); }); expect(player.song?.id).toBe("a");
  expect(document.activeElement).toBe(target); expect(player.audio).toBe(audio); expect(AudioStub.instances).toHaveLength(1);
});

it("real search/slider inputs retain text editing and seek without changing playback", async () => {
  const { player } = await import("../src/lib/player"); const { MusicPlayer } = await import("../src/components/MusicPlayer");
  await player.setQueue([song("a"), song("b")], 0);
  render(<MusicPlayer open onClose={vi.fn()} />); await act(flush);
  fireEvent.click(screen.getByRole("button", { name: "网易云", exact: true }));
  const input = screen.getByPlaceholderText("搜索网易云歌曲…") as HTMLInputElement; input.focus();
  expect(press(input, " ").some(event => event.defaultPrevented)).toBe(false);
  fireEvent.change(input, { target: { value: "Good Things" } });
  expect(input.value).toBe("Good Things"); expect(press(input, "ArrowLeft").some(event => event.defaultPrevented)).toBe(false);
  const range = document.querySelector(".mp-seek") as HTMLInputElement; range.focus();
  expect(press(range, "ArrowRight").some(event => event.defaultPrevented)).toBe(false);
  await act(async () => { fireEvent.change(range, { target: { value: "42" } }); });
  expect(player.audio.currentTime).toBe(42); expect(player.song?.id).toBe("a"); expect(player.playing).toBe(true);
});
