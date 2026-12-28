import {
  ALL_DAY_REMINDER_ADVANCES,
  cleanTodoLocation,
  formatTodoDuration,
  isAllDayReminderAdvance,
  repeats,
  TODO_DURATION_PRESETS,
  TODO_LOCATION_LIMIT,
  todoDurationMinutes,
  todoEndTimeForDuration,
  todoLocation,
  type Timing,
  type TodoTimeMode,
} from "../lib/todoTiming";
import { useLocale } from "../lib/locale";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppState, ScheduleEvent, TodoItem, Txn, Priority, TodoStatus, TxnKind, todayStr, RecordInput, AttachmentMeta, EXP_CATS, INC_CATS, type ScheduleDraft, type TodoDraft } from "../lib/types";
import { transactionAccounts } from "../lib/finance";
import { Icon } from "../lib/icons";

export function Modal(props: {
  type: "schedule" | "todo" | "txn"; id?: string; parentId?: string; scheduleDraft?: ScheduleDraft; todoDraft?: TodoDraft; state: AppState;
  onSave: (type: "schedule" | "todo" | "txn", id: string | undefined, obj: RecordInput) => Promise<void>;
  onClose: () => void;
}) {
  const { t: ui } = useLocale();
  const { type, id, parentId, scheduleDraft, todoDraft, state, onSave, onClose } = props;
  const existing = id ? (state[type] as { id: string }[]).find((x) => x.id === id) : undefined;

  const [title, setTitle] = useState(
    (existing as ScheduleEvent | TodoItem | undefined)?.标题
    || (type === "schedule" ? scheduleDraft?.title : type === "todo" ? todoDraft?.title : "")
    || "",
  );
  const [date, setDate] = useState(() =>
    type === "todo"
      ? (existing ? (existing as TodoItem).截止日期 : todoDraft?.date ?? todayStr())
      : (existing as ScheduleEvent | Txn | undefined)?.日期 ?? scheduleDraft?.date ?? todayStr(),
  );
  const [start, setStart] = useState((existing as ScheduleEvent | undefined)?.开始时间 || scheduleDraft?.start || "");
  const [end, setEnd] = useState((existing as ScheduleEvent | undefined)?.结束时间 || scheduleDraft?.end || "");
  const [allDay, setAllDay] = useState((existing as ScheduleEvent | undefined)?.全天 ?? scheduleDraft?.allDay ?? false);
  const prior = (existing as TodoItem | undefined)?.timing;
  const [dueTime, setDueTime] = useState(() => {
    const s = prior?.start ?? todoDraft?.start ?? "";
    const d = prior?.time ?? todoDraft?.dueTime ?? "";
    return (!d && s) ? s : d;
  });
  const [todoStart, setTodoStart] = useState(() => {
    const s = prior?.start ?? todoDraft?.start ?? "";
    const d = prior?.time ?? todoDraft?.dueTime ?? "";
    return (s && d) ? s : "";
  });
  const [todoTimeMode, setTodoTimeMode] = useState<TodoTimeMode>(() => {
    const s = prior?.start ?? todoDraft?.start ?? "";
    const d = prior?.time ?? todoDraft?.dueTime ?? "";
    if (!s && !d) return "all_day";
    if (s && d) return "range";
    return "point";
  });
  const [byStart, setByStart] = useState(prior?.remindAtStart ?? false);
  const hasClock = !!(todoStart || dueTime);
  const useStartTime = !!todoStart && (byStart || !dueTime);
  const [lead, setLead] = useState(prior?.advance ?? -1);
  const reminderLeads = hasClock ? [0, 5, 10, 15, 30, 60, 120, 1440, 10080] : [...ALL_DAY_REMINDER_ADVANCES];
  const allDayReminder = todoTimeMode === "all_day" && date && lead >= 0 && isAllDayReminderAdvance(lead);
  const [cycle, setCycle] = useState<Timing["repeat"]>(prior?.repeat ?? "不重复");
  const [remind, setRemind] = useState((existing as ScheduleEvent | undefined)?.remind || false);
  const [loc, setLoc] = useState(
    type === "todo"
      ? (todoLocation(existing as TodoItem | undefined) || todoDraft?.location || "")
      : ((existing as ScheduleEvent | undefined)?.地点 || scheduleDraft?.location || ""),
  );
  const [note, setNote] = useState(
    (existing as ScheduleEvent | TodoItem | Txn | undefined)?.备注
    || (type === "schedule" ? scheduleDraft?.note : type === "todo" ? todoDraft?.note : "")
    || "",
  );
  const [prio, setPrio] = useState<Priority>((existing as TodoItem | undefined)?.优先级 || todoDraft?.priority || "P2");
  const [status, setStatus] = useState<TodoStatus>((existing as TodoItem | undefined)?.状态 || "待办");
  const [kind, setKind] = useState<TxnKind>((existing as Txn | undefined)?.类型 || "支出");
  const [amount, setAmount] = useState((existing as Txn | undefined)?.金额?.toString() || "");
  const [cat, setCat] = useState((existing as Txn | undefined)?.分类 || "吃饭");
  const originalTxn = type === "txn" ? existing as Txn | undefined : undefined;
  const accounts = transactionAccounts(state.accounts, originalTxn?.账户);
  const [chosenAccount, setAcct] = useState(originalTxn?.账户 ?? "");
  const acct = accounts.includes(chosenAccount) ? chosenAccount : accounts[0] ?? "";
  const categories = kind === "收入" ? INC_CATS : EXP_CATS;
  const categoryOptions = originalTxn?.类型 === kind && originalTxn.分类 && !categories.includes(originalTxn.分类) ? [...categories, originalTxn.分类] : categories;
  const [atts, setAtts] = useState<AttachmentMeta[]>(
    (existing as ScheduleEvent | TodoItem | undefined)?.attachments
    || (type === "schedule" ? scheduleDraft?.attachments : type === "todo" ? todoDraft?.attachments : undefined)
    || [],
  );
  const attInputRef = useRef<HTMLInputElement | null>(null);
  const currentDurationMin = todoDurationMinutes({
    time: dueTime,
    start: todoStart || undefined,
    advance: null,
    repeat: "不重复",
  });

  /* 备注附件：照片/小文件以 data URL 存储（≤2MB/个，最多 4 个） */
  const addAttachments = (files: FileList | null) => {
    if (!files || !files.length) return;
    const room = 4 - atts.length;
    if (room <= 0) { alert("最多 4 个附件"); return; }
    Array.from(files).slice(0, room).forEach((f) => {
      if (f.size > 2 * 1024 * 1024) { alert(`「${f.name}」超过 2MB，已跳过`); return; }
      const reader = new FileReader();
      reader.onload = () => setAtts((a) => [...a, { name: f.name, dataUrl: String(reader.result) }].slice(0, 4));
      reader.readAsDataURL(f);
    });
  };

  const titleMap = { schedule: "日程", todo: "待办", txn: "记账" } as const;

  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState("");
  const dialog = useRef<HTMLDivElement>(null);
  const headingId = useId();
  const close = () => { if (!savingRef.current) onClose(); };
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll:true });
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
      if (event.key !== "Tab") return;
      const nodes = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled):not([type="file"]),select:not(:disabled),textarea:not(:disabled)') ?? []);
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("keydown", key, true); previous?.focus({ preventScroll:true }); };
  }, []);
  const save = async () => {
    if (savingRef.current) return;
    savingRef.current = true; setSaving(true); setSaveError("");
    try {
      if (type === "schedule") {
        if (!title.trim()) { alert("请填写标题"); return; }
        if (!date) { setSaveError("请选择日程日期"); return; }
        await onSave("schedule", id, { 标题: title.trim(), 日期: date, 开始时间: allDay ? "" : start, 结束时间: allDay ? "" : end, 全天: allDay, 地点: loc.trim(), 备注: note.trim(), remind: !allDay && !!start && remind, attachments: atts.length ? atts : undefined });
      } else if (type === "todo") {
        if (!title.trim()) { alert("请填写标题"); return; }
        const parentTodo = id ? (state.todo.find((x) => x.id === id) as TodoItem | undefined) : undefined;
        const cleanLoc = cleanTodoLocation(loc);
        const effStart = date && todoTimeMode === "range" ? todoStart : date && todoTimeMode === "point" && !dueTime ? todoStart : "";
        const effDue = date && todoTimeMode !== "all_day" ? dueTime : "";
        const effHasClock = !!(effStart || effDue);
        const effUseStart = !!effStart && (byStart || !effDue);
        const hasTimingSchedule = !!(date && (effDue || effStart || cycle !== "不重复" || prior?.previous || allDayReminder));
        const keepEndAnchor = prior?.overnightAnchor === "end" && !!effStart && !!effDue && effStart >= effDue;
        await onSave("todo", id, {
          timing: hasTimingSchedule
            ? {
                time: effDue,
                start: effStart || undefined,
                remindAtStart: effUseStart || undefined,
                ...(keepEndAnchor ? { overnightAnchor: "end" as const } : {}),
                advance: effHasClock ? (lead >= 0 ? lead : null) : allDayReminder ? lead : null,
                repeat: cycle,
                previous: prior?.previous,
                anchor: parentTodo?.截止日期 === date && cycle === prior?.repeat ? prior.anchor : undefined,
                ...(cleanLoc ? { location: cleanLoc } : {}),
              }
            : cleanLoc
              ? { time: "", advance: null, repeat: "不重复", location: cleanLoc }
              : undefined,
          标题: title.trim(), 优先级: prio, 截止日期: date, 状态: status, 备注: note.trim(),
          parent_id: parentId || parentTodo?.parent_id || "",
          focus: parentTodo?.focus || false,
          attachments: atts.length ? atts : undefined,
        });
      } else {
        const v = parseFloat(amount);
        if (!Number.isFinite(v) || v <= 0) { alert("请填写金额"); return; }
        if (!acct || !date) { setSaveError("请选择账户和日期"); return; }
        await onSave("txn", id, { 类型: kind, 金额: v, 分类: cat, 账户: acct, 日期: date, 备注: note.trim() });
      }
      onClose();
    } catch (error) { setSaveError("保存失败：" + String(error)); }
    finally { savingRef.current = false; setSaving(false); }
  };

  return createPortal(
    <div className="modal-mask show record-modal-mask" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="modal record-modal" ref={dialog} role="dialog" aria-modal="true" aria-labelledby={headingId}>
        <header className="record-modal-header"><h3 id={headingId}>{id ? ui("编辑", "Edit") : ui("新建", "New")}{titleMap[type]}</h3><button className="icon-btn" aria-label={ui("关闭编辑窗口", "Close editor")} disabled={saving} onClick={close}><Icon name="close" size={18}/></button></header>
        <div className="record-modal-body">
        {type === "schedule" && (
          <>
            <div className="field"><label>{ui("标题", "Title")}</label><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={ui("例如：项目评审会", "Example: Project review")} /></div>
            <div className="field-row">
              <div className="field"><label>{ui("日期", "Date")}</label><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
              <div className="field"><label>{ui("全天", "All day")}</label><label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44 }}><input type="checkbox" checked={allDay} onChange={(e) => { setAllDay(e.target.checked); if (e.target.checked) setRemind(false); }} style={{ width: 18, height: 18 }} /> {ui("全天事件", "All-day event")}</label></div>
              <div className="field"><label>{ui("提醒", "Reminder")}</label><label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44 }}><input type="checkbox" checked={!allDay && !!start && remind} disabled={allDay || !start} onChange={(e) => setRemind(e.target.checked)} style={{ width: 18, height: 18 }} /> {ui("开始时提醒我", "Remind me at the start")}</label></div>
            </div>
            <div className="field-row">
              <div className="field"><label>{ui("开始时间", "Start time")}</label><input className="input" type="time" value={start} disabled={allDay} onChange={(e) => setStart(e.target.value)} /></div>
              <div className="field"><label>{ui("结束时间", "End time")}</label><input className="input" type="time" value={end} disabled={allDay} onChange={(e) => setEnd(e.target.value)} /></div>
            </div>
            <div className="field"><label>{ui("地点", "Location")}</label><input className="input" value={loc} onChange={(e) => setLoc(e.target.value)} placeholder={ui("可选", "Optional")} /></div>
            <div className="field"><label>{ui("备注", "Notes")}</label><textarea className="textarea" value={note} onChange={(e) => setNote(e.target.value)} placeholder={ui("可选", "Optional")} /></div>
            <div className="field">
              <label>{ui("附件（照片/文件，最多 4 个，单个 ≤2MB）", "Attachments (up to 4 photos or files, 2 MB each)")}</label>
              <div className="att-strip">
                {atts.map((a, i) => (
                  <div className="att-thumb" key={i} title={a.name}>
                    {a.dataUrl.startsWith("data:image") ? <img src={a.dataUrl} alt={a.name} /> : <Icon name="folder" size={22} />}
                    <button className="att-del" onClick={() => setAtts((x) => x.filter((_, j) => j !== i))}><Icon name="close" size={11} /></button>
                  </div>
                ))}
                {atts.length < 4 && <button className="att-add" onClick={() => attInputRef.current?.click()}><Icon name="plus" size={15} />{ui("添加", "Add")}</button>}
              </div>
              <input ref={attInputRef} type="file" multiple accept="image/*,.pdf,.doc,.docx,.txt,.md,.csv,.xlsx" style={{ display: "none" }} onChange={(e) => { addAttachments(e.target.files); e.target.value = ""; }} />
            </div>
          </>
        )}
        {type === "todo" && (
          <>
            <div className="field"><label>{ui("标题", "Title")}</label><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={ui("例如：写本周周报", "Example: Write the weekly report")} /></div>
            <div className="field-row">
              <div className="field"><label>{ui("优先级", "Priority")}</label><select className="select" value={prio} onChange={(e) => setPrio(e.target.value as Priority)}>
                <option value="P0">{ui("P0 · 高优先", "P0 · High")}</option>
                <option value="P1">{ui("P1 · 中优先", "P1 · Medium")}</option>
                <option value="P2">{ui("P2 · 低优先", "P2 · Low")}</option>
                <option value="P3">{ui("P3 · 普通", "P3 · Normal")}</option>
              </select></div>
              <div className="field"><label>{ui("截止日期", "Due date")}</label><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
            </div>
            {date && (
              <div className="field">
                <label>{ui("时间模式", "Time mode")}</label>
                <div className="seg" role="group" aria-label={ui("待办时间模式", "Task time mode")}>
                  <button type="button" className={todoTimeMode === "all_day" ? "on" : ""} onClick={() => {
                    setTodoTimeMode("all_day"); setTodoStart(""); setDueTime("");
                    if (lead >= 0 && !isAllDayReminderAdvance(lead)) setLead(0);
                  }}>{ui("全天", "All day")}</button>
                  <button type="button" className={todoTimeMode === "point" ? "on" : ""} onClick={() => {
                    setTodoTimeMode("point");
                    if (!dueTime && todoStart) setDueTime(todoStart);
                    setTodoStart("");
                  }}>{ui("时间点", "Point")}</button>
                  <button type="button" className={todoTimeMode === "range" ? "on" : ""} onClick={() => {
                    setTodoTimeMode("range");
                    const s = todoStart || dueTime || "09:00";
                    setTodoStart(s);
                    if (!dueTime || dueTime === s) setDueTime(todoEndTimeForDuration(s, 60));
                  }}>{ui("时间段", "Time range")}</button>
                </div>
              </div>
            )}
            {date && todoTimeMode === "point" && (
              <div className="field-row">
                <label className="field">{ui("截止 / 提醒时间", "Due time")}<input className="input" type="time" value={dueTime} onChange={e => setDueTime(e.target.value)} /></label>
              </div>
            )}
            {date && todoTimeMode === "range" && (
              <>
                <div className="field-row">
                  <label className="field">{prior?.overnightAnchor === "end" && todoStart && dueTime && todoStart >= dueTime ? ui("开始时间（前一天）", "Start time (previous day)") : ui("开始时间", "Start time")}<input className="input" type="time" value={todoStart} onChange={e => setTodoStart(e.target.value)} /></label>
                  <label className="field">{prior?.overnightAnchor !== "end" && todoStart && dueTime && todoStart >= dueTime ? ui("结束时间（次日）", "End time (next day)") : ui("结束时间", "End time")}<input className="input" type="time" value={dueTime} onChange={e => setDueTime(e.target.value)} /></label>
                </div>
                <div className="todo-duration-presets" role="group" aria-label={ui("快捷时长", "Quick duration")}>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {currentDurationMin ? ui(`时长：${formatTodoDuration(currentDurationMin)}`, `Duration: ${formatTodoDuration(currentDurationMin)}`) : ui("快捷时长：", "Presets:")}
                  </span>
                  {TODO_DURATION_PRESETS.map(preset => (
                    <button key={preset.minutes} type="button" className={"btn btn-sm " + (currentDurationMin === preset.minutes ? "btn-primary" : "btn-soft")}
                      onClick={() => {
                        const base = todoStart || "09:00";
                        if (!todoStart) setTodoStart(base);
                        setDueTime(todoEndTimeForDuration(base, preset.minutes));
                      }}>
                      {preset.label}
                    </button>
                  ))}
                </div>
              </>
            )}
            {date && <div className="field-row">
              {todoTimeMode === "range" && todoStart && dueTime && <label className="field">{ui("提醒依据", "Remind by")}<select className="select" value={useStartTime ? "start" : "end"} onChange={e => setByStart(e.target.value === "start")}>
                <option value="start">{ui("开始时间", "Start time")}</option><option value="end">{ui("结束时间", "End time")}</option>
              </select></label>}
              <label className="field">{ui("提醒", "Reminder")}<select className="select" value={lead} onChange={e => setLead(+e.target.value)}>
                <option value="-1">{ui("不提醒", "No reminder")}</option>
                {reminderLeads.map(n => <option key={n} value={n}>{
                  !hasClock
                    ? n === 0 ? "当天 09:00 提醒" : n === 1440 ? "提前 1 天 09:00 提醒" : "提前 1 周 09:00 提醒"
                    : n === 0 ? "到点提醒" : n === 10080 ? "提前 1 周" : n >= 1440 ? "提前 "+n/1440+" 天" : "提前 "+n+" 分钟"
                }</option>)}
              </select></label>
              <label className="field">{ui("完成后重复", "Repeat")}<select className="select" value={cycle} onChange={e => setCycle(e.target.value as Timing["repeat"])}>{repeats.map(r => <option key={r}>{r}</option>)}</select></label>
            </div>}
            {date && todoTimeMode === "all_day" && <p className="muted" style={{ margin: "4px 0 0", fontSize: 12 }}>{ui("全天待办按截止日 09:00 提醒；可选提前 1 天或 1 周。提醒依赖应用运行或托盘驻留，完全退出后不会触发。", "All-day reminders fire at 09:00 on the due date, optionally 1 day or 1 week earlier. They only run while the app or tray is active.")}</p>}
            <div className="field">
              <label><Icon name="map-pin" size={14} /> {ui("地点 / 地址", "Location")}</label>
              <input className="input" maxLength={TODO_LOCATION_LIMIT} value={loc} onChange={(e) => setLoc(e.target.value)} placeholder={ui("可选，如：图书馆三楼 / 教学楼 B204", "Optional, e.g. Library 3F / Room B204")} />
            </div>
            <div className="field"><label>{ui("状态", "Status")}</label><select className="select" value={status} onChange={(e) => setStatus(e.target.value as TodoStatus)}>{["待办", "进行中", "已完成", "已取消"].map((s) => <option key={s} value={s}>{s}</option>)}</select></div>
            <div className="field"><label>{ui("备注", "Notes")}</label><textarea className="textarea" value={note} onChange={(e) => setNote(e.target.value)} placeholder={ui("可选", "Optional")} /></div>
            <div className="field">
              <label>{ui("附件（照片/文件，最多 4 个，单个 ≤2MB）", "Attachments (up to 4 photos or files, 2 MB each)")}</label>
              <div className="att-strip">
                {atts.map((a, i) => (
                  <div className="att-thumb" key={i} title={a.name}>
                    {a.dataUrl.startsWith("data:image") ? <img src={a.dataUrl} alt={a.name} /> : <Icon name="folder" size={22} />}
                    <button className="att-del" onClick={() => setAtts((x) => x.filter((_, j) => j !== i))}><Icon name="close" size={11} /></button>
                  </div>
                ))}
                {atts.length < 4 && <button className="att-add" onClick={() => attInputRef.current?.click()}><Icon name="plus" size={15} />{ui("添加", "Add")}</button>}
              </div>
              <input ref={attInputRef} type="file" multiple accept="image/*,.pdf,.doc,.docx,.txt,.md,.csv,.xlsx" style={{ display: "none" }} onChange={(e) => { addAttachments(e.target.files); e.target.value = ""; }} />
            </div>
          </>
        )}
        {type === "txn" && (
          <>
            <div className="seg" style={{ marginBottom: 14 }}>
              <button className={kind === "支出" ? "on expense" : ""} onClick={() => { setKind("支出"); setCat(EXP_CATS[0]); }}>{ui("支出", "Expense")}</button>
              <button className={kind === "收入" ? "on income" : ""} onClick={() => { setKind("收入"); setCat(INC_CATS[0]); }}>{ui("收入", "Income")}</button>
            </div>
            <div className="field"><label>{ui("金额（¥）", "Amount (¥)")}</label><input className="input" type="number" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" /></div>
            <div className="field-row">
              <div className="field"><label>{ui("分类", "Category")}</label><select aria-label={ui("分类", "Category")} className="select" value={cat} onChange={(e) => setCat(e.target.value)}>{categoryOptions.map((c) => <option key={c} value={c}>{c}</option>)}</select></div>
              <div className="field"><label>{ui("账户", "Accounts")}</label><select aria-label={ui("账户", "Accounts")} className="select" value={acct} onChange={(e) => setAcct(e.target.value)}>{accounts.map((a) => <option key={a} value={a}>{a}</option>)}</select></div>
            </div>
            <div className="field"><label>{ui("日期", "Date")}</label><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
            <div className="field"><label>{ui("备注", "Notes")}</label><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={ui("可选", "Optional")} /></div>
          </>
        )}
        </div>
        <div className="modal-actions">
          <button className="btn btn-soft" disabled={saving} onClick={close}>{ui("取消", "Cancel")}</button>
          {saveError && <span role="alert">{saveError}</span>}
          <button className="btn btn-primary" disabled={saving} onClick={save}>{saving ? ui("保存中…", "Saving…") : ui("保存", "Save")}</button>
        </div>
      </div>
    </div>, document.body
  );
}
