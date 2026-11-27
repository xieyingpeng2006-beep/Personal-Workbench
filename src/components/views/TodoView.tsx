import { useLocale } from "../../lib/locale";
import { useMemo, useState } from "react";
import { groupBy } from "../../lib/viewIndex";
import { AppState, TodoItem, TodoStatus, todayStr } from "../../lib/types";
import { Icon } from "../../lib/icons";
import type { OpenModal } from "../../lib/constants";
import { Checkbox, Tag, prioTag, Empty, byPriority } from "../ui";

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
                    <div className="kanban-card-sub">{prioTag(x.优先级)}{x.截止日期 ? <Tag cls="tag-soft">{x.截止日期}</Tag> : null}</div>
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
}) {
  const { t: ui } = useLocale();
  const { state, todoFilter, setTodoFilter, openModal, removeRecord, toggleTodo, setTodoStatus, toggleFocus } = props;
  const [mode, setMode] = useState<"list" | "kanban">("list");
  const today = todayStr();
  const childrenByParent = useMemo(() => groupBy(state.todo, item => item.parent_id), [state.todo]);
  const eventsByDate = useMemo(() => groupBy(state.schedule, item => item.日期), [state.schedule]);
  const list = useMemo(() => {
    let list = state.todo.filter((x) => !x.parent_id);
    if (todoFilter === "todo") list = list.filter((x) => x.状态 === "待办" || x.状态 === "进行中");
    else if (todoFilter === "done") list = list.filter((x) => x.状态 === "已完成");
    else if (todoFilter === "overdue") list = list.filter((x) => x.状态 !== "已完成" && x.状态 !== "已取消" && x.截止日期 && x.截止日期 < today);
    list.sort(byPriority);
    return list;
  }, [state.todo, todoFilter, today]);
  return (
    <div className="card">
      <div className="card-h">
        <h2><Icon name="check" size={20} />{ui("待办", "Tasks")}</h2>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <div className="seg">
            <button className={mode === "list" ? "on" : ""} onClick={() => setMode("list")}>{ui("清单", "List")}</button>
            <button className={mode === "kanban" ? "on" : ""} onClick={() => setMode("kanban")}>{ui("看板", "Board")}</button>
          </div>
          <button className="btn btn-sm btn-primary" onClick={() => openModal("todo")}><Icon name="plus" size={16} />{ui("新建", "New")}</button>
        </div>
      </div>
      {mode === "list" ? (
        <>
          <div className="seg">
            {[["all", "全部"], ["todo", "进行中"], ["done", "已完成"], ["overdue", "已逾期"]].map(([f, label]) => (
              <button key={f} className={todoFilter === f ? "on" : ""} onClick={() => setTodoFilter(f)}>{label}</button>
            ))}
          </div>
          <div className="list" style={{ marginTop: 14 }}>
            {list.length === 0 ? <Empty icon="check" image="/whale/empty.png" text={ui("今天还没有任务哦，要一起摸鱼吗？", "No tasks yet")} /> : list.map((x) => {
              const done = x.状态 === "已完成";
              const ov = !done && x.截止日期 && x.截止日期 < today;
              const children = childrenByParent.get(x.id) ?? [];
              const dayEvents = x.截止日期 ? eventsByDate.get(x.截止日期)?.length ?? 0 : 0;
              return (
                <div key={x.id}>
                  <div className={"item" + (done ? " done" : "") + (ov ? " overdue-item" : "")}>
                    <Checkbox done={done} onClick={() => toggleTodo(x.id)} />
                    <div className="item-main">
                      <div className="item-title">{x.标题}</div>
                      <div className="item-sub">
                        {ov ? <Tag cls="tag-overdue">{ui("逾期", "Overdue")} {x.截止日期}</Tag> : x.截止日期 ? <Tag cls="tag-soft">{x.截止日期}</Tag> : null}
                        {prioTag(x.优先级)}
                        <Tag cls="tag-soft">{x.状态}</Tag>
                        {children.length > 0 && <Tag cls="tag-soft">{children.length} {ui("子任务", "Subtasks")}</Tag>}
                        {dayEvents > 0 && <Tag cls="tag-soft">{ui("当日", "On this date")} {dayEvents} {ui("个日程", " events")}</Tag>}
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
                    <button className="icon-btn" onClick={() => openModal("todo", x.id)}><Icon name="edit" size={20} /></button>
                    <button className="icon-btn danger" onClick={() => removeRecord("todo", x.id)}><Icon name="trash" size={20} /></button>
                  </div>
                  {children.length > 0 && (
                    <div className="sub-list">
                      {children.map((c) => {
                        const cDone = c.状态 === "已完成";
                        return (
                          <div className={"item sub-item" + (cDone ? " done" : "")} key={c.id}>
                            <Checkbox done={cDone} onClick={() => toggleTodo(c.id)} />
                            <div className="item-main">
                              <div className="item-title">{c.标题}</div>
                              <div className="item-sub">{prioTag(c.优先级)}<Tag cls="tag-soft">{c.状态}</Tag></div>
                            </div>
                            <button className="icon-btn" onClick={() => openModal("todo", c.id)}><Icon name="edit" size={18} /></button>
                            <button className="icon-btn danger" onClick={() => removeRecord("todo", c.id)}><Icon name="trash" size={18} /></button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <Kanban todos={state.todo} setTodoStatus={setTodoStatus} openModal={openModal} today={today} />
      )}
    </div>
  );
}
