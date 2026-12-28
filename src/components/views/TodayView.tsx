import { useLocale } from "../../lib/locale";
import { useMemo } from "react";
import { AppState, todayStr, monthStr } from "../../lib/types";
import { Icon } from "../../lib/icons";
import type { OpenModal } from "../../lib/constants";
import { Checkbox, Tag, prioTag, Empty, FinanceSummary } from "../ui";
import { BriefingPanel } from "../BriefingPanel";
import type { BriefReport } from "../../lib/briefings";

export function TodayView(props: { state: AppState; toggleTodo: (id: string) => void; openModal: OpenModal; onAskBrief?: (report: BriefReport) => void; showToast?: (msg: string) => void }) {
  const { t: ui } = useLocale();
  const { state, toggleTodo, openModal, onAskBrief, showToast } = props;
  const today = todayStr();
  const overdue = useMemo(() => state.todo.filter((x) => x.状态 !== "已完成" && x.状态 !== "已取消" && x.截止日期 && x.截止日期 < today), [state.todo, today]);
  const todayTodos = useMemo(() => state.todo.filter((x) => x.状态 !== "已取消" && x.截止日期 === today), [state.todo, today]);
  const pendingTodos = useMemo(() => todayTodos.filter((x) => x.状态 !== "已完成"), [todayTodos]);
  const focused = useMemo(() => state.todo.filter((x) => x.focus && x.状态 !== "已完成" && x.状态 !== "已取消"), [state.todo]);
  const todayEvents = useMemo(() => state.schedule.filter((x) => x.日期 === today).sort((a, b) => a.开始时间.localeCompare(b.开始时间)), [state.schedule, today]);
  const month = monthStr();
  const { monthIncome, monthExpense } = useMemo(() => {
    let monthIncome = 0, monthExpense = 0;
    for (const txn of state.txn) {
      if ((txn.日期 || "").slice(0, 7) !== month) continue;
      if (txn.类型 === "收入") monthIncome += Number(txn.金额) || 0;
      else if (txn.类型 === "支出") monthExpense += Number(txn.金额) || 0;
    }
    return { monthIncome, monthExpense };
  }, [state.txn, month]);
  const budget = +state.settings.budget || 0;

  return (
    <section className="view">
      <div className="today-banner">
        <h2>{ui("今天，先从一件小事开始", "Start with one small thing today")}</h2>
        <div className="sub">{overdue.length} {ui("项逾期 ·", " overdue ·")} {pendingTodos.length} {ui("项今日待办 ·", " tasks today ·")} {todayEvents.length} {ui("个日程", " events")}</div>
        <div className="big-num">{overdue.length + pendingTodos.length + todayEvents.length} {ui("件事", " items")}</div>
      </div>

      <BriefingPanel state={state} openModal={openModal} onAskBrief={onAskBrief} showToast={showToast} />

      <div className="card">
        <div className="card-h"><h2><Icon name="star" size={20} />{ui("今日聚焦", "Today's focus")}</h2><span className="muted" style={{ fontSize: 12 }}>{ui("每天只挑最重要的事", "Pick the most important things for today.")}</span></div>
        {focused.length === 0 ? (
          <Empty icon="star" text={ui("还没有聚焦事项，在待办里点星标即可设为聚焦", "Star a task to add it to today's focus.")} />
        ) : (
          <div className="list">
            {focused.map((x) => (
              <div className="item" key={x.id}>
                <Checkbox done={false} onClick={() => toggleTodo(x.id)} />
                <div className="item-main">
                  <div className="item-title">{x.标题}</div>
                  <div className="item-sub">{prioTag(x.优先级)}{x.截止日期 ? <Tag cls="tag-soft">{x.截止日期}</Tag> : null}</div>
                </div>
                <button className="btn btn-sm btn-primary" onClick={() => toggleTodo(x.id)}>{ui("完成", "Done")}</button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-h"><h2><Icon name="clock" size={20} />{ui("今天要处理", "To do today")}</h2></div>
        {overdue.length === 0 && pendingTodos.length === 0 ? (
          <Empty icon="check" text={ui("没有逾期或待处理的事项，真棒！", "No overdue or pending tasks.")} />
        ) : (
          <div className="list">
            {overdue.map((x) => (
              <div className="item overdue-item" key={x.id}>
                <Checkbox done={false} onClick={() => toggleTodo(x.id)} />
                <div className="item-main">
                  <div className="item-title">{x.标题}</div>
                  <div className="item-sub"><Tag cls="tag-overdue">{ui("逾期", "Overdue")} {x.截止日期}</Tag>{prioTag(x.优先级)}</div>
                </div>
                <button className="btn btn-sm btn-primary" onClick={() => toggleTodo(x.id)}>{ui("一键处理", "Mark done")}</button>
              </div>
            ))}
            {pendingTodos.map((x) => (
              <div className="item" key={x.id}>
                <Checkbox done={false} onClick={() => toggleTodo(x.id)} />
                <div className="item-main">
                  <div className="item-title">{x.标题}</div>
                  <div className="item-sub"><Tag cls="tag-soft">{ui("今日", "Today")}</Tag>{prioTag(x.优先级)}</div>
                </div>
                <button className="btn btn-sm btn-soft" onClick={() => toggleTodo(x.id)}>{ui("完成", "Done")}</button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="section-grid">
        <div className="card">
          <div className="card-h"><h2><Icon name="cal" size={20} />{ui("今日日程", "Today's events")}</h2><button className="btn btn-sm btn-ghost" onClick={() => openModal("schedule")}>{ui("+ 添加", "+ Add")}</button></div>
          {todayEvents.length === 0 ? <Empty icon="cal" text={ui("今天暂无日程", "No events today")} /> : (
            <div className="list">
              {todayEvents.map((x) => (
                <div className="item" key={x.id}>
                  <div className="item-main">
                    <div className="item-title">{x.标题}</div>
                    <div className="item-sub"><Icon name="clock" size={14} /> {x.全天 ? ui("全天", "All day") : (x.开始时间 + (x.结束时间 ? " - " + x.结束时间 : ""))}{x.地点 ? " · " + x.地点 : ""}</div>
                  </div>
                  <button className="icon-btn" onClick={() => openModal("schedule", x.id)}><Icon name="edit" size={20} /></button>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-h"><h2><Icon name="check" size={20} />{ui("今日待办", "Today's tasks")}</h2><button className="btn btn-sm btn-ghost" onClick={() => openModal("todo")}>{ui("+ 添加", "+ Add")}</button></div>
          {todayTodos.length === 0 ? <Empty icon="check" text={ui("今天没有待办", "No tasks today")} /> : (
            <div className="list">
              {todayTodos.map((x) => (
                <div className={"item" + (x.状态 === "已完成" ? " done" : "")} key={x.id}>
                  <Checkbox done={x.状态 === "已完成"} onClick={() => toggleTodo(x.id)} />
                  <div className="item-main">
                    <div className="item-title">{x.标题}</div>
                    <div className="item-sub">{prioTag(x.优先级)}<Tag cls="tag-soft">{x.状态}</Tag></div>
                  </div>
                  <button className="icon-btn" onClick={() => openModal("todo", x.id)}><Icon name="edit" size={20} /></button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-h"><h2><Icon name="wallet" size={20} />{ui("本月收支与预算", "Monthly finances and budget")}</h2></div>
        <FinanceSummary income={monthIncome} expense={monthExpense} budget={budget} />
      </div>
    </section>
  );
}
