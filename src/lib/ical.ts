import {
  addDays,
  fmtDate,
  type ScheduleEvent,
  type ScheduleInput,
} from "./types";
import { normalizeDate, validTime } from "./validation";

type Property = { value: string; zone?: string };
const unescapeText = (value = "") =>
  value.replace(/\\([nN,;\\])/g, (_all, char: string) =>
    /n/i.test(char) ? "\n" : char,
  );
const escapeText = (value: string) =>
  value
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/[,;]/g, "\\$&");

function dateParts(property: Property) {
  const { value, zone } = property;
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(
    value,
  );
  if (!match) throw Error("不支持的日历日期：" + value);
  const [, year, month, day, hour, minute, second, utc] = match;
  const date = normalizeDate(`${year}-${month}-${day}`);
  if (!hour) return { date, time: "", allDay: true };
  if (!validTime(`${hour}:${minute}`) || +second > 59)
    throw Error("日历时间无效");
  if (!utc && !zone) return { date, time: `${hour}:${minute}`, allDay: false };
  const wall = Date.UTC(+year, +month - 1, +day, +hour, +minute, +second);
  let instant = wall;
  if (!utc && zone) {
    const format = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    const represented = (timestamp: number) => {
      const parts = Object.fromEntries(
        format.formatToParts(timestamp).map((part) => [part.type, part.value]),
      );
      return Date.UTC(
        +parts.year,
        +parts.month - 1,
        +parts.day,
        +parts.hour,
        +parts.minute,
        +parts.second,
      );
    };
    // Resolve the zone offset at the target date (including DST), not today's offset.
    for (let i = 0; i < 4; i++) {
      const delta = wall - represented(instant);
      if (!delta) break;
      instant += delta;
    }
    if (represented(instant) !== wall)
      throw Error("该时区在此时间发生跳时，请校正日历时间");
  }
  const local = new Date(instant);
  return {
    date: fmtDate(local),
    time: `${String(local.getHours()).padStart(2, "0")}:${String(local.getMinutes()).padStart(2, "0")}`,
    allDay: false,
  };
}

export function parseIcal(text: string): ScheduleInput[] {
  const records: ScheduleInput[] = [];
  const unfolded = text.replace(/^\uFEFF/, "").replace(/\r?\n[ \t]/g, "");
  for (const block of unfolded.split(/BEGIN:VEVENT\r?\n/i).slice(1)) {
    const end = block.search(/END:VEVENT/i);
    if (end < 0) throw Error("日历事件不完整");
    const properties = new Map<string, Property>();
    for (const line of block.slice(0, end).split(/\r?\n/)) {
      const colon = line.indexOf(":");
      if (colon < 0) continue;
      const [name, ...parameters] = line.slice(0, colon).split(";");
      const zone = parameters
        .find((part) => part.toUpperCase().startsWith("TZID="))
        ?.slice(5)
        .replace(/^"|"$/g, "");
      properties.set(name.toUpperCase(), {
        value: line.slice(colon + 1),
        zone,
      });
    }
    if (properties.has("RRULE"))
      throw Error("重复日程暂不支持展开，请先从日历导出单次事件");
    const title = unescapeText(properties.get("SUMMARY")?.value);
    if (!title) continue;
    const first = properties.get("DTSTART");
    if (!first) throw Error("日历事件缺少开始日期");
    const start = dateParts(first),
      finish = properties.has("DTEND")
        ? dateParts(properties.get("DTEND")!)
        : null;
    if (finish && finish.allDay !== start.allDay)
      throw Error("日历起止日期类型不一致");
    const base: ScheduleInput = {
      标题: title,
      日期: start.date,
      开始时间: start.time,
      结束时间: finish?.time || "",
      全天: start.allDay,
      地点: unescapeText(properties.get("LOCATION")?.value),
      备注: unescapeText(properties.get("DESCRIPTION")?.value),
      remind: false,
    };
    if (start.allDay && finish) {
      if (finish.date <= start.date)
        throw Error("全天事件结束日期必须晚于开始日期");
      let date = start.date,
        count = 0;
      while (date < finish.date) {
        if (++count > 366) throw Error("单个全天事件超过一年，请拆分后导入");
        records.push({ ...base, 日期: date });
        date = addDays(date, 1);
      }
    } else {
      if (
        finish &&
        (finish.date < start.date ||
          (finish.date === start.date && finish.time <= start.time) ||
          finish.date > addDays(start.date, 1) ||
          (finish.date !== start.date && finish.time > start.time))
      )
        throw Error("日程时段无效或超过一天，请拆分后导入");
      records.push(base);
    }
  }
  return records;
}

function fold(line: string): string {
  const encoder = new TextEncoder();
  let result = "",
    size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (size + bytes > 75) {
      result += "\r\n ";
      size = 1;
    }
    result += char;
    size += bytes;
  }
  return result;
}
export function encodeIcal(events: ScheduleEvent[]): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Personal Workbench//CN",
    "CALSCALE:GREGORIAN",
  ];
  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
  for (const event of events) {
    const date = normalizeDate(event.日期);
    const compact = (day: string) => day.replace(/-/g, "");
    const dateTime = (day: string, time: string) =>
      `${compact(day)}T${time.replace(":", "")}00`;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${encodeURIComponent(event.id)}@personal-workbench`,
      `DTSTAMP:${stamp}`,
      `SUMMARY:${escapeText(event.标题)}`,
    );
    if (event.全天)
      lines.push(
        `DTSTART;VALUE=DATE:${compact(date)}`,
        `DTEND;VALUE=DATE:${compact(addDays(date, 1))}`,
      );
    else {
      const start = event.开始时间 || "00:00";
      if (!validTime(start) || (event.结束时间 && !validTime(event.结束时间)))
        throw Error("日程时间格式无效");
      lines.push(`DTSTART:${dateTime(date, start)}`);
      if (event.结束时间)
        lines.push(
          `DTEND:${dateTime(event.结束时间 <= start ? addDays(date, 1) : date, event.结束时间)}`,
        );
    }
    if (event.地点) lines.push(`LOCATION:${escapeText(event.地点)}`);
    if (event.备注) lines.push(`DESCRIPTION:${escapeText(event.备注)}`);
    lines.push("END:VEVENT");
  }
  return [...lines, "END:VCALENDAR", ""].map(fold).join("\r\n");
}
