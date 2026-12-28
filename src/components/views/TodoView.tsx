import { timingLabel, todoLocation, toScheduleDraftFromTodo } from "../../lib/todoTiming";
import { useLocale } from "../../lib/locale";
import { useMemo, useState } from "react";
import { groupBy } from "../../lib/viewIndex";
import { AppState, ScheduleDraft, TodoItem, TodoStatus, todayStr } from "../../lib/types";
import { Icon } from "../../lib/icons";
import type { OpenModal } from "../../lib/constants";
import { Checkbox, Tag, prioTag, Empty, byPriority } from "../ui";
import { DeleteConfirmDialog, RecordDetailModal } from "../RecordDetailModal";

function Kanban(props: {
  todos: TodoItem[]; setTodoStatus: (id: string, s: TodoStatus) => void;
  openModal: OpenModal; today: string;
}) {
  const { t: ui } = useLocale();
  const { todos, setTodoStatus, openModal, today } = props;
  const [dragId, setDragId] = useState<string | null>(null);
  const byStatus = useMemo(() => {
    const groups = groupBy(todos, item => item.状态);
    for (const group of groups.values()) group.sort(byPriority);
    return groups;
  }, [todos]);
  const cols: { status: TodoStatus; label: string }[] = [
    { status: "待办", label: "待办" },
    { status: "进行中", label: "进行中" },
    { status: "已完成", label: "已完成" },
  ];
  return (
    <div className="kanban">
      {cols.map((c) => {
        const items = byStatus.get(c.status) ?? [];
        return (
          <div className="kanban-col" key={c.status}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => { if (dragId) setTodoStatus(dragId, c.status); setDragId(null); }}>
            <div className="kanban-col-head">{c.label}<span className="kanban-col-cnt">{items.length}</span></div>
            <div className="kanban-col-body">
              {items.length === 0 && <div className="kanban-empty">{ui("拖拽卡片到此列", "Drop a card here")}</div>}
              {items.map((x) => {
                const ov = x.状态 !== "已完成" && x.截止日期 && x.截止日期 < today;
                return (
                  <div className={"kanban-card" + (ov ? " overdue-item" : "")} key={x.id} draggable
                    onDragStart={() => setDragId(x.id)}
                    onDragEnd={() => setDragId(null)}
                    onDoubleClick={() => openModal("todo", x.id)}>
                    <div className="kanban-card-title">{x.标题}</div>
                    <div className="kanban-card-sub">
                      {prioTag(x.优先级)}
                      {timingLabel(x.timing) ? <Tag cls="tag-soft">{timingLabel(x.timing)}</Tag> : null}
                      {todoLocation(x) ? <Tag cls="tag-soft"><Icon name="map-pin" size={11} /> {todoLocation(x)}</Tag> : null}
                      {x.截止日期 ? <Tag cls="tag-soft">{x.截止日期}</Tag> : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function TodoView(props: {
  state: AppState; todoFilter: string; setTodoFilter: (f: string) => void;
  openModal: OpenModal; removeRecord: (k: "todo", id: string) => void; toggleTodo: (id: string) => void; setTodoStatus: (id: string, s: TodoStatus) => void; toggleFocus: (id: string) => void;
  onOpenTimelineDay?: (date: string) => void;
  onOpenCalendarDay?: (date: string) => void;
  onConvertToSchedule?: (draft: ScheduleDraft) => void;
  showToast?: (m: string) => void;
}) {
  const { t: ui } = useLocale();
  const { state, todoFilter, setTodoFilter, openModal, removeRecord, toggleTodo, setTodoStatus, toggleFocus, onOpenTimelineDay, onOpenCalendarDay, onConvertToSchedule, showToast } = props;
  const [mode, setMode] = useState<"list" | "kanban">("list");
  const [sortBy, setSortBy] = useState<"priority" | "due">("priority");
  const [doneExpanded, setDoneExpanded] = useState(false);
  const [detailTodoId, setDetailTodoId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<TodoItem | null>(null);
  const today = todayStr();
  const childrenByParent = useMemo(() => groupBy(state.todo, item => item.parent_id), [state.todo]);
  const eventsByDate = useMemo(() => groupBy(state.schedule, item => item.日期), [state.schedule]);
  const list = useMemo(() => {
    let items = state.todo.filter((x) => !x.parent_id);
    if (todoFilter === "todo") items = items.filter((x) => x.状态 === "待办" || x.状态 === "进行中");
    else if (todoFilter === "done") items = items.filter((x) => x.状态 === "已完成");
    else if (todoFilter === "overdue") items = items.filter((x) => x.状态 !== "已完成" && x.状态 !== "已取消" && x.截止日期 && x.截止日期 < today);
    const compare = (a: TodoItem, b: TodoItem) => {
      if (sortBy === "due") {
        const da = a.截止日期 || "9999-12-31";
        const db = b.截止日期 || "9999-12-31";
        if (da !== db) return da.localeCompare(db);
      }
      return byPriority(a, b);
    };
    return [...items].sort(compare);
  }, [state.todo, todoFilter, today, sortBy]);
  const openItems = useMemo(() => todoFilter === "all" ? list.filter(x => x.状态 !== "已完成") : list, [list, todoFilter]);
  const doneItems = useMemo(() => todoFilter === "all" ? list.filter(x => x.状态 === "已完成") : [], [list, todoFilter]);
  const detailTodo = useMemo(() => detailTodoId ? state.todo.find(x => x.id === detailTodoId) ?? null : null, [state.todo, detailTodoId]);

  const renderTodoRow = (x: TodoItem) => {
    const done = x.状态 === "已完成";
    const ov = !done && x.截止日期 && x.截止日期 < today;
    const children = childrenByParent.get(x.id) ?? [];
    const dayEvents = x.截止日期 ? eventsByDate.get(x.截止日期)?.length ?? 0 : 0;
    const loc = todoLocation(x);
    const timeLabel = timingLabel(x.timing);
    return (
      <div key={x.id}>
        <div className={"item todo-row-card" + (done ? " done" : "") + (ov ? " overdue-item" : "")}>
          <Checkbox done={done} onClick={() => toggleTodo(x.id)} />
          <div className="item-main todo-row-clickable" role="button" tabIndex={0} onClick={() => setDetailTodoId(x.id)}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setDetailTodoId(x.id); } }}>
            <div className="item-title">{x.标题}</div>
            <div className="item-sub">
              {timeLabel && <Tag cls="tag-soft">{timeLabel}</Tag>}
              {ov ? <Tag cls="tag-overdue">{ui("逾期", "Overdue")} {x.截止日期}</Tag> : x.截止日期 ? <Tag cls="tag-soft">{x.截止日期}</Tag> : null}
              {loc && <Tag cls="tag-soft tag-location"><Icon name="map-pin" size={11} /> {loc}</Tag>}
              {prioTag(x.优先级)}
              <Tag cls="tag-soft">{x.状态}</Tag>
              {children.length > 0 && <Tag cls="tag-soft">{children.length} {ui("子任务", "Subtasks")}</Tag>}
              {dayEvents > 0 && (
                onOpenTimelineDay && x.截止日期
                  ? <button type="button" className="tag tag-soft tag-link" onClick={(e) => { e.stopPropagation(); onOpenTimelineDay(x.截止日期); }}>
                      <Icon name="clock" size={11} /> {ui("当日", "On this date")} {dayEvents} {ui("个日程", " events")}
                    </button>
                  : <Tag cls="tag-soft">{ui("当日", "On this date")} {dayEvents} {ui("个日程", " events")}</Tag>
              )}
            </div>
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
          <button className={"icon-btn focus-btn" + (x.focus ? " on" : "")} onClick={() => toggleFocus(x.id)} title={ui("设为今日聚焦", "Add to today's focus")}><Icon name="star" size={18} /></button>
          <button className="icon-btn" onClick={() => openModal("todo", undefined, x.id)} title={ui("添加子任务", "Add subtask")}><Icon name="plus" size={18} /></button>
          <button className="icon-btn" onClick={() => openModal("todo", x.id)} aria-label={ui("编辑待办", "Edit task")}><Icon name="edit" size={20} /></button>
          <button className="icon-btn danger" onClick={() => setPendingDelete(x)} aria-label={ui("删除待办", "Delete task")}><Icon name="trash" size={20} /></button>
        </div>
        {children.length > 0 && (
          <div className="sub-list">
            {children.map((c) => {
              const cDone = c.状态 === "已完成";
              const cLoc = todoLocation(c);
              return (
                <div className={"item sub-item" + (cDone ? " done" : "")} key={c.id}>
                  <Checkbox done={cDone} onClick={() => toggleTodo(c.id)} />
                  <div className="item-main todo-row-clickable" role="button" tabIndex={0} onClick={() => setDetailTodoId(c.id)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setDetailTodoId(c.id); } }}>
                    <div className="item-title">{c.标题}</div>
                    <div className="item-sub">
                      {prioTag(c.优先级)}
                      {timingLabel(c.timing) ? <Tag cls="tag-soft">{timingLabel(c.timing)}</Tag> : null}
                      {cLoc && <Tag cls="tag-soft tag-location"><Icon name="map-pin" size={11} /> {cLoc}</Tag>}
                      <Tag cls="tag-soft">{c.状态}</Tag>
                    </div>
                  </div>
                  <button className="icon-btn" onClick={() => openModal("todo", c.id)}><Icon name="edit" size={18} /></button>
                  <button className="icon-btn danger" onClick={() => setPendingDelete(c)}><Icon name="trash" size={18} /></button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="card">
      <div className="card-h">
        <h2><Icon name="check" size={20} />{ui("待办", "Tasks")}</h2>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <div className="seg">
            <button className={mode === "list" ? "on" : ""} onClick={() => setMode("list")}>{ui("清单", "List")}</button>
            <button className={mode === "kanban" ? "on" : ""} onClick={() => setMode("kanban")}>{ui("看板", "Board")}</button>
          </div>
          <button className="btn btn-sm btn-primary" onClick={() => openModal("todo")}><Icon name="plus" size={16} />{ui("新建", "New")}</button>
        </div>
      </div>
      {mode === "list" ? (
        <>
          <div className="todo-toolbar-row">
            <div className="seg">
              {[["all", "全部"], ["todo", "进行中"], ["done", "已完成"], ["overdue", "已逾期"]].map(([f, label]) => (
                <button key={f} className={todoFilter === f ? "on" : ""} onClick={() => setTodoFilter(f)}>{label}</button>
              ))}
            </div>
            <div className="seg" role="group" aria-label={ui("待办排序", "Sort tasks")}>
              <button type="button" className={sortBy === "priority" ? "on" : ""} onClick={() => setSortBy("priority")}>{ui("按优先级", "Priority")}</button>
              <button type="button" className={sortBy === "due" ? "on" : ""} onClick={() => setSortBy("due")}>{ui("按截止日", "Due date")}</button>
            </div>
          </div>
          <div className="list" style={{ marginTop: 14 }}>
            {list.length === 0 ? <Empty icon="check" image="/whale/empty.png" text={ui("今天还没有任务哦，要一起摸鱼吗？", "No tasks yet")} /> : (
              <>
                {openItems.map(renderTodoRow)}
                {doneItems.length > 0 && (
                  <div className="todo-done-group">
                    <button type="button" className="todo-done-toggle" aria-expanded={doneExpanded} onClick={() => setDoneExpanded(v => !v)}>
                      <Icon name={doneExpanded ? "chevron-down" : "arrow-r"} size={15} />
                      <span>{ui(`已完成（${doneItems.length}）`, `Completed (${doneItems.length})`)}</span>
                    </button>
                    {doneExpanded && <div className="list" style={{ marginTop: 8 }}>{doneItems.map(renderTodoRow)}</div>}
                  </div>
                )}
              </>
            )}
          </div>
        </>
      ) : (
        <Kanban todos={state.todo} setTodoStatus={setTodoStatus} openModal={openModal} today={today} />
      )}
      {detailTodo && (
        <RecordDetailModal
          kind="todo"
          todo={detailTodo}
          subtasks={childrenByParent.get(detailTodo.id) ?? []}
          onEdit={() => openModal("todo", detailTodo.id)}
          onDelete={() => removeRecord("todo", detailTodo.id)}
          onToggleTodo={() => toggleTodo(detailTodo.id)}
          onOpenTimeline={onOpenTimelineDay}
          onOpenCalendar={onOpenCalendarDay}
          onConvert={onConvertToSchedule ? () => onConvertToSchedule(toScheduleDraftFromTodo(detailTodo)) : undefined}
          onNotify={showToast}
          onClose={() => setDetailTodoId(null)}
        />
      )}
      {pendingDelete && (
        <DeleteConfirmDialog
          title={ui("删除该待办？", "Delete this task?")}
          description={`「${pendingDelete.标题}」将被移出列表（可在提示条中撤销）。`}
          onConfirm={() => removeRecord("todo", pendingDelete.id)}
          onClose={() => setPendingDelete(null)}
        />
      )}
    </div>
  );
}
