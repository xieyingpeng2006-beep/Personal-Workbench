import { useSyncExternalStore } from "react";
import Database from "@tauri-apps/plugin-sql";
import { sendNotification } from "@tauri-apps/plugin-notification";
import { ensureSharedNotificationPermission } from "./notificationPermission";
export { ensureSharedNotificationPermission };
import { type AppState, addDays, fmtDate, parseDate } from "./types";
import { todoReminderStamp } from "./todoTiming";
import { normalizeDate, validTime } from "./validation";
import {
  archiveBriefReport,
  generateBriefSnapshot,
  readStoredBriefPreferences,
  type BriefPeriod,
  type BriefPreferences,
  type GeneratedBrief,
} from "./briefings";

export const CATCHUP_WINDOW_MS = 24 * 60 * 60 * 1000;

export const statuses = ["待处理", "进行中", "已暂停", "已完成", "已取消"] as const;
export const cycles = ["单次", "每天", "每周"] as const;
export const templates = ["自定义提醒", "截止事项检查", "七日回顾", "早间简报", "晚间简报"] as const;
export type Job = {
  id: string;
  title: string;
  note: string;
  date: string;
  time: string;
  source: string;
  status: (typeof statuses)[number];
  cycle?: (typeof cycles)[number];
  template?: (typeof templates)[number];
  last?: string;
  /** 规则激活时刻（创建、恢复启用或变更调度计划时更新），禁止补跑暂停期或创建前的旧槽位。 */
  activatedAt?: number;
  notify: boolean;
};
type Log = { at: number; text: string; source: string; title: string; id: string };
export type Center = { tasks: Job[]; history: Log[]; seen: Record<string, string> };
let snapshot: Center = { tasks: [], history: [], seen: {} };
let ready = false;
let generation = 0;
let inFlightTick: Promise<void> | null = null;
const briefFailLogged = new Set<string>();
const listeners = new Set<() => void>();
// Restore and clear bypass transact. Invalidate the polling fast path and bump generation
// before publishing their committed state, even when the former queue was empty.
export function replaceCenterSnapshot(center: Center) {
  generation++;
  ready = false;
  briefFailLogged.clear();
  publish(structuredClone(center), next => { snapshot = next; });
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export const useCenter = () => useSyncExternalStore(subscribe, () => snapshot);
export function publish<T>(data: T, update: (v: T) => void) {
  update(data);
  listeners.forEach((f) => f());
}
let queue = Promise.resolve();
export function transact(fn: (draft: Center) => void) {
  const startGen = generation;
  const task = queue.then(async () => {
    const db = Database.get("sqlite:workbench.db");
    const [row] = await db.select<{ revision: number; payload: string }[]>(
      "SELECT revision,payload FROM task_center WHERE id=1",
    );
    if (!row) throw Error("任务库未就绪");
    if (startGen !== generation) return;
    const draft: Center = JSON.parse(row.payload);
    fn(draft);
    draft.history = draft.history.slice(0, 500);
    const payload = JSON.stringify(draft);
    if (payload !== row.payload) {
      const result = await db.execute(
        "UPDATE task_center SET payload=$1, revision=revision+1 WHERE id=1 AND revision=$2",
        [payload, row.revision],
      );
      if (!result.rowsAffected) throw Error("任务已在另一窗口修改，请刷新");
    }
    if (startGen !== generation) return;
    ready = true;
    if (JSON.stringify(snapshot) !== payload)
      publish(draft, (v) => {
        snapshot = v;
      });
  });
  queue = task.catch(() => {
    ready = false;
  });
  return task;
}
function fmtClock(date: Date): string {
  return `${fmtDate(date)} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function latestSlot(job: Job, now: Date) {
  if (!job.cycle || job.status !== "待处理") return "";
  const today = fmtDate(now);
  let date = job.date;
  if (job.cycle !== "单次") {
    date = today;
    if (job.cycle === "每周") date = addDays(today, -((now.getDay() - parseDate(job.date).getDay() + 7) % 7));
    if (new Date(date + "T" + job.time) > now) date = addDays(date, job.cycle === "每天" ? -1 : -7);
  }
  const key = date + "T" + job.time;
  const slotMs = new Date(key).getTime();
  const nowMs = now.getTime();
  if (!Number.isFinite(slotMs)) return "";
  if (date < job.date || slotMs > nowMs || key <= (job.last ?? "")) return "";
  // 24 小时补跑过期窗口：超出窗口的历史槽位不再补跑。
  if (slotMs < nowMs - CATCHUP_WINDOW_MS) return "";
  // 激活时间门控：创建、恢复或改时间之前的暂停期槽位不再补跑。
  if (typeof job.activatedAt === "number" && Number.isFinite(job.activatedAt) && slotMs < job.activatedAt) return "";
  return key;
}
/**
 * 普通任务的单次提醒时刻。普通任务不进入定时任务的补跑/自动完成流程，
 * 只在应用运行或托盘驻留期间到点提醒一次；完全退出后不会独立触发。
 */
export function plainTaskDue(job: Job, now: Date): string {
  if (job.cycle || (job.status !== "待处理" && job.status !== "进行中") || !job.notify || !job.date || !validTime(job.time)) return "";
  const key = job.date + "T" + job.time;
  const slotMs = new Date(key).getTime();
  const nowMs = now.getTime();
  if (!Number.isFinite(slotMs) || slotMs > nowMs || slotMs < nowMs - CATCHUP_WINDOW_MS) return "";
  if (typeof job.activatedAt === "number" && Number.isFinite(job.activatedAt) && slotMs < job.activatedAt) return "";
  return job.last === key ? "" : key;
}
export function record(data: Center, job: Pick<Job, "id" | "source" | "title">, text: string) {
  data.history.unshift({ at: Date.now(), text, source: job.source, title: job.title, id: job.id });
}

export function buildBriefDraftForJob(
  job: Job,
  state: AppState,
  tasks: readonly Job[],
  now: Date,
  slot?: string,
): GeneratedBrief | null {
  if (job.template !== "早间简报" && job.template !== "晚间简报") return null;
  const period: BriefPeriod = job.template === "晚间简报" ? "evening" : "morning";
  const today = fmtDate(now);
  const targetDay = slot ? slot.slice(0, 10) : today;
  const isCatchUp = !!(slot && targetDay !== today);
  const prefs = readStoredBriefPreferences();
  const pendingList = Array.from(approvals, ([id, a]) => ({ id, title: a.title }));
  return generateBriefSnapshot(
    state,
    targetDay,
    period,
    prefs,
    pendingList,
    tasks,
    isCatchUp ? { catchUpGeneratedAt: fmtClock(now) } : undefined,
  );
}

export function runJob(
  data: Center,
  job: Job,
  state: AppState,
  now: Date,
  slot?: string,
  precomputedBrief?: GeneratedBrief | null,
) {
  const today = fmtDate(now);
  const targetDay = slot ? slot.slice(0, 10) : today;
  let result = job.note || job.title;
  if (job.template === "截止事项检查") {
    const rows = state.todo.filter(
      (t) => t.状态 !== "已完成" && t.状态 !== "已取消" && t.截止日期 && t.截止日期 <= addDays(targetDay, 2),
    );
    result =
      "逾期或两天内到期 " +
      rows.length +
      " 项 " +
      rows
        .slice(0, 12)
        .map((t) => t.标题)
        .join("、")
        .slice(0, 450);
  }
  if (job.template === "七日回顾") {
    const inWeek = (d: string) => d >= addDays(targetDay, -6) && d <= targetDay;
    result =
      "近七天日程 " +
      state.schedule.filter((x) => inWeek(x.日期)).length +
      " 项，截止日在近七天的已完成待办 " +
      state.todo.filter((x) => inWeek(x.截止日期) && x.状态 === "已完成").length +
      " 项";
  }
  if (job.template === "早间简报" || job.template === "晚间简报") {
    const draft = precomputedBrief ?? buildBriefDraftForJob(job, state, data.tasks, now, slot);
    if (draft) {
      result = draft.content.replace(/\n/g, " · ").slice(0, 450);
    }
  }
  if (slot) {
    job.last = slot;
    if (job.cycle === "单次") job.status = "已完成";
  }
  record(data, job, (slot ? slot.replace("T", " ") : "手动运行") + " · " + result);
}
export function saveJob(job: Job, original?: Job, now = new Date()) {
  if (
    !job.title.trim() ||
    job.title.length > 120 ||
    (job.date && normalizeDate(job.date) !== job.date) ||
    ((job.cycle || job.notify) && (!job.date || !validTime(job.time)))
  )
    throw Error("请检查任务名称、日期和时间");
  return transact((data) => {
    const old = data.tasks.find((t) => t.id === job.id);
    if (JSON.stringify(old) !== JSON.stringify(original)) throw Error("任务状态已变化，请重新打开");
    const changed = old && (old.time !== job.time || old.date !== job.date || old.cycle !== job.cycle || old.template !== job.template);
    const nextStatus = changed && job.cycle && job.status !== "已暂停" && job.status !== "待处理" ? ("待处理" as const) : job.status;
    // 仅修改标题/备注等不改变调度计划的字段时保留原激活门控；旧数据可能没有
    // activatedAt，这时也不能把「未改时间的编辑」误判为新建过去任务而拒绝。
    const keepActivation = !!(
      old &&
      old.status === "待处理" &&
      nextStatus === "待处理" &&
      !changed
    );
    const startOfMinute = Math.floor(now.getTime()/60000)*60000;
    if (job.cycle === "单次" && nextStatus === "待处理" && !keepActivation &&
        new Date(job.date+"T"+job.time).getTime() < startOfMinute) {
      throw Error("单次任务的时间已过，请选择当前或之后的时间");
    }
    const item: Job = {
      ...job,
      last: changed ? undefined : job.last,
      status: nextStatus,
      activatedAt: job.cycle
        ? (keepActivation ? old!.activatedAt : (nextStatus === "待处理" ? (job.cycle === "单次" ? startOfMinute : now.getTime()) : old?.activatedAt))
        : (job.notify && (!old || old.time !== job.time || old.date !== job.date || !old.notify) ? startOfMinute : old?.activatedAt),
    };
    data.tasks = [item, ...data.tasks.filter((t) => t.id !== item.id)];
    record(data, item, (old ? "更新" : "创建") + " · " + item.status);
  });
}
export async function sendAlert() {
  if (!(await ensureSharedNotificationPermission())) throw Error("未授权系统通知");
  sendNotification({ title: "时弦 · 任务提醒", body: "有新的到期事项，请打开任务中心查看。" });
}
export function dueItems(state: AppState, now: Date) {
  return state.todo.flatMap((t) => {
    if (
      !t.timing ||
      t.timing.advance === null ||
      !t.截止日期 ||
      ["已完成", "已取消"].includes(t.状态)
    )
      return [];
    const reminderStamp = todoReminderStamp(t.截止日期, t.timing);
    if (!reminderStamp) return [];
    const trigger = new Date(reminderStamp).getTime() - t.timing.advance * 60000;
    return trigger <= now.getTime() ? [{ id: t.id, key: reminderStamp + "/" + t.timing.advance, title: t.标题 }] : [];
  });
}

async function loadCenterSnapshot() {
  const db = Database.get("sqlite:workbench.db");
  const [row] = await db.select<{ revision: number; payload: string }[]>(
    "SELECT revision,payload FROM task_center WHERE id=1",
  );
  if (!row) throw Error("任务库未就绪");
  return { center: JSON.parse(row.payload) as Center, revision: row.revision };
}

export async function runJobManually(job: Job, state: AppState, now = new Date()): Promise<void> {
  let briefDraft: GeneratedBrief | null = null;
  if (job.template === "早间简报" || job.template === "晚间简报") {
    const { center: currentCenter, revision } = await loadCenterSnapshot();
    const target = currentCenter.tasks.find((t) => t.id === job.id);
    if (!target || JSON.stringify(target) !== JSON.stringify(job)) throw Error("任务状态已变化，请刷新");
    briefDraft = buildBriefDraftForJob(target, state, currentCenter.tasks, now);
    if (briefDraft) {
      await archiveBriefReport(briefDraft, "task_manual", now.getTime(), revision);
    }
  }
  await transact((d) => {
    const found = d.tasks.find((t) => t.id === job.id);
    if (!found || JSON.stringify(found) !== JSON.stringify(job)) throw Error("任务状态已变化，请刷新");
    runJob(d, found, state, now, undefined, briefDraft);
  });
}

async function runTick(state: AppState, now: Date) {
  const startGen = generation;
  const due = dueItems(state, now);
  if (
    ready &&
    !snapshot.tasks.some((t) => latestSlot(t, now)) &&
    !snapshot.tasks.some((t) => plainTaskDue(t, now)) &&
    !due.some((x) => snapshot.seen["todo:" + x.id] !== x.key) &&
    Object.keys(snapshot.seen).length === due.length
  )
    return;

  // 对简报定时任务：先等待归档落库成功后再在事务中推进 job.last；失败保留未运行以便后续重试。
  const briefArchiveOk = new Map<string, GeneratedBrief>();
  const briefArchiveFailed = new Map<string, string>();
  const { center: preCenter, revision } = await loadCenterSnapshot();
  if (startGen !== generation) return;
  for (const job of preCenter.tasks) {
    const slot = latestSlot(job, now);
    if (!slot) continue;
    if (job.template === "早间简报" || job.template === "晚间简报") {
      const draft = buildBriefDraftForJob(job, state, preCenter.tasks, now, slot);
      if (draft) {
        try {
          await archiveBriefReport(draft, "scheduled", now.getTime(), revision);
          if (startGen !== generation) return;
          briefArchiveOk.set(`${job.id}|${slot}`, draft);
          briefFailLogged.delete(`${job.id}|${slot}`);
        } catch (err) {
          briefArchiveFailed.set(`${job.id}|${slot}`, String(err));
        }
      }
    }
  }
  if (startGen !== generation) return;

  let notify = false;
  await transact((data) => {
    for (const job of data.tasks) {
      const slot = latestSlot(job, now);
      if (!slot) {
        const key = plainTaskDue(job, now);
        if (key) {
          job.last = key;
          record(data, job, key.replace("T", " ") + " · 提醒 " + job.title);
          notify ||= job.notify;
        }
        continue;
      }
      if (job.template === "早间简报" || job.template === "晚间简报") {
        const key = `${job.id}|${slot}`;
        if (briefArchiveFailed.has(key)) {
          // 同一槽位连续归档失败只记录一次日志，防止 15 秒轮询刷爆 500 条历史上限。
          if (!briefFailLogged.has(key)) {
            briefFailLogged.add(key);
            record(data, job, `${slot.replace("T", " ")} · 简报归档失败（待重试）：${briefArchiveFailed.get(key)}`);
          }
          continue;
        }
        const archivedDraft = briefArchiveOk.get(key);
        if (!archivedDraft) continue;
        runJob(data, job, state, now, slot, archivedDraft);
        notify ||= job.notify;
      } else {
        runJob(data, job, state, now, slot);
        notify ||= job.notify;
      }
    }
    const seen: Record<string, string> = {};
    for (const t of due) {
      const id = "todo:" + t.id;
      seen[id] = t.key;
      if (data.seen[id] === t.key) continue;
      notify = true;
      record(data, { ...t, source: "待办提醒" }, "提醒基准 " + t.key.split("/")[0].replace("T", " "));
    }
    data.seen = seen;
  });
  if (notify && startGen === generation)
    await sendAlert().catch((err) =>
      transact((d) => record(d, { id: "notification", title: "系统通知未送达", source: "系统" }, String(err))),
    );
}

export function tick(state: AppState, now = new Date()): Promise<void> {
  if (inFlightTick) return inFlightTick;
  const run = runTick(state, now).finally(() => {
    if (inFlightTick === run) inFlightTick = null;
  });
  inFlightTick = run;
  return run;
}
export function parseJob(text: string, now = new Date()): Job | undefined {
  const match = text
    .trim()
    .match(
      /^(?:请)?(?:帮我)?(?:创建定时任务[：: ]*)?(每天|每日|每周[一二三四五六日天]?|今天|明天|\d{4}-\d\d-\d\d)\s*(上午|下午|晚上)?(\d{1,2})(?:[:：](\d\d)|点(半|\d{1,2}分?)?)\s*(?:提醒我|提醒|执行)\s*[：:]?\s*(.{1,120})$/u,
    );
  if (!match) return;
  const [, when, period, h, m, minutes, title] = match;
  const hour = Number(h) + ((period === "下午" || period === "晚上") && +h < 12 ? 12 : 0);
  const time =
    String(hour).padStart(2, "0") +
    ":" +
    (m ?? (minutes === "半" ? "30" : (minutes ?? "0").replace("分", "").padStart(2, "0")));
  if (!validTime(time)) return;
  let date = fmtDate(now);
  if (/^\d/.test(when)) {
    try {
      date = normalizeDate(when);
    } catch {
      return;
    }
  }
  if (when === "明天") date = addDays(date, 1);
  const cycle = when.startsWith("每周") ? "每周" : when.startsWith("每") ? "每天" : "单次";
  if (cycle === "每周" && when.length === 3)
    date = addDays(date, ("日一二三四五六天".indexOf(when[2]) - now.getDay() + 7) % 7);
  if (cycle !== "单次" && new Date(date + "T" + time) < now) date = addDays(date, cycle === "每天" ? 1 : 7);
  return {
    id: crypto.randomUUID(),
    title,
    source: "助手",
    date,
    time,
    cycle,
    template: templates.find((t) => t === title) ?? "自定义提醒",
    note: "",
    notify: true,
    status: "待处理",
  };
}
type Approval = {
  title: string;
  previews: string[];
  approve: () => Promise<void>;
  cancel: () => void;
  busy: boolean;
};
let approvals = new Map<string, Approval>();
export function registerApproval(id: string, value: Approval) {
  const set = (map: Map<string, Approval>) =>
    publish(map, (m) => {
      approvals = m;
    });
  set(new Map(approvals).set(id, value));
  return () => {
    if (approvals.get(id) === value) {
      const next = new Map(approvals);
      next.delete(id);
      set(next);
    }
  };
}
export function useApprovals() {
  return useSyncExternalStore(subscribe, () => approvals);
}

export type TaskCommand = { kind: "创建" | "暂停" | "恢复" | "删除" | "立即运行"; job: Job };
export function resolveTask(text: string, tasks: Job[], now = new Date()): TaskCommand | string | undefined {
  const job = parseJob(text, now);
  if (job) return { kind: "创建", job };
  const scheduled = tasks.filter((j) => j.cycle);
  if (/^(?:查看|列出|查询)?(?:我的)?定时任务(?:列表|有哪些)?[？?]?$/.test(text)) {
    return scheduled.length
      ? scheduled.map((j) => [j.title, j.date, j.time, j.cycle, j.status].join(" · ")).join("\n")
      : "当前没有定时任务。可以说“每天 09:00 提醒我整理资料”。";
  }
  const m = text.trim().match(/^(?:请)?(?:帮我)?(暂停|恢复|删除|立即运行)定时任务[：: ]*「?([^」]+)」?$/);
  if (!m) return;
  const found = scheduled.filter((j) => j.title === m[2].trim());
  if (found.length !== 1) return found.length ? "同名任务有多条，请到任务中心选择。" : "未找到该名称的定时任务。";
  if (m[1] === "恢复" && found[0].status !== "已暂停") return "只能恢复已暂停的定时任务。";
  if (m[1] === "暂停" && found[0].status !== "待处理") return "只有启用中的定时任务可以暂停。";
  return { kind: m[1] as TaskCommand["kind"], job: found[0] };
}
export function taskCommand(text: string) {
  return resolveTask(text, snapshot.tasks);
}
export async function syncBriefJobs(prefs: BriefPreferences, now = new Date()): Promise<void> {
  const today = fmtDate(now);
  await transact((data) => {
    const upsertBriefJob = (period: BriefPeriod, enabled: boolean, time: string) => {
      const id = period === "morning" ? "brief-schedule-morning" : "brief-schedule-evening";
      const template = period === "morning" ? ("早间简报" as const) : ("晚间简报" as const);
      const existing = data.tasks.find((t) => t.id === id);
      if (!enabled) {
        if (existing && existing.status !== "已暂停") {
          existing.status = "已暂停";
          record(data, existing, "简报设置暂停定时归档");
        }
        return;
      }
      const keepActivation = !!(
        existing &&
        existing.status === "待处理" &&
        existing.time === time &&
        typeof existing.activatedAt === "number"
      );
      const nextJob: Job = {
        id,
        title: template,
        note: "自动生成并归档今日" + template,
        source: "简报",
        date: existing?.date || today,
        time,
        cycle: "每天",
        template,
        notify: true,
        status: "待处理",
        last: existing && existing.time === time ? existing.last : undefined,
        activatedAt: keepActivation ? existing!.activatedAt : now.getTime(),
      };
      data.tasks = [nextJob, ...data.tasks.filter((t) => t.id !== id)];
      record(data, nextJob, existing ? `更新定时时间 ${time}` : `启用定时简报 ${time}`);
    };
    upsertBriefJob("morning", prefs.autoMorning, prefs.morningTime);
    upsertBriefJob("evening", prefs.autoEvening, prefs.eveningTime);
  });
}

export async function applyTaskCommand(command: TaskCommand, state: AppState) {
  const { kind, job } = command;
  if (kind === "创建") await saveJob(job);
  else if (kind === "恢复" || kind === "暂停")
    await saveJob({ ...job, status: kind === "暂停" ? "已暂停" : "待处理" }, job);
  else if (kind === "立即运行")
    await runJobManually(job, state, new Date());
  else
    await transact((d) => {
      const target = d.tasks.find((t) => t.id === job.id);
      if (!target || JSON.stringify(target) !== JSON.stringify(job)) throw Error("任务已变化，请重新选择");
      d.tasks = d.tasks.filter((t) => t !== target);
      record(d, target, "助手确认删除");
    });
  return "已" + kind + "定时任务 · " + job.title + "，可在任务中心查看记录。";
}
