import { useEffect, useRef, useState } from "react";
import { classifyCalendarConnectionError, reportCalendarConnection } from "../lib/calendarConnection";
import { toScheduleDraftFromTodo } from "../lib/todoTiming";
import { RequestScope } from "../lib/requests";
import { Icon } from "../lib/icons";
import { isMacOS } from "../lib/platform";
import { type AppState, type ScheduleDraft, todayStr, addDays } from "../lib/types";
import { validTime } from "../lib/validation";
import { useCalendarWeather, WEATHER_CITIES } from "../lib/calendarWeather";

type Calendar = { id: string; name: string; readonly?: boolean };
export type Appointment = {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  removable: boolean;
  version: string;
};
type Forecast = {
  city: string;
  region: string;
  daily: {
    time: string[];
    weather_code: number[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_probability_max: number[];
  };
};
type LocalCalendarCandidate = { allDay: boolean; key: string; title: string; start: string; duration: number; source: "日程" | "待办" };
const COPY_LINKS_KEY = "wb_system_calendar_copy_links_v1";
function clockMinutes(value?: string): number | null {
  const match = /^(\d{2}):(\d{2})/.exec(value ?? "");
  if (!match) return null;
  const hours = Number(match[1]), minutes = Number(match[2]);
  return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : null;
}
function clockDuration(start: string, end: string | undefined, fallback: number): number {
  const from = clockMinutes(start), to = clockMinutes(end);
  if (from === null || to === null) return fallback;
  // 工作台日程与 24h 时间轴把“结束时间 <= 开始时间”视作跨夜：相等即 24 小时。
  if (from === to) return 1440;
  return Math.max(1, Math.min(1440, to > from ? to - from : 1440 - from + to));
}
export function localCalendarCandidates(state: AppState | undefined, date: string): LocalCalendarCandidate[] {
  if (!state) return [];
  const rows: LocalCalendarCandidate[] = [];
  for (const event of state.schedule.filter((item) => item.日期 === date)) {
    const start = event.全天 ? "00:00" : event.开始时间 || "09:00";
    rows.push({
      key: `schedule:${event.id}`,
      title: event.标题,
      start,
      allDay: !!event.全天,
      duration: event.全天 ? 1440 : clockDuration(start, event.结束时间, 60),
      source: "日程",
    });
  }
  for (const todo of state.todo) {
    if (!todo.截止日期 || todo.状态 === "已取消") continue;
    const draft = toScheduleDraftFromTodo(todo);
    if (draft.date !== date) continue;
    rows.push({
      key: `todo:${todo.id}`,
      title: todo.标题,
      allDay: !!draft.allDay,
      start: draft.start || "00:00",
      duration: draft.allDay ? 1440 : clockDuration(draft.start || "00:00",draft.end,60),
      source: "待办",
    });
  }
  return rows;
}
function readCopyLinks(): Record<string, number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(COPY_LINKS_KEY) || "{}") as Record<string, unknown>;
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, number] => typeof entry[1] === "number"));
  } catch {
    return {};
  }
}
function writeCopyLinks(links: Record<string, number>): void {
  try { localStorage.setItem(COPY_LINKS_KEY, JSON.stringify(links)); } catch { /* the link hint is best effort */ }
}
function copyLinkKey(provider: string, calendar: string, date: string, sourceKey: string): string {
  return `${provider}|${calendar}|${date}|${sourceKey}`;
}
function externalCopyMarker(provider: string, calendar: string, item: Appointment): string {
  return `[系统日历副本 ${provider}:${calendar}:${item.id}:${item.start}]`;
}
function splitLocalDateTime(value?: string): { day: string; time: string } {
  const raw = (value ?? "").trim();
  const day = /^(\d{4}-\d{2}-\d{2})/.exec(raw)?.[1] ?? "";
  const clock = /[T ](\d{2}):(\d{2})/.exec(raw);
  return { day, time: clock ? `${clock[1]}:${clock[2]}` : "" };
}

