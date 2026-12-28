import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../lib/icons";
import { useLocale } from "../lib/locale";
import { fmtCn, type ScheduleEvent, type TodoItem } from "../lib/types";
import { timingLabel, todoLocation } from "../lib/todoTiming";
import { prioTag, Tag } from "./ui";

export function DeleteConfirmDialog({
  title,
  description,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  confirmLabel?: string;
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
}) {
  const { t: ui } = useLocale();
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingId = useId();

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) { e.preventDefault(); e.stopPropagation(); onClose(); }
    };
    document.addEventListener("keydown", onKey, true);
    return () => { document.removeEventListener("keydown", onKey, true); prev?.focus(); };
  }, [busy, onClose]);

  const handleConfirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="modal-mask show centered-confirm-mask" onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div ref={dialogRef} className="modal centered-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby={headingId} tabIndex={-1}>
        <h3 id={headingId}>{title}</h3>
        <p className="centered-confirm-desc">{description}</p>
        <div className="centered-confirm-actions">
          <button type="button" className="btn btn-soft" disabled={busy} onClick={onClose}>{ui("取消", "Cancel")}</button>
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void handleConfirm()}>
            {busy ? ui("处理中…", "Working…") : (confirmLabel || ui("确认删除", "Delete"))}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function RecordDetailModal({
  kind,
  schedule,
  todo,
  subtasks = [],
  onEdit,
  onDelete,
  onToggleTodo,
  onOpenTimeline,
  onOpenCalendar,
  onConvert,
  onNotify,
  onClose,
}: {
  kind: "schedule" | "todo";
  schedule?: ScheduleEvent;
  todo?: TodoItem;
  subtasks?: TodoItem[];
  onEdit: () => void;
  onDelete: () => void | Promise<void>;
  onToggleTodo?: () => void;
  onOpenTimeline?: (date: string) => void;
  onOpenCalendar?: (date: string) => void;
  onConvert?: () => void;
  onNotify?: (msg: string) => void;
  onClose: () => void;
}) {
  const { t: ui } = useLocale();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingId = useId();

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !confirmingDelete) { e.preventDefault(); e.stopPropagation(); onClose(); }
    };
    document.addEventListener("keydown", onKey, true);
    return () => { document.removeEventListener("keydown", onKey, true); prev?.focus(); };
  }, [confirmingDelete, onClose]);

  const item = kind === "schedule" ? schedule : todo;
  if (!item) return null;

  const date = kind === "schedule" ? schedule!.日期 : todo!.截止日期;
  const location = kind === "schedule" ? schedule!.地点 : todoLocation(todo);
  const timeText = kind === "schedule"
    ? (schedule!.全天 ? ui("全天", "All day") : [schedule!.开始时间, schedule!.结束时间].filter(Boolean).join(" – ") || ui("未定时间", "Untimed"))
    : (timingLabel(todo!.timing) || (date ? ui("全天", "All day") : ui("未设定时间", "No schedule")));
  const note = item.备注;
  const attachments = item.attachments ?? [];

  const copySummary = async () => {
    const lines = [
      `${kind === "schedule" ? "日程" : "待办"}：${item.标题}`,
      date ? `日期：${date}（${fmtCn(date)}）` : "",
      timeText ? `时间：${timeText}` : "",
      location ? `地点：${location}` : "",
      kind === "todo" ? `状态：${todo!.状态} · 优先级：${todo!.优先级}` : "",
      note ? `备注：${note}` : "",
    ].filter(Boolean).join("\n");
    try {
      await navigator.clipboard.writeText(lines);
      onNotify?.(ui("已复制详情到剪贴板", "Copied details to clipboard"));
    } catch {
      onNotify?.(ui("复制失败", "Copy failed"));
    }
  };

  return createPortal(
    <>
      <div className="modal-mask show record-detail-mask" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div ref={dialogRef} className="modal record-detail-dialog" role="dialog" aria-modal="true" aria-labelledby={headingId} tabIndex={-1}>
          <header className="record-modal-header">
            <div className="record-detail-heading">
              <Tag cls={kind === "schedule" ? "tag-soft" : todo?.状态 === "已完成" ? "tag-income" : "tag-soft"}>
                {kind === "schedule" ? ui("日程", "Event") : todo?.状态 === "已完成" ? ui("已完成", "Completed") : ui("待办", "Task")}
              </Tag>
              {kind === "todo" && todo && prioTag(todo.优先级)}
              <h3 id={headingId}>{item.标题}</h3>
            </div>
            <button type="button" className="icon-btn" aria-label={ui("关闭详情", "Close details")} onClick={onClose}>
              <Icon name="close" size={18} />
            </button>
          </header>

          <div className="record-detail-body">
            {date && (
              <div className="record-detail-row">
                <Icon name="cal" size={16} />
                <div><strong>{ui("日期", "Date")}</strong><span>{date}（{fmtCn(date)}）</span></div>
              </div>
            )}
            <div className="record-detail-row">
              <Icon name="clock" size={16} />
              <div><strong>{ui("时间", "Time")}</strong><span>{timeText}</span></div>
            </div>
            {location && (
              <div className="record-detail-row">
                <Icon name="map-pin" size={16} />
                <div><strong>{ui("地点", "Location")}</strong><span>{location}</span></div>
              </div>
            )}
            {kind === "schedule" && schedule?.remind && (
              <div className="record-detail-row">
                <Icon name="alert" size={16} />
                <div><strong>{ui("提醒", "Reminder")}</strong><span>{ui("开始时提醒", "At start time")}</span></div>
              </div>
            )}
            {kind === "todo" && subtasks.length > 0 && (
              <div className="record-detail-row">
                <Icon name="check" size={16} />
                <div>
                  <strong>{ui("子任务", "Subtasks")}（{subtasks.filter(s => s.状态 === "已完成").length}/{subtasks.length}）</strong>
                  <ul className="record-detail-subtasks">
                    {subtasks.map(sub => (
                      <li key={sub.id} className={sub.状态 === "已完成" ? "done" : ""}>{sub.标题}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
            {note && (
              <div className="record-detail-row">
                <Icon name="review" size={16} />
                <div><strong>{ui("备注", "Notes")}</strong><p className="record-detail-note">{note}</p></div>
              </div>
            )}
            {attachments.length > 0 && (
              <div className="item-atts" style={{ marginTop: 4 }}>
                {attachments.map((a, i) => (
                  a.dataUrl.startsWith("data:image")
                    ? <img src={a.dataUrl} key={i} className="item-att-img" alt={a.name} title={a.name} />
                    : <span key={i} className="item-att-file" title={a.name}><Icon name="folder" size={12} />{a.name}</span>
                ))}
              </div>
            )}

            <div className="record-detail-links">
              {date && onOpenTimeline && (
                <button type="button" className="btn btn-soft btn-sm" onClick={() => { onClose(); onOpenTimeline(date); }}>
                  <Icon name="clock" size={14} />{ui("在 24h 表查看", "View in 24h")}
                </button>
              )}
              {date && onOpenCalendar && (
                <button type="button" className="btn btn-soft btn-sm" onClick={() => { onClose(); onOpenCalendar(date); }}>
                  <Icon name="cal" size={14} />{ui("在日历查看", "View in calendar")}
                </button>
              )}
              {onConvert && (
                <button type="button" className="btn btn-soft btn-sm" onClick={() => { onClose(); onConvert(); }}>
                  <Icon name="next" size={14} />{kind === "schedule" ? ui("转为待办", "Convert to task") : ui("转为日程", "Convert to event")}
                </button>
              )}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void copySummary()}>
                <Icon name="copy" size={14} />{ui("复制详情", "Copy")}
              </button>
            </div>
          </div>

          <footer className="record-detail-footer">
            <button type="button" className="btn btn-ghost btn-sm danger-text" onClick={() => setConfirmingDelete(true)}>
              <Icon name="trash" size={15} />{ui("删除", "Delete")}
            </button>
            <div style={{ display: "flex", gap: 8 }}>
              {kind === "todo" && onToggleTodo && (
                <button type="button" className="btn btn-soft btn-sm" onClick={() => { onToggleTodo(); onClose(); }}>
                  <Icon name="check" size={15} />{todo?.状态 === "已完成" ? ui("标为未完成", "Reopen") : ui("标为完成", "Complete")}
                </button>
              )}
              <button type="button" className="btn btn-primary btn-sm" onClick={() => { onClose(); onEdit(); }}>
                <Icon name="edit" size={15} />{ui("编辑", "Edit")}
              </button>
            </div>
          </footer>
        </div>
      </div>

      {confirmingDelete && (
        <DeleteConfirmDialog
          title={kind === "schedule" ? ui("删除该日程？", "Delete this event?") : ui("删除该待办？", "Delete this task?")}
          description={`「${item.标题}」将被移出列表（可在提示条中撤销）。`}
          confirmLabel={ui("确认删除", "Delete")}
          onConfirm={async () => {
            await onDelete();
            onClose();
          }}
          onClose={() => setConfirmingDelete(false)}
        />
      )}
    </>,
    document.body,
  );
}
