type Controls = { toggle(): void; prev(): void; next(): void };
type Key = " " | "ArrowLeft" | "ArrowRight";

const ownerKey = Symbol.for("personal-workbench.player-keyboard");
const registry = globalThis as typeof globalThis & { [ownerKey]?: PlayerKeyboard };
const moduleOwners = new Set<PlayerKeyboard>();

function controlKey(event: KeyboardEvent): Key | null {
  if (event.key === " " || event.key === "Spacebar") return " ";
  return event.key === "ArrowLeft" || event.key === "ArrowRight" ? event.key : null;
}

function consume(event: KeyboardEvent) {
  // Synchronous capture, before React/button handlers or browser defaults.
  event.preventDefault();
  event.stopPropagation();
}

function editingTarget(event: KeyboardEvent): boolean {
  // composedPath also covers an input inside a shadow root; activeElement
  // covers window-dispatched events and the element that actually owns focus.
  return [event.target, document.activeElement, ...event.composedPath()].some(target => {
    if (!(target instanceof Element)) return false;
    if (target.closest('input, textarea, select, [role="textbox"], [role="searchbox"], [role="combobox"], [role="slider"], [role="spinbutton"], [role="dialog"], [aria-modal="true"]')) return true;
    if ((target as HTMLElement).isContentEditable) return true;
    const editable = target.closest("[contenteditable]");
    const value = editable?.getAttribute("contenteditable")?.toLowerCase();
    return value === "" || value === "true" || value === "plaintext-only";
  });
}

/** Foreground player shortcuts only. Native Media* keys remain owned by Rust. */
export class PlayerKeyboard {
  private disposed = false;
  private pressed = new Set<Key>();

  constructor(private controls: Controls, private active: () => boolean = () => true) {
    registry[ownerKey]?.dispose();
    registry[ownerKey] = this;
    moduleOwners.add(this);
    window.addEventListener("keydown", this.onKeyDown, { capture: true, passive: false });
    window.addEventListener("keyup", this.onKeyUp, { capture: true, passive: false });
    window.addEventListener("blur", this.onBlur);
  }

  private onKeyDown = (event: KeyboardEvent) => {
    if (this.disposed) return;
    const key = controlKey(event);
    if (!key) return;
    if (this.pressed.has(key)) { consume(event); return; }
    if (!this.active() || event.defaultPrevented || event.isComposing || event.keyCode === 229
      || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || editingTarget(event)
      || (key === " " && event.target instanceof Element && event.target.closest("[data-player-space-native]"))) return;
    consume(event);
    this.pressed.add(key);
    if (event.repeat) return;
    // Keep the existing focus: media actions must never click/focus UI controls.
    if (key === " ") this.controls.toggle();
    else if (key === "ArrowLeft") this.controls.prev();
    else this.controls.next();
  };

  private onKeyUp = (event: KeyboardEvent) => {
    if (this.disposed) return;
    const key = controlKey(event);
    // Only suppress the release of a key whose down event we consumed, even
    // if focus or modifiers changed in between. Never execute twice on keyup.
    if (key && this.pressed.delete(key)) consume(event);
  };

  private onBlur = () => { this.pressed.clear(); };

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener("keydown", this.onKeyDown, true);
    window.removeEventListener("keyup", this.onKeyUp, true);
    window.removeEventListener("blur", this.onBlur);
    this.pressed.clear();
    moduleOwners.delete(this);
    if (registry[ownerKey] === this) delete registry[ownerKey];
  }
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => { for (const owner of moduleOwners) owner.dispose(); });
}