export type ExternalCopyWindow = {
  date: string;
  allDay: boolean;
  start: string;
  end: string;
  multiDay: boolean;
  lossReasons: string[];
};
export type ExternalCopyPlan = ExternalCopyWindow & {
  confirmText: string;
  note: string;
  marker: string;
  draft: ScheduleDraft;
};

/**
 * 把系统日历事项映射成工作台日程能表达的窗口。
 * - 全天：读取端（Windows 日历 / 经典 Outlook）的结束日是排他边界，`11-11T00:00 → 11-12T00:00` 只有一天，
 *   到 `11-13T00:00`（或次日非零点结束）才是跨多日。
 * - 定时：跨午夜且结束时刻早于开始时刻可在本地用“开始 > 结束”表达；结束落在次日且时刻不早于开始
 *   （含恰好 24 小时）无法用单日时段表达，按跨多日仅保留首日到 23:59。
 * - 结束时刻正好等于开始时刻不是 24 小时，本地相同起止会被当成跨夜 24 小时，故按无结束时刻保留并提示损失。
 */
export function externalAppointmentWindow(
  item: Pick<Appointment, "start" | "end" | "allDay">,
  fallbackDate = "",
): ExternalCopyWindow {
  const start = splitLocalDateTime(item.start), end = splitLocalDateTime(item.end);
  const date = start.day || fallbackDate;
  const allDay = !!item.allDay || (!start.time && !!start.day);
  if (!date) return { date: "", allDay, start: "", end: "", multiDay: false, lossReasons: ["缺少开始日期"] };
  if (allDay) {
    const multiDay = !!end.day && (
      end.day > addDays(date, 1) ||
      (end.day === addDays(date, 1) && end.time > "00:00")
    );
    return { date, allDay: true, start: "", end: "", multiDay, lossReasons: multiDay ? ["跨多日"] : [] };
  }
  if (!start.time) return { date, allDay: true, start: "", end: "", multiDay: false, lossReasons: [] };
  if (!end.day || !end.time) return { date, allDay: false, start: start.time, end: "", multiDay: false, lossReasons: [] };
  if (end.day < date) {
    return { date, allDay: false, start: start.time, end: "", multiDay: false, lossReasons: ["结束日期早于开始日期"] };
  }
  if (end.day === date) {
    if (end.time < start.time) {
      return { date, allDay: false, start: start.time, end: "", multiDay: false, lossReasons: ["结束时间早于开始时间"] };
    }
    if (end.time === start.time) {
      return { date, allDay: false, start: start.time, end: "", multiDay: false, lossReasons: ["结束时间与开始时间相同"] };
    }
    return { date, allDay: false, start: start.time, end: end.time, multiDay: false, lossReasons: [] };
  }
  if (end.day === addDays(date, 1) && end.time < start.time) {
    return { date, allDay: false, start: start.time, end: end.time, multiDay: false, lossReasons: [] };
  }
  return { date, allDay: false, start: start.time, end: "23:59", multiDay: true, lossReasons: ["跨多日"] };
}

export function planExternalAppointmentCopy(
  item: Appointment,
  provider: string,
  calendar: string,
  calendarName: string | undefined,
  fallbackDate: string,
): ExternalCopyPlan {
  const win = externalAppointmentWindow(item, fallbackDate);
  const marker = externalCopyMarker(provider, calendar, item);
  const lossy = win.lossReasons.length > 0;
  const lead = lossy
    ? `原时段 ${item.start || "未知"} 至 ${item.end || "未知"}\n` +
      (win.multiDay ? "本地日程仅保留开始日，完整时段以本备注为准。\n" : "原起止时间无法完整写入本地日程，请以本备注为准。\n")
    : "";
  const note = `${lead}来源：${provider === "outlook" ? "经典 Outlook" : "Windows 日历"}${calendarName ? " · " + calendarName : ""}\n${marker}`;
  const draft: ScheduleDraft = {
    title: item.title || "系统日历事项",
    date: win.date || fallbackDate,
    allDay: win.allDay,
    start: win.allDay ? "" : win.start,
    end: win.allDay ? "" : win.end,
    location: "",
    note,
  };
  const confirmText = !lossy
    ? ""
    : win.multiDay
      ? `该事项跨多日，本地日程无法表示完整时段（${item.start} 至 ${item.end}）。仅复制首日 ${win.date} 并在备注中保留原始起止时间，仍要复制吗？`
      : `该事项的起止时间无法在本地日程完整表示（${win.lossReasons.join("、")}：${item.start || "未知"} 至 ${item.end || "未知"}）。将在备注中保留原时段，仍要复制吗？`;
  return { ...win, confirmText, note, marker, draft };
}

