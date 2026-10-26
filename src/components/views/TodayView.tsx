import { useMemo } from "react";
import { AppState, todayStr, monthStr } from "../../lib/types";
import { Icon } from "../../lib/icons";
import type { OpenModal } from "../../lib/constants";
import { Checkbox, Tag, prioTag, Empty, FinanceSummary } from "../ui";

export function TodayView(props: { state: AppState; toggleTodo: (id: string) => void; openModal: OpenModal }) {
  const { state, toggleTodo, openModal } = props;
  const today = todayStr();
  const overdue = useMemo(() => state.todo.filter((x) => x.状态 !== "已完成" && x.状态 !== "已取消" && x.截止日期 && x.截止日期 < today), [state.todo, today]);
  const todayTodos = useMemo(() => state.todo.filter((x) => x.状态 !== "已取消" && x.截止日期 === today), [state.todo, today]);
  const pendingTodos = useMemo(() => todayTodos.filter((x) => x.状态 !== "已完成"), [todayTodos]);
  const focused = useMemo(() => state.todo.filter((x) => x.focus && x.状态 !== "已完成" && x.状态 !== "已取消"), [state.todo]);
  const todayEvents = useMemo(() => state.schedule.filter((x) => x.日期 === today).sort((a, b) => a.开始时间.localeCompare(b.开始时间)), [state.schedule, today]);
  const month = monthStr();
  const mTxns = useMemo(() => state.txn.filter((x) => (x.日期 || "").slice(0, 7) === month), [state.txn, month]);
  const monthIncome = mTxns.filter((x) => x.类型 === "收入").reduce((s, x) => s + (+x.金额 || 0), 0);
  const monthExpense = mTxns.filter((x) => x.类型 === "支出").reduce((s, x) => s + (+x.金额 || 0), 0);
  const budget = +state.settings.budget || 0;
  const budgetPct = budget > 0 ? Math.min(100, Math.round((monthExpense / budget) * 100)) : 0;

  return (
    <section className="view">
      <div className="today-banner">
        <h2>今天，先从一件小事开始</h2>
        <div className="sub">{overdue.length} 项逾期 · {pendingTodos.length} 项今日待办 · {todayEvents.length} 个日程</div>
        <div className="big-num">{overdue.length + pendingTodos.length + todayEvents.length} 件事</div>
      </div>

      <div className="card">
        <div className="card-h"><h2><Icon name="star" size={20} />今日聚焦</h2><span className="muted" style={{ fontSize: 12 }}>每天只挑最重要的事</span></div>
        {focused.length === 0 ? (
          <Empty icon="star" text="还没有聚焦事项，在待办里点星标即可设为聚焦" />
        ) : (
          <div className="list">
            {focused.map((x) => (
              <div className="item" key={x.id}>
                <Checkbox done={false} onClick={() => toggleTodo(x.id)} />
                <div className="item-main">
                  <div className="item-title">{x.标题}</div>
                  <div className="item-sub">{prioTag(x.优先级)}{x.截止日期 ? <Tag cls="tag-soft">{x.截止日期}</Tag> : null}</div>
                </div>
                <button className="btn btn-sm btn-primary" onClick={() => toggleTodo(x.id)}>完成</button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-h"><h2><Icon name="clock" size={20} />今天要处理</h2></div>
        {overdue.length === 0 && pendingTodos.length === 0 ? (
          <Empty icon="check" text="没有逾期或待处理的事项，真棒！" />
        ) : (
          <div className="list">
            {overdue.map((x) => (
              <div className="item overdue-item" key={x.id}>
                <Checkbox done={false} onClick={() => toggleTodo(x.id)} />
                <div className="item-main">
                  <div className="item-title">{x.标题}</div>
                  <div className="item-sub"><Tag cls="tag-overdue">逾期 {x.截止日期}</Tag>{prioTag(x.优先级)}</div>
                </div>
                <button className="btn btn-sm btn-primary" onClick={() => toggleTodo(x.id)}>一键处理</button>
              </div>
            ))}
            {pendingTodos.map((x) => (
              <div className="item" key={x.id}>
                <Checkbox done={false} onClick={() => toggleTodo(x.id)} />
                <div className="item-main">
                  <div className="item-title">{x.标题}</div>
                  <div className="item-sub"><Tag cls="tag-soft">今日</Tag>{prioTag(x.优先级)}</div>
                </div>
                <button className="btn btn-sm btn-soft" onClick={() => toggleTodo(x.id)}>完成</button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="section-grid">
        <div className="card">
          <div className="card-h"><h2><Icon name="cal" size={20} />今日日程</h2><button className="btn btn-sm btn-ghost" onClick={() => openModal("schedule")}>+ 添加</button></div>
          {todayEvents.length === 0 ? <Empty icon="cal" text="今天暂无日程" /> : (
            <div className="list">
              {todayEvents.map((x) => (
                <div className="item" key={x.id}>
                  <div className="item-main">
                    <div className="item-title">{x.标题}</div>
                    <div className="item-sub"><Icon name="clock" size={14} /> {x.全天 ? "全天" : (x.开始时间 + (x.结束时间 ? " - " + x.结束时间 : ""))}{x.地点 ? " · " + x.地点 : ""}</div>
                  </div>
                  <button className="icon-btn" onClick={() => openModal("schedule", x.id)}><Icon name="edit" size={20} /></button>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-h"><h2><Icon name="check" size={20} />今日待办</h2><button className="btn btn-sm btn-ghost" onClick={() => openModal("todo")}>+ 添加</button></div>
          {todayTodos.length === 0 ? <Empty icon="check" text="今天没有待办" /> : (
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
        <div className="card-h"><h2><Icon name="wallet" size={20} />本月收支与预算</h2></div>
        <FinanceSummary income={monthIncome} expense={monthExpense} budget={budget} pct={budgetPct} />
      </div>
    </section>
  );
}
