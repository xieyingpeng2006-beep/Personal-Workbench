import { TaskPlan, findBreakpoint } from "../../lib/taskplan";
import { Icon } from "../../lib/icons";
import { Checkbox, Tag } from "../ui";

export function PlanView(props: {
  plan: TaskPlan | null; planPath: string; planNote: string;
  togglePlanTask: (lineNo: number) => void; onReload: () => void;
  onChooseFile: () => void; selectingFile: boolean;
}) {
  const { plan, planPath, planNote, togglePlanTask, onReload, onChooseFile, selectingFile } = props;
  const choose = <button className="btn btn-soft" onClick={onChooseFile} disabled={selectingFile}><Icon name="folder" size={16} />选择任务文件</button>;
  if (!plan || plan.tasks.length === 0) {
    return <div className="card"><div className="empty"><Icon name="plan" size={30} />
      {planNote || (planPath ? "尚未加载任务文件，或文件中没有勾选任务" : "请选择包含勾选任务的 Markdown 或文本文件")}
      {choose}{planPath && <button className="btn btn-soft" onClick={onReload}>重新读取</button>}
    </div></div>;
  }
  const total = plan.tasks.length;
  const done = plan.tasks.filter((t) => t.checked).length;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const bp = findBreakpoint(plan.tasks);
  return (
    <div className="card">
      <div className="card-h"><h2><Icon name="plan" size={20} />任务计划 · 断点续做</h2></div>
      <div className="tp-toolbar">
        {choose}
        <button className="btn btn-soft" onClick={onReload}><Icon name="refresh" size={16} />重新读取</button>
        <div className="tp-path">{planPath}</div>
      </div>
      {planNote && <p role="status">{planNote}</p>}
      <div className="tp-overview">
        <div className="stat"><div className="stat-label">任务总数</div><div className="stat-value">{total}</div></div>
        <div className="stat"><div className="stat-label">已完成</div><div className="stat-value income">{done}</div></div>
        <div className="stat"><div className="stat-label">未完成</div><div className="stat-value expense">{total - done}</div></div>
        <div className="stat"><div className="stat-label">整体进度</div><div className="stat-value" style={{ color: "var(--accent)" }}>{pct}%</div></div>
      </div>
      {bp ? (
        <div className="item" style={{ marginBottom: 16, borderLeft: "3px solid var(--accent)" }}>
          <div className="item-main">
            <div className="item-sub"><Tag cls="tag">断点</Tag><Tag cls="tag-soft">{bp.section || "未分组"}</Tag></div>
            <div className="item-title" style={{ marginTop: 4 }}>{bp.text}</div>
          </div>
          <button className="btn btn-sm btn-primary" onClick={() => togglePlanTask(bp.lineNo)}>标记完成</button>
        </div>
      ) : (
        <div className="item" style={{ marginBottom: 16, borderLeft: "3px solid var(--income)" }}><div className="item-main"><div className="item-title">全部任务已完成 🎉</div></div></div>
      )}
      {plan.groups.map((g) => {
        const gDone = g.tasks.filter((t) => t.checked).length;
        const gpct = g.tasks.length ? Math.round((gDone / g.tasks.length) * 100) : 0;
        return (
          <div className="tp-phase" key={g.title}>
            <div className="tp-phase-head">
              <div className="name">{g.title || "未分组"}</div>
              <div className="cnt">{gDone}/{g.tasks.length}</div>
              <div className="pbar"><i style={{ width: gpct + "%" }} /></div>
            </div>
            {g.tasks.map((t) => {
              const isBp = bp && t.lineNo === bp.lineNo;
              return (
                <div className={"tp-task" + (t.checked ? " done" : "") + (isBp ? " breakpoint" : "")} key={t.lineNo}>
                  <Checkbox done={t.checked} onClick={() => togglePlanTask(t.lineNo)} />
                  <div className="tp-text">{t.text}</div>
                  {isBp && <span className="tp-badge-break">断点</span>}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