export function formatExternalAppointmentRange(item: Pick<Appointment, "start" | "end" | "allDay">): string {
  const win = externalAppointmentWindow(item);
  if (win.allDay) return win.multiDay ? "全天 · 跨多日" : "全天";
  const start = splitLocalDateTime(item.start), end = splitLocalDateTime(item.end);
  if (win.multiDay) return `${start.day.slice(5)} ${start.time} – ${end.day.slice(5)} ${end.time}`;
  if (end.day && end.day > start.day) return `${start.time} – 次日 ${end.time}`;
  return `${start.time} – ${end.time}`;
}
function conditions(x: number) {
  if (x <= 1) return "晴";
  if (x <= 3) return "多云";
  if (x <= 48) return "雾";
  if (x <= 67) return "雨";
  if (x <= 77) return "雪";
  if (x <= 82) return "阵雨";
  return x <= 86 ? "阵雪" : "雷暴";
}
function Weather({ date }: { date: string }) {
  const weather = useCalendarWeather();
  const [city, change] = useState(weather.city.name);
  const [forecast, save] = useState<Forecast>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const scope = useRef(new RequestScope());
  useEffect(() => () => scope.current.cancel(), []);
  useEffect(() => { change(weather.city.name); save(undefined); }, [weather.city.name]);
  const query = async () => {
    const match = WEATHER_CITIES.find((item) => item.name === city.trim() || item.id === city.trim());
    if (!match) {
      fail(`请从支持的城市中选择：${WEATHER_CITIES.map((item) => item.name).join("、")}`);
      return;
    }
    weather.updatePref({ enabled: true, cityId: match.id });
    const r = scope.current,
      id = r.start();
    wait(true);
    fail("");
    save(undefined);
    try {
      const result = await r.invoke<Forecast>(id, "calendar_weather", { city: match.name });
      if (r.isCurrent(id)) {
        save(result);
      }
    } catch (e) {
      if (r.isCurrent(id)) fail(String(e));
    } finally {
      if (r.isCurrent(id)) wait(false);
    }
  };
  const d = forecast?.daily;
  return (
    <div>
      <form
        className="tc-row"
        onSubmit={(e) => {
          e.preventDefault();
          void query();
        }}
      >
        <input
          required
          className="input"
          value={city}
          maxLength={40}
          aria-label="城市"
          list="hc-weather-city-options"
          placeholder="城市，例如杭州"
          onChange={(e) => change(e.target.value)}
        />
        <datalist id="hc-weather-city-options">
          {WEATHER_CITIES.map((item) => <option key={item.id} value={item.name} />)}
        </datalist>
        <button className="btn btn-primary" disabled={busy || !city.trim()}>
          {busy ? "查询中…" : "查询天气"}
        </button>
        <span className="muted">仅将城市名与城市坐标发往 Open-Meteo</span>
      </form>
      <p className="muted">
        {weather.pref.enabled
          ? `月历与天气面板共用城市设置：${weather.city.name}。在月历底部切换城市或隐藏天气会同步到这里。`
          : "月历天气条已隐藏；在这里查询或到月历底部重新选择城市即可恢复显示。"}
      </p>
      {error && (
        <p role="alert" className="tc-error">
          {error}
        </p>
      )}
      {forecast && d && (
        <>
          <p>{[forecast.region, forecast.city].filter(Boolean).join(" · ")}　未来七天</p>
          <div className="tc-row">
            {d.time.map((day, i) => (
              <div key={day} className="tc-weather" data-today={day === date}>
                <strong>
                  {day.slice(5)}　{conditions(d.weather_code[i])}
                </strong>
                <div>
                  {d.temperature_2m_min[i]}° ～ {d.temperature_2m_max[i]}°
                </div>
                <div className="muted">降水 {d.precipitation_probability_max[i] ?? "—"}%</div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
function Outlook({ date, state, onOpenScheduleDraft }: { date: string; state?: AppState; onOpenScheduleDraft?: (draft: ScheduleDraft) => void }) {
  const [provider, choose] = useState("windows");
  const [cals, setCals] = useState<Calendar[]>([]),
    [calendar, select] = useState("");
  const [items, setItems] = useState<Appointment[]>([]),
    [refresh, reload] = useState(0);
  const [title, setTitle] = useState(""),
    [time, setTime] = useState("09:00"),
    [duration, setDuration] = useState(60);
  const [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [writing, write] = useState(false);
  const [allDay,setAllDay] = useState(false);
  const [copySource, setCopySource] = useState("");
  const [copyLinks, setCopyLinks] = useState<Record<string, number>>(() => readCopyLinks());
  const scope = useRef(new RequestScope()),
    writer = useRef(new RequestScope()),
    opener = useRef(new RequestScope());
  const [loaded, setLoaded] = useState("");
  const cal = cals.find((c) => c.id === calendar);
  const name = cal?.name;
  const candidates = localCalendarCandidates(state, date);
  const load = async (op: "list" | "read", connection = provider) => {
    const r = scope.current,
      id = r.start();
    wait(true);
    fail("");
    setItems([]);
    setLoaded("");
    try {
      const result = await r.invoke<{ calendars?: Calendar[]; events?: Appointment[] }>(id, "calendar_request", {
        input: { op, date, calendar, provider: connection },
      });
      if (!r.isCurrent(id)) return;
      if (op === "list") {
        reportCalendarConnection(result.calendars?.length ? "ready" : "need_setup");
        setCals(result.calendars ?? []);
        if (!result.calendars?.length) fail("没有可用日历，请检查日历权限或选择其他来源。");
      } else {
        reportCalendarConnection("ready");
        setItems(result.events ?? []);
        setLoaded(calendar + date);
      }
    } catch (e) {
      if (r.isCurrent(id)) {
        reportCalendarConnection(classifyCalendarConnectionError(e));
        fail(String(e));
      }
    } finally {
      if (r.isCurrent(id)) wait(false);
    }
  };
  useEffect(() => {
    setCopySource("");
    setAllDay(false);
    setTitle("");
    setTime("09:00");
    setDuration(60);
  },[calendar,date,provider]);
  useEffect(() => {
    if (calendar) void load("read");
    return () => scope.current.cancel();
  }, [calendar, date, refresh]);
  useEffect(() => () => opener.current.cancel(), []);
  const commit = async (item?: Appointment) => {
    if (writing || (!item && (!title.trim() || (!allDay && !validTime(time))))) return;
    const description = item
      ? "删除 " + item.start.replace("T", " ") + " " + item.title
      : "新增 " + date + (allDay ? " 全天 · " : " " + time + " · " + duration + " 分钟 · ") + title;
    if (!window.confirm("确认在 " + name + " 中" + description + "？")) return;
    const sourceLink = copySource ? copyLinkKey(provider, calendar, date, copySource) : "";
    if (sourceLink && copyLinks[sourceLink] && !window.confirm("该本地事项此前已带入过所选系统日历，再次添加可能重复。仍要继续吗？")) return;
    const r = writer.current,
      id = r.start();
    write(true);
    fail("");
    try {
      await r.invoke(id, "calendar_request", {
        input: {
          provider,
          calendar,
          date,
          confirmed: true,
          ...(item
            ? { op: "delete", id: item.id, title: item.title, start: item.start, version: item.version }
            : { op: "add", title: title.trim(), time:allDay?"00:00":time, duration:allDay?1440:duration, allDay }),
        },
      });
      if (!item) setTitle("");
      if (!item && sourceLink) {
        const next = { ...copyLinks, [sourceLink]: Date.now() };
        writeCopyLinks(next);
        setCopyLinks(next);
        setCopySource("");
      }
      reload((v) => v + 1);
    } catch (e) {
      fail(String(e));
    } finally {
      write(false);
    }
  };
  const openOriginal = async (item: Appointment) => {
    const r = opener.current, id = r.start();
    fail("");
    try {
      await r.invoke(id, "calendar_request", {
        input: { op: "open", provider, calendar, date, id: item.id, title: item.title, start: item.start },
      });
    } catch (e) {
      if (r.isCurrent(id)) fail(String(e));
    }
  };
  const copyToLocal = (item: Appointment) => {
    if (!onOpenScheduleDraft) return;
    const plan = planExternalAppointmentCopy(item, provider, calendar, name, date);
    if (plan.confirmText && !window.confirm(plan.confirmText)) return;
    onOpenScheduleDraft(plan.draft);
  };
  return (
    <div>
      <div className="tc-row">
        {!cals.length ? (
          <>
            <button
              className="btn btn-primary"
              disabled={busy}
              onClick={() => {
                choose("windows");
                void load("list", "windows");
              }}
            >
              连接 Windows 日历
            </button>
            <button
              className="btn btn-soft"
              disabled={busy}
              onClick={() => {
                choose("outlook");
                void load("list", "outlook");
              }}
            >
              连接经典 Outlook
            </button>
            <span className="muted">读取本机已登录账户的日历列表。选择后只显示当天事项；需要时可将单个外部事项复制为可编辑的本地日程。</span>
          </>
        ) : (
          <>
            <select
              aria-label="选择日历"
              className="select"
              disabled={writing}
              value={calendar}
              onChange={(e) => select(e.target.value)}
            >
              <option value="">选择日历</option>
              {cals.map((c) => (
                <option value={c.id} key={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <button
              className="btn btn-soft"
              disabled={busy || writing || !calendar}
              onClick={() => reload((v) => v + 1)}
            >
              刷新
            </button>
            <button
              className="btn btn-ghost"
              disabled={writing}
              onClick={() => {
                scope.current.cancel();
                wait(false);
                select("");
                reportCalendarConnection("unchecked");
                setCals([]);
                setItems([]);
                fail("");
              }}
            >
              断开
            </button>
          </>
        )}
        <span className="muted">{busy ? "正在读取…" : writing ? "正在写入…" : calendar ? date : ""}</span>
      </div>
      {error && (
        <p role="alert" className="tc-error">
          {error}
        </p>
      )}
      {!cals.length && <p className="muted">
        双向复制规则：外部事项 → 本地时，会在新日程备注写入“来源 + 日历 + 事件 ID + 开始时间”标记，同一事件只保留一个本地副本（重复项显示“已在工作台”）；本地事项 → 系统日历时记录来源并提示重复，系统日历内的原始事项仍需在原日历确认。
      </p>}
      {calendar && loaded === calendar + date && (
        <>
          {items.slice(0, 100).map((x) => {
            const marker = externalCopyMarker(provider, calendar, x);
            const copied = !!state?.schedule.some((item) => (item.备注 || "").includes(marker));
            return (
              <div className="tc-row tc-item" key={x.id + x.start}>
                <span>{formatExternalAppointmentRange(x)}</span>
                <strong className="tc-body">{x.title || "无标题"}</strong>
                <button className="btn btn-ghost btn-sm" onClick={() => void openOriginal(x)}>打开原项</button>
                {copied ? (
                  <span className="muted">已在工作台</span>
                ) : onOpenScheduleDraft ? (
                  <button className="btn btn-soft btn-sm" onClick={() => copyToLocal(x)}>复制到工作台</button>
                ) : null}
                {x.removable ? (
                  <button className="btn btn-ghost btn-sm" disabled={writing} onClick={() => void commit(x)}>
                    删除
                  </button>
                ) : (
                  <span className="muted">只读事项</span>
                )}
              </div>
            );
          })}
          {!items.length && <p className="muted">所选日历当天暂无安排</p>}
          {items.length > 100 && <p>已显示前 100 项</p>}
          {cal?.readonly ? (
            <p className="muted">此日历未开放写入权限</p>
          ) : (
            <form
              className="tc-form"
              onSubmit={(e) => {
                e.preventDefault();
                void commit();
              }}
            >
              {candidates.length > 0 && (
                <label>
                  从本地事项带入
                  <select
                    className="select"
                    aria-label="从本地事项带入"
                    value={copySource}
                    onChange={(e) => {
                      const key = e.target.value;
                      setCopySource(key);
                      const candidate = candidates.find((item) => item.key === key);
                      setAllDay(candidate?.allDay ?? false);
                      if (candidate) {
                        setTitle(candidate.title);
                        setTime(candidate.start);
                        setDuration(candidate.duration);
                      }
                    }}
                  >
                    <option value="">选择本地日程或待办…</option>
                    {candidates.map((candidate) => (
                      <option key={candidate.key} value={candidate.key}>
                        {candidate.source} · {candidate.allDay ? "全天" : candidate.start} · {candidate.title}
                        {copyLinks[copyLinkKey(provider, calendar, date, candidate.key)] ? "（已带入过）" : ""}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                日程标题
                <input
                  required
                  className="input"
                  maxLength={160}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <label><input type="checkbox" checked={allDay} onChange={e=>setAllDay(e.target.checked)} /> 全天</label>
              <label>
                开始时间
                <input
                  type="time"
                  className="input"
                  required
                  disabled={allDay}
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                />
              </label>
              <label>
                持续分钟
                <input
                  type="number"
                  min={1}
                  max={1440}
                  required
                  className="input"
                  disabled={allDay}
                  value={duration}
                  onChange={(e) => setDuration(+e.target.value)}
                />
              </label>
              <button className="btn btn-primary" disabled={writing || !title.trim()}>
                新增到所选日历
              </button>
            </form>
          )}
        </>
      )}
    </div>
  );
}
export function CalendarTools({ date, state, onOpenScheduleDraft }: { date: string; state?: AppState; onOpenScheduleDraft?: (draft: ScheduleDraft) => void }) {
  const [open, setOpen] = useState("");
  const [visited, visit] = useState<string[]>([]);
  return (
    <div className="calendar-tools card">
      <div className="tc-row">
        {(isMacOS() ? ["城市天气"] : ["系统日历", "城市天气"]).map((label) => (
          <button
            key={label}
            className={"btn " + (open === label ? "btn-primary" : "btn-ghost")}
            aria-expanded={open === label}
            onClick={() => {
              setOpen(open === label ? "" : label);
              if (!visited.includes(label)) visit([...visited, label]);
            }}
          >
            <Icon name={label === "城市天气" ? "cloud-sun" : "cal"} size={16} />
            {label}
          </button>
        ))}
      </div>
      {visited.includes("系统日历") && (
        <div hidden={open !== "系统日历"}>
          <Outlook date={date || todayStr()} state={state} onOpenScheduleDraft={onOpenScheduleDraft} />
        </div>
      )}
      {visited.includes("城市天气") && (
        <div hidden={open !== "城市天气"}>
          <Weather date={date} />
        </div>
      )}
    </div>
  );
}
