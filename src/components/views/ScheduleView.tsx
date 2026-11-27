import { useLocale } from "../../lib/locale";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { groupBy } from "../../lib/viewIndex";
import { AppState, ScheduleEvent, todayStr, fmtDate, parseDate, fmtCn, addDays } from "../../lib/types";
import { Icon } from "../../lib/icons";
import type { OpenModal } from "../../lib/constants";
import { Empty, Tag, prioTag } from "../ui";
import { dayLabel, OFFICIAL_DAYS, loadAnniversaries, saveAnniversaries, anniversariesOn, daysToAnniversary, Anniversary } from "../../lib/lunar";

type CalMode = "month" | "cross" | "agenda" | "week";

/* ---------- 周视图 ---------- */
function WeekView(props: {
  weekDays: string[]; state: AppState; today: string;
  setCalSelected: (s: string) => void; openModal: OpenModal; moveEvent: (id: string, newDate: string) => void;
}) {
  const { t: ui } = useLocale();
  const { weekDays, state, today, setCalSelected, openModal, moveEvent } = props;
  const [dragId, setDragId] = useState<string | null>(null);
  const eventsByDate = useMemo(() => {
    const groups = groupBy(state.schedule, item => item.日期);
    for (const group of groups.values()) group.sort((a, b) => a.开始时间.localeCompare(b.开始时间));
    return groups;
  }, [state.schedule]);
  return (
    <div className="week-view">
      {weekDays.map((ds) => {
        const d = parseDate(ds);
        const isToday = ds === today;
        const events = eventsByDate.get(ds) ?? [];
        return (
          <div className={"week-col" + (isToday ? " today" : "")} key={ds} onClick={() => setCalSelected(ds)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => { if (dragId) moveEvent(dragId, ds); setDragId(null); }}>
            <div className="week-col-head">
              <span className="week-dow">{"日一二三四五六"[d.getDay()]}</span>
              <span className="week-day">{d.getDate()}</span>
            </div>
            <div className="week-col-body">
              {events.length === 0 && <div className="week-none">—</div>}
              {events.map((x) => (
                <button className="week-event" key={x.id} draggable
                  onDragStart={(e) => { setDragId(x.id); e.dataTransfer.effectAllowed = "move"; }}
                  onDragEnd={() => setDragId(null)}
                  onClick={(e) => { e.stopPropagation(); openModal("schedule", x.id); }}>
                  <span className="week-event-time">{x.全天 ? ui("全天", "All day") : x.开始时间 || "?"}</span>
                  <span className="week-event-title">{x.标题}</span>
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ---------- 日历格子 ---------- */
const DayCell = memo(function DayCell(props: {
  ds: string; dayNum: number; other: boolean; today: string; selected: boolean;
  anns: Anniversary[]; cnt: number;
  onPick: (ds: string) => void;
}) {
  const { ds, dayNum, other, today, selected, anns, cnt, onPick } = props;
  const label = dayLabel(ds, anns);
  const off = OFFICIAL_DAYS[ds];
  const annsHit = anniversariesOn(anns, ds);
  const subLabel = label?.text ?? (annsHit.length > 1 ? `${annsHit.length} 个纪念日` : null);
  const kind = label ? label.kind : annsHit.length ? "anniversary" : "none";
  return (
    <span
      className={"cal-day" + (other ? " other" : "") + (ds === today ? " today" : "") + (selected ? " sel" : "") + (cnt > 0 ? " has-event" : "")}
      onClick={() => onPick(ds)}
    >
      <span className="cal-num">
        {dayNum}
        {off && <i className={"cal-tag " + (off.off ? "t-off" : "t-work")}>{off.off ? "休" : "班"}</i>}
      </span>
      {subLabel && <span className={"cal-sub k-" + kind}>{subLabel}</span>}
      {cnt > 0 && <span className="cal-badge">{cnt}</span>}
    </span>
  );
});

/* ---------- 日程视图 ---------- */
export function ScheduleView(props: {
  state: AppState; calCursor: Date; calSelected: string;
  setCalCursor: (d: Date) => void; setCalSelected: (s: string) => void;
  openModal: OpenModal; removeRecord: (k: "schedule", id: string) => void; moveEvent: (id: string, newDate: string) => void;
  showToast: (m: string, undo?: () => void) => void;
}) {
  const { t: ui } = useLocale();
  const { state, calCursor, calSelected, setCalCursor, setCalSelected, openModal, removeRecord, moveEvent, showToast } = props;
  const [mode, setMode] = useState<CalMode>("month");
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jy, setJy] = useState(calCursor.getFullYear());
  const [jm, setJm] = useState(calCursor.getMonth() + 1);
  const [jd, setJd] = useState(calCursor.getDate());
  const [anns, setAnns] = useState<Anniversary[]>(() => loadAnniversaries());
  const [annName, setAnnName] = useState("");
  const [annDate, setAnnDate] = useState("");
  const [annDays, setAnnDays] = useState(3);

  const today = todayStr();
  const eventsByDate = useMemo(() => groupBy(state.schedule, item => item.日期), [state.schedule]);
  const pad = (n: number) => (n < 10 ? "0" : "") + n;
  const y = calCursor.getFullYear(), m = calCursor.getMonth();

  const weekDays = useMemo(() => {
    const base = new Date(calCursor);
    const start = new Date(base);
    start.setDate(base.getDate() - base.getDay());
    return Array.from({ length: 7 }, (_, i) => fmtDate(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)));
  }, [calCursor]);

  /* 日程模式：未来 60 天按日分组 */
  const agenda = useMemo(() => {
    const start = calSelected < today ? today : calSelected;
    const end = addDays(start, 60);
    const map = new Map<string, ScheduleEvent[]>();
    state.schedule.filter((x) => x.日期 >= start && x.日期 <= end).forEach((x) => {
      if (!map.has(x.日期)) map.set(x.日期, []);
      map.get(x.日期)!.push(x);
    });
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [state.schedule, calSelected, today]);

  /* 纪念日提醒 */
  const remindSoon = useMemo(() => anns
    .map((a) => ({ a, days: daysToAnniversary(a, today) }))
    .filter((x) => x.days <= x.a.remindDays)
    .sort((p, q) => p.days - q.days), [anns, today]);
  useEffect(() => {
    if (remindSoon.length === 0) return;
    const key = "wb_ann_remind_" + today;
    if (localStorage.getItem(key) === "1") return;
    const first = remindSoon[0];
    showToast(`纪念日提醒：「${first.a.name}」还有 ${first.days} 天`);
    localStorage.setItem(key, "1");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remindSoon.length, today]);

  const pickDay = useCallback((ds: string) => {
    const d = parseDate(ds);
    setCalCursor(new Date(d.getFullYear(), d.getMonth(), d.getDate()));
    setCalSelected(ds);
  }, [setCalCursor, setCalSelected]);

  const addAnn = () => {
    if (!annName.trim() || !annDate) { showToast("请填写纪念日名称和日期"); return; }
    const list = [...anns, { id: "a" + Date.now().toString(36), name: annName.trim(), date: annDate.slice(5), remindDays: Math.max(0, annDays || 0) }];
    try { saveAnniversaries(list); } catch { showToast("纪念日保存失败，请检查存储空间后重试"); return; }
    setAnns(list);
    setAnnName(""); setAnnDate("");
    showToast("纪念日已添加");
  };
  const delAnn = (id: string) => {
    const list = anns.filter((x) => x.id !== id);
    try { saveAnniversaries(list); } catch { showToast("纪念日删除失败，原数据已保留"); return; }
    setAnns(list);
  };

  /* 单月格子（含周表头 + 前导/尾部空白） */
  const monthCells = (yy: number, mm: number): React.ReactNode[] => {
    const dow = new Date(yy, mm, 1).getDay();
    const dim = new Date(yy, mm + 1, 0).getDate();
    const dimPrev = new Date(yy, mm, 0).getDate();
    const out: React.ReactNode[] = [];
    ["日", "一", "二", "三", "四", "五", "六"].forEach((d) => out.push(<span className="cal-dow" key={"dow" + d}>{d}</span>));
    for (let i = dow - 1; i >= 0; i--) out.push(<span className="cal-day other" key={"p" + i}>{dimPrev - i}</span>);
    for (let i = 1; i <= dim; i++) {
      const ds = `${yy}-${pad(mm + 1)}-${pad(i)}`;
      const cnt = eventsByDate.get(ds)?.length ?? 0;
      out.push(<DayCell key={ds} ds={ds} dayNum={i} other={false} today={today} selected={ds === calSelected} anns={anns} cnt={cnt} onPick={pickDay} />);
    }
    const filled = dow + dim;
    const rem = (7 - (filled % 7)) % 7;
    for (let i = 1; i <= rem; i++) out.push(<span className="cal-day other" key={"n" + i}>{i}</span>);
    return out;
  };

  /* 跨月连续月份（长截图风格，前后各 4 个月可上下滑） */
  const crossMonths: [number, number][] = [];
  for (let k = -4; k <= 4; k++) {
    const d0 = new Date(y, m + k, 1);
    crossMonths.push([d0.getFullYear(), d0.getMonth()]);
  }
  const crossRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    // 只滚动跨月容器自身，不用 scrollIntoView（会连带滚动整页）
    if (mode === "cross" && crossRef.current) {
      const el = crossRef.current.querySelector(`[data-month="${y}-${m}"]`) as HTMLElement | null;
      if (el) crossRef.current.scrollTop = Math.max(0, el.offsetTop - 8);
    }
  }, [mode, y, m]);

  const list = useMemo(() => [...(eventsByDate.get(calSelected) ?? [])].sort((a, b) => a.开始时间.localeCompare(b.开始时间)), [eventsByDate, calSelected]);
  const dayTodos = useMemo(() => state.todo.filter((x) => x.截止日期 === calSelected && x.状态 !== "已取消"), [state.todo, calSelected]);
  const jDays = new Date(jy, jm, 0).getDate();

  return (
    <>
      <div className="card">
        <div className="card-h">
          <h2><Icon name="cal" size={20} />{ui("日程", "Calendar")}</h2>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <div className="seg">
              <button className={mode === "month" ? "on" : ""} onClick={() => setMode("month")}>{ui("月", "Month")}</button>
              <button className={mode === "cross" ? "on" : ""} onClick={() => setMode("cross")}>{ui("跨月", "Agenda")}</button>
              <button className={mode === "agenda" ? "on" : ""} onClick={() => setMode("agenda")}>{ui("日程", "Calendar")}</button>
              <button className={mode === "week" ? "on" : ""} onClick={() => setMode("week")}>{ui("周", "Week")}</button>
            </div>
            <button className="icon-btn" style={{ width: 40, height: 40 }} onClick={() => { setJy(y); setJm(m + 1); setJd(calCursor.getDate()); setJumpOpen(true); }} title={ui("跳转到日期", "Go to date")}><Icon name="search" size={18} /></button>
            <button className="btn btn-sm btn-soft" onClick={() => { setCalCursor(new Date()); setCalSelected(today); }}>{ui("回到今天", "Return to today")}</button>
            <button className="btn btn-sm btn-primary" onClick={() => openModal("schedule")}><Icon name="plus" size={16} />{ui("新建日程", "New event")}</button>
          </div>
        </div>

        {remindSoon.length > 0 && (
          <div className="ann-banner">
            <Icon name="star" size={15} />
            <span>「{remindSoon[0].a.name}」还有 <b>{remindSoon[0].days}</b> 天（每年 {remindSoon[0].a.date}）{remindSoon.length > 1 ? ` ，另有 ${remindSoon.length - 1} 个纪念日临近` : ""}</span>
          </div>
        )}

        {mode === "cross" ? (
          <div className="cross-scroll" ref={crossRef}>
            {crossMonths.map(([yy, mm]) => (
              <div className="cross-month" key={`${yy}-${mm}`} data-month={`${yy}-${mm}`}>
                <div className="cross-month-head">{yy} 年 {mm + 1} {ui("月", "Month")}</div>
                <div className="cal-grid">{monthCells(yy, mm)}</div>
              </div>
            ))}
          </div>
        ) : mode === "agenda" ? (
          agenda.length === 0 ? <Empty icon="cal" text={ui("从选中日期起 60 天内没有日程", "No events within 60 days of the selected date")} /> : (
            <div className="agenda-list">
              {agenda.map(([ds, evs]) => (
                <div className="agenda-day" key={ds}>
                  <div className={"agenda-head" + (ds === today ? " is-today" : "")} onClick={() => pickDay(ds)}>
                    <span className="agenda-date">{ds === today ? ui("今天", "Today") : fmtCn(ds)}</span>
                    <span className="agenda-lunar">{dayLabel(ds, anns)?.text ?? ""}</span>
                    <span className="agenda-cnt">{evs.length} 项</span>
                  </div>
                  <div className="list" style={{ marginTop: 8 }}>
                    {evs.map((x) => (
                      <div className="item" key={x.id}>
                        <div className="item-main">
                          <div className="item-title">{x.标题}</div>
                          <div className="item-sub"><Icon name="clock" size={14} /> {x.全天 ? ui("全天", "All day") : x.开始时间}{x.地点 ? " · " + x.地点 : ""}</div>
                        </div>
                        <button className="icon-btn" onClick={() => openModal("schedule", x.id)}><Icon name="edit" size={18} /></button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )
        ) : (
          <>
            <div className="cal-head">
              <button className="icon-btn" onClick={() => setCalCursor(new Date(y, m - 1, 1))}><Icon name="arrow-l" size={20} /></button>
              <strong>{y} 年 {m + 1} {ui("月", "Month")}</strong>
              <button className="icon-btn" onClick={() => setCalCursor(new Date(y, m + 1, 1))}><Icon name="arrow-r" size={20} /></button>
            </div>
            <div className="cal-grid">{monthCells(y, m)}</div>
          </>
        )}
        {mode === "week" && <WeekView weekDays={weekDays} state={state} today={today} setCalSelected={setCalSelected} openModal={openModal} moveEvent={moveEvent} />}
      </div>

      {(mode !== "agenda" || true) && (
        <div className="card">
          <div className="card-h"><h2><Icon name="clock" size={20} />{calSelected === today ? "今天 · " : fmtCn(calSelected) + " · "}{list.length} {ui("个日程", " events")}</h2></div>
          {list.length === 0 ? <Empty icon="cal" text={ui("这一天没有日程", "No events on this date")} /> : (
            <div className="list">
              {list.map((x) => (
                <div className="item" key={x.id}>
                  <div className="item-main">
                    <div className="item-title">{x.标题}</div>
                    <div className="item-sub"><Icon name="clock" size={14} /> {x.全天 ? ui("全天", "All day") : (x.开始时间 + (x.结束时间 ? " - " + x.结束时间 : ""))}{x.地点 ? " · " + x.地点 : ""}{x.备注 ? " · " + x.备注 : ""}</div>
                    {x.attachments && x.attachments.length > 0 && (
                      <div className="item-atts">
                        {x.attachments.map((a, i) => (
                          a.dataUrl.startsWith("data:image")
                            ? <img src={a.dataUrl} key={i} className="item-att-img" alt={a.name} title={a.name} />
                            : <span key={i} className="item-att-file" title={a.name}><Icon name="folder" size={12} />{a.name.length > 10 ? a.name.slice(0, 10) + "…" : a.name}</span>
                        ))}
                      </div>
                    )}
                  </div>
                  <button className="icon-btn" onClick={() => openModal("schedule", x.id)}><Icon name="edit" size={20} /></button>
                  <button className="icon-btn danger" onClick={() => removeRecord("schedule", x.id)}><Icon name="trash" size={20} /></button>
                </div>
              ))}
            </div>
          )}
          {dayTodos.length > 0 && (
            <div className="day-todos">
              <div className="card-h" style={{ marginBottom: 10, marginTop: 16 }}><h2><Icon name="check" size={18} />当日待办（{dayTodos.length}）</h2></div>
              <div className="list">
                {dayTodos.map((x) => (
                  <div className="item" key={x.id}>
                    <div className="item-main">
                      <div className="item-title">{x.标题}</div>
                      <div className="item-sub">{prioTag(x.优先级)}<Tag cls="tag-soft">{x.状态}</Tag></div>
                    </div>
                    <button className="icon-btn" onClick={() => openModal("todo", x.id)}><Icon name="edit" size={18} /></button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 纪念日管理（Word6 · 需求1：可设置提前 N 天提醒） */}
      <div className="card">
        <div className="card-h"><h2><Icon name="star" size={20} />{ui("纪念日", "Anniversaries")}</h2><span className="muted" style={{ fontSize: 12 }}>{ui("每年重复 · 提前 N 天提醒", "Repeats yearly with an advance reminder")}</span></div>
        {anns.length === 0 ? <Empty icon="star" text={ui("还没有纪念日，添加一个吧（生日 / 周年 / 缴费日…）", "Add a birthday, anniversary, or recurring date.")} /> : (
          <div className="list">
            {anns.map((a) => {
              const days = daysToAnniversary(a, today);
              const soon = days <= a.remindDays;
              return (
                <div className="item" key={a.id}>
                  <div className="item-main">
                    <div className="item-title">{a.name}</div>
                    <div className="item-sub">
                      <Tag cls={soon ? "tag-overdue" : "tag-soft"}>每年 {a.date}</Tag>
                      <span>{soon ? `还有 ${days} 天` : `距下次 ${days} 天`}</span>
                      <span>提前 {a.remindDays} 天提醒</span>
                    </div>
                  </div>
                  <button className="icon-btn danger" onClick={() => delAnn(a.id)}><Icon name="trash" size={18} /></button>
                </div>
              );
            })}
          </div>
        )}
        <div className="quick-form" style={{ marginTop: 12 }}>
          <input className="input" style={{ width: 160 }} placeholder="名称，如 老婆生日" value={annName} onChange={(e) => setAnnName(e.target.value)} />
          <input className="input" type="date" value={annDate ? `${today.slice(0, 4)}-${annDate}` : ""} onChange={(e) => setAnnDate(e.target.value)} />
          <input className="input" type="number" min={0} max={60} style={{ width: 90 }} title={ui("提前提醒天数", "Days before reminder")} value={annDays} onChange={(e) => setAnnDays(parseInt(e.target.value) || 0)} />
          <button className="btn btn-ghost" onClick={addAnn}><Icon name="plus" size={16} />{ui("添加", "Add")}</button>
        </div>
      </div>

      {/* 日期跳转（Word6 · 需求3，参考图三滚轮选日期） */}
      {jumpOpen && (
        <div className="modal-mask show" onClick={(e) => { if (e.target === e.currentTarget) setJumpOpen(false); }}>
          <div className="modal jump-modal">
            <h3>{ui("跳转到日期", "Go to date")}</h3>
            <div className="jump-row">
              <select className="select" value={jy} onChange={(e) => setJy(parseInt(e.target.value))}>{Array.from({ length: 11 }, (_, i) => 2022 + i).map((v) => <option key={v} value={v}>{v} 年</option>)}</select>
              <select className="select" value={jm} onChange={(e) => { const v = parseInt(e.target.value); setJm(v); setJd((d0) => Math.min(d0, new Date(jy, v, 0).getDate())); }}>{Array.from({ length: 12 }, (_, i) => i + 1).map((v) => <option key={v} value={v}>{v} {ui("月", "Month")}</option>)}</select>
              <select className="select" value={jd} onChange={(e) => setJd(parseInt(e.target.value))}>{Array.from({ length: jDays }, (_, i) => i + 1).map((v) => <option key={v} value={v}>{v} {ui("日", "Day")}</option>)}</select>
            </div>
            <div className="modal-actions">
              <button className="btn btn-soft" onClick={() => setJumpOpen(false)}>{ui("取消", "Cancel")}</button>
              <button className="btn btn-primary" onClick={() => { pickDay(`${jy}-${pad(jm)}-${pad(jd)}`); setJumpOpen(false); }}>{ui("确定", "OK")}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
