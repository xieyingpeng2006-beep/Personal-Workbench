import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../../lib/icons";
import {
  MUSIC_SORT_OPTIONS,
  ONLINE_SORT_OPTIONS,
  sortOptionFor,
  type MusicSortMode,
} from "../../lib/music/sort";

/** 酷狗风格排序方式弹出菜单（对齐安卓 PlaylistSortBottomSheet，支持本地曲库、自建/综合歌单、综合收藏与在线歌单）。 */
export function MusicSortPopover({
  mode,
  readOnlyOnline = false,
  showEditManual = false,
  disabled = false,
  compact = false,
  ariaLabel = "选择排序方式",
  onSelect,
  onEditManual,
}: {
  mode: MusicSortMode;
  readOnlyOnline?: boolean;
  showEditManual?: boolean;
  disabled?: boolean;
  compact?: boolean;
  ariaLabel?: string;
  onSelect: (mode: MusicSortMode) => void;
  onEditManual?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const options = readOnlyOnline ? ONLINE_SORT_OPTIONS : MUSIC_SORT_OPTIONS;
  const active = sortOptionFor(mode, readOnlyOnline);
  const nonDefault = mode !== "default";

  useEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const menuW = 286;
      const menuH = options.length * 42 + 64;
      const left = Math.max(12, Math.min(rect.right - menuW, window.innerWidth - menuW - 12));
      const preferDown = rect.bottom + 8 + menuH <= window.innerHeight - 12;
      const top = preferDown ? rect.bottom + 8 : Math.max(12, rect.top - menuH - 8);
      setPos({ left, top });
    };
    place();
    const onOutside = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && !menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, options.length]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        className={
          "mp-sort-trigger" +
          (compact ? " is-compact" : "") +
          (nonDefault ? " is-active" : "")
        }
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        title={`排序方式：${active.label}`}
        onClick={() => setOpen(v => !v)}
      >
        <Icon name="arrow-up-down" size={14} />
        <span>{active.shortLabel}</span>
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            id={id}
            role="dialog"
            aria-label={ariaLabel}
            className="mp-sort-popover"
            style={{ left: pos.left, top: pos.top }}
            onPointerDown={e => e.stopPropagation()}
          >
            <div className="mp-sort-popover-head">
              <strong>排序方式</strong>
              <button type="button" className="mp-sort-close" aria-label="关闭排序菜单" onClick={() => setOpen(false)}>
                <Icon name="close" size={14} />
              </button>
            </div>
            <div className="mp-sort-popover-list" role="radiogroup" aria-label="排序选项">
              {options.map(opt => {
                const selected = opt.value === mode;
                return (
                  <div key={opt.value} className={"mp-sort-option" + (selected ? " is-selected" : "")}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className="mp-sort-option-main"
                      onClick={() => {
                        onSelect(opt.value);
                        setOpen(false);
                      }}
                    >
                      <Icon name={opt.icon} size={15} />
                      <span className="mp-sort-option-label">{opt.label}</span>
                      {opt.isDefault && <em className="mp-sort-default-badge">默认</em>}
                      {selected && <Icon name="check" size={15} />}
                    </button>
                    {opt.isDefault && showEditManual && onEditManual && (
                      <button
                        type="button"
                        className="mp-sort-edit-btn"
                        onClick={() => {
                          setOpen(false);
                          onEditManual();
                        }}
                      >
                        编辑
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
