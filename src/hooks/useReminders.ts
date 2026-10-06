import { useEffect, useRef } from "react";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { AppState, todayStr } from "../lib/types";

export function useReminders(state: Pick<AppState, "schedule" | "todo">) {
  const notifiedRef = useRef<Set<string>>(new Set());
  /* 日程提醒：每 30 秒检查一次，开始时弹系统通知 */
  useEffect(() => {
    if (!state.schedule.some((e) => e.remind)) return;
    let active = true;
    const pad2 = (n: number) => (n < 10 ? "0" : "") + n;
    const check = async () => {
      try {
        let perm = await isPermissionGranted();
        if (!active) return;
        if (!perm) perm = (await requestPermission()) === "granted";
        if (!active || !perm) return;
        const now = new Date();
        const cur = todayStr();
        const hm = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
        state.schedule.forEach((e) => {
          if (!e.remind) return;
          const key = e.id + "|" + e.日期 + "|" + e.开始时间;
          if (notifiedRef.current.has(key)) return;
          if (e.日期 === cur && e.开始时间 && e.开始时间 === hm) {
            notifiedRef.current.add(key);
            sendNotification({ title: "日程提醒", body: `${e.标题}${e.地点 ? " · " + e.地点 : ""}` });
          }
        });
      } catch { /* ignore */ }
    };
    check();
    const t = window.setInterval(check, 30000);
    return () => { active = false; window.clearInterval(t); };
  }, [state.schedule]);

  /* 主动提醒：启动时检查逾期待办，每天弹一次系统通知 */
  useEffect(() => {
    const today = todayStr();
    const overdue = state.todo.filter((x) => x.状态 !== "已完成" && x.状态 !== "已取消" && x.截止日期 && x.截止日期 < today);
    if (overdue.length === 0) return;
    const remindKey = "wb_overdue_remind_" + today;
    if (localStorage.getItem(remindKey) === "1") return;
    let active = true;
    (async () => {
      try {
        let perm = await isPermissionGranted();
        if (!active) return;
        if (!perm) perm = (await requestPermission()) === "granted";
        if (!active || !perm) return;
        sendNotification({ title: "待办提醒", body: `${overdue.length} 项待办已逾期，记得处理` });
        localStorage.setItem(remindKey, "1");
      } catch { /* ignore */ }
    })();
    return () => { active = false; };
  }, [state.todo]);

}
