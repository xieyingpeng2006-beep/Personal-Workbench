import { useEffect, useRef, useState, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { type AppState, todayStr } from "../../lib/types";
import {
  type Job,
  cycles,
  templates,
  statuses,
  record,
  runJobManually,
  saveJob,
  tick,
  transact,
  useCenter,
  useApprovals,
} from "../../lib/taskCenter";
import { listAgentActions, type AgentAction } from "../../lib/db";
import { Icon } from "../../lib/icons";
import "../../styles/tasks.css";

export function useTaskTimer(state: AppState, initializing: boolean, toast: (message: string) => void) {
  const stateRef = useRef(state);
  const toastRef = useRef(toast);
  stateRef.current = state;
  toastRef.current = toast;
  useEffect(() => {
    if (initializing) return;
    let active = true,
      warned = false;
    const check = () => {
      if (!active) return;
      void tick(stateRef.current)
        .then(() => {
          warned = false;
        })
        .catch((e) => {
          if (active && !warned) toastRef.current("任务检查失败 · " + String(e));
          warned = true;
        });
    };
    check();
    const timer = window.setInterval(check, 15000);
    window.addEventListener("focus", check);
    const off = listen("task-tick", check).catch(() => undefined);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      void off.then((f) => f?.());
    };
  }, [initializing]);
}
const tabs = ["我的任务", "定时任务", "待确认", "执行记录", "文件计划"];
export function TaskCenter({ state, children }: { state: AppState; children: ReactNode }) {
  const data = useCenter(),
    approvals = useApprovals();
  const [tab, select] = useState(0),
    [filter, setFilter] = useState("全部"),
    [error, setError] = useState("");
  const [draft, edit] = useState<Job>(),
    [original, setOriginal] = useState<Job>();
  const [actions, setActions] = useState<AgentAction[]>([]),
    [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const jobs = data.tasks.filter((t) => !!t.cycle === (tab === 1));
  const rows = jobs.filter(
    (t) => (filter === "全部" || t.status === filter) && (t.title + " " + t.note).includes(query),
  );
  useEffect(() => {
    if (tab !== 3) return;
    let active = true;
    void listAgentActions()
      .then((v) => {
        if (active) setActions(v);
      })
      .catch(() => {
        if (active) setError("助手操作记录暂不可用");
      });
    return () => {
      active = false;
    };
  }, [tab]);
  const history = [
    ...data.history,
    ...actions.map((a) => ({
      id: a.id,
      at: a.created_at,
      title: a.preview,
      source: "助手操作",
      text: a.status === "undone" ? "已撤销" : "已执行",
    })),
  ]
    .sort((a, b) => b.at - a.at)
    .filter((e) => (e.title + e.text + e.source).includes(query));
  const submit = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
      edit(undefined);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  const open = (job?: Job) => {
    setOriginal(job);
    edit(
      job ?? {
        id: crypto.randomUUID(),
        title: "",
        note: "",
        source: "手动",
        status: "待处理",
        notify: tab === 1,
        time: "09:00",
        date: todayStr(),
        ...(tab === 1 ? { cycle: "每天", template: "自定义提醒" } : {}),
      },
    );
  };
  const set = (patch: Partial<Job>) => {
    if (draft) edit({ ...draft, ...patch });
  };
  const change = (job: Job, op: "run" | "remove") =>
    submit(() =>
      op === "run"
        ? runJobManually(job, state, new Date())
        : transact((d) => {
            const found = d.tasks.find((t) => t.id === job.id);
            if (!found || JSON.stringify(found) !== JSON.stringify(job)) throw Error("任务状态已变化，请刷新");
            d.tasks = d.tasks.filter((t) => t !== found);
            record(d, found, "已删除");
          }),
    );
  return (
    <div className="task-center">
      <div className="tc-tabs" role="group" aria-label="任务中心">
        {tabs.map((label, i) => (
          <button
            key={label}
            className={"btn " + (i === tab ? "btn-primary" : "btn-ghost")}
            disabled={busy}
            aria-pressed={i === tab}
            onClick={() => {
              select(i);
              edit(undefined);
              setQuery("");
              setFilter("全部");
              setError("");
            }}
          >
            {label}
            {i === 2 && approvals.size > 0 ? " " + approvals.size : ""}
          </button>
        ))}
      </div>
      {error && (
        <div role="alert" className="tc-error">
          {error}
        </div>
      )}
      {tab === 4 ? (
        children
      ) : (
        <section className="card">
          <div className="tc-row">
            <h2>
              <Icon name={tab === 1 ? "clock" : "plan"} size={20} />
              {tabs[tab]}
            </h2>
            {tab !== 2 && (
              <input
                aria-label="筛选任务记录"
                placeholder="搜索"
                className="input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
            {tab < 2 && (
              <>
                <select
                  aria-label="状态"
                  className="select"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  {["全部", ...statuses]
                    .filter((x) => tab === 0 || !["进行中", "已取消"].includes(x))
                    .map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                </select>
                <button
                  className="btn btn-primary"
                  aria-label={tab ? "新建定时任务" : "新建任务"}
                  disabled={!!draft || busy}
                  onClick={() => open()}
                >
                  ＋ {tab ? "新建定时任务" : "新建任务"}
                </button>
              </>
            )}
          </div>
          {tab === 1 && (
            <p className="muted">
              按本机时间运行。仅在应用运行或托盘驻留期间检查；重启后只补最近 24 小时内最近一次，完全退出后不会独立触发。也可在助手中输入“每天 09:00
              提醒我整理资料”或“暂停定时任务 整理资料”。
            </p>
          )}
          {tab === 0 && (
            <p className="muted">
              普通任务可设置单次提醒时间；提醒同样依赖应用运行或托盘驻留，完全退出后不会独立触发。需要定时重复或跨重启补跑，可编辑任务后转为定时任务。
            </p>
          )}
          {draft && (
            <form
              className="tc-form"
              onSubmit={(e) => {
                e.preventDefault();
                void submit(() => saveJob(draft, original));
              }}
            >
              <label>
                名称
                <input
                  required
                  maxLength={120}
                  className="input"
                  value={draft.title}
                  onChange={(e) => set({ title: e.target.value })}
                />
              </label>
              <label>
                {draft.cycle ? "起始日期" : "截止日期"}
                <input
                  className="input"
                  type="date"
                  required={!!draft.cycle}
                  value={draft.date}
                  onChange={(e) => set({ date: e.target.value })}
                />
              </label>
              <label>
                {draft.cycle ? "执行时间" : "提醒时间"}
                <input
                  required={!!draft.cycle || draft.notify}
                  type="time"
                  className="input"
                  value={draft.time}
                  onChange={(e) => set({ time: e.target.value })}
                />
              </label>
              {draft.cycle ? (
                <>
                  <label>
                    频率
                    <select
                      className="select"
                      value={draft.cycle}
                      onChange={(e) => set({ cycle: e.target.value as Job["cycle"] })}
                    >
                      {cycles.map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    运行内容
                    <select
                      className="select"
                      value={draft.template}
                      onChange={(e) => set({ template: e.target.value as Job["template"] })}
                    >
                      {templates.map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                </>
              ) : (
                <label>
                  任务状态
                  <select
                    className="select"
                    value={draft.status}
                    onChange={(e) => set({ status: e.target.value as Job["status"] })}
                  >
                    {statuses.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                <span>
                  <input
                    type="checkbox"
                    checked={draft.notify}
                    onChange={(e) => set({ notify: e.target.checked })}
                  />{" "}
                  到点系统通知
                </span>
              </label>
              <label className="tc-wide">
                备注或提醒正文
                <input
                  maxLength={500}
                  className="input"
                  value={draft.note}
                  onChange={(e) => set({ note: e.target.value })}
                />
              </label>
              <div className="tc-row tc-wide">
                <button className="btn btn-primary" disabled={busy}>
                  保存
                </button>
                <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => edit(undefined)}>
                  取消
                </button>
                {!draft.cycle && (
                  <button type="button" className="btn btn-soft" disabled={busy} onClick={() => set({ cycle: "单次", notify: true, status: "待处理", template: draft.template ?? "自定义提醒" })}>
                    转为定时任务
                  </button>
                )}
              </div>
            </form>
          )}
          {tab < 2 &&
            rows.map((j) => (
              <div key={j.id} className="tc-row tc-item">
                <div className="tc-body">
                  <strong>{j.title}</strong>
                  <div className="muted">
                    {[j.source, j.date, j.time, j.cycle, j.cycle && j.template, j.notify ? "到点通知" : "", j.status]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                  {j.note}
                </div>
                {j.cycle && (
                  <button
                    className="btn btn-soft btn-sm"
                    disabled={busy || !!draft}
                    onClick={() => void change(j, "run")}
                  >
                    立即运行
                  </button>
                )}
                {(!j.cycle || j.status !== "已完成") && (
                  <button
                    className="btn btn-soft btn-sm"
                    disabled={busy || !!draft}
                    onClick={() =>
                      void submit(() =>
                        saveJob(
                          {
                            ...j,
                            status: j.cycle
                              ? j.status === "已暂停"
                                ? "待处理"
                                : "已暂停"
                              : j.status === "已完成"
                                ? "待处理"
                                : "已完成",
                          },
                          j,
                        ),
                      )
                    }
                  >
                    {j.cycle ? (j.status === "已暂停" ? "恢复" : "暂停") : j.status === "已完成" ? "重开" : "完成"}
                  </button>
                )}
                <button className="btn btn-ghost btn-sm" disabled={busy || !!draft} onClick={() => open(j)}>
                  编辑
                </button>
                <button
                  className="btn btn-ghost btn-sm"
                  disabled={busy || !!draft}
                  onClick={() => {
                    if (window.confirm("删除任务「" + j.title + "」？")) void change(j, "remove");
                  }}
                >
                  删除
                </button>
              </div>
            ))}
          {tab === 2 &&
            Array.from(approvals, ([id, a]) => (
              <div key={id} className="tc-row tc-item">
                <div className="tc-body">
                  <strong>{a.title}</strong>
                  {a.previews.map((p, i) => (
                    <p key={i}>{p}</p>
                  ))}
                </div>
                <button
                  className="btn btn-primary"
                  disabled={busy || a.busy}
                  onClick={() => void submit(a.approve)}
                >
                  确认执行
                </button>
                <button className="btn btn-ghost" disabled={busy || a.busy} onClick={a.cancel}>
                  拒绝
                </button>
              </div>
            ))}
          {tab === 3 &&
            history.map((log, i) => (
              <div key={i} className="tc-item">
                <div className="muted">
                  {new Date(log.at).toLocaleString()} · {log.source}
                </div>
                <strong>{log.title}</strong>
                <div>{log.text}</div>
              </div>
            ))}
          {!(tab === 2 ? approvals.size : tab === 3 ? history.length : rows.length) && !draft && (
            <div className="empty">
              {tab === 2
                ? "当前打开的助手会话没有待确认操作"
                : query || filter !== "全部"
                  ? "没有匹配结果"
                  : tab === 3
                    ? "暂无执行记录"
                    : "尚未创建任务"}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
