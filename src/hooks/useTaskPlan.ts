import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { parseTasks, toggleLine, type TaskPlan } from "../lib/taskplan";

export function useTaskPlan(
  path: string,
  showToast: (message: string) => void,
) {
  const [plan, setPlan] = useState<TaskPlan | null>(null);
  const [planNote, setPlanNote] = useState("");
  const current = useRef<TaskPlan | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const epoch = useRef(0);
  const mounted = useRef(false);
  const toast = useRef(showToast);
  toast.current = showToast;
  const assign = (next: TaskPlan) => {
    current.current = next;
    if (mounted.current) {
      setPlan(next);
      setPlanNote("");
    }
  };
  const load = useCallback((requested: string) => {
    const generation = ++epoch.current;
    const task = queue.current.then(async () => {
      const selected = requested || (await invoke<string>("default_task_file"));
      if (!selected) throw Error("未找到默认任务文件");
      const text = await invoke<string>("read_file", { path: selected });
      if (mounted.current && epoch.current === generation)
        assign({ path: selected, ...parseTasks(text) });
    });
    queue.current = task.catch((error) => {
      if (mounted.current && epoch.current === generation)
        setPlanNote(String(error));
    });
    return queue.current;
  }, []);
  useEffect(() => {
    mounted.current = true;
    void load(path);
    return () => {
      mounted.current = false;
      epoch.current++;
    };
  }, [path, load]);
  const togglePlanTask = useCallback((lineNo: number) => {
    const generation = epoch.current;
    const task = queue.current.then(async () => {
      const previous = current.current;
      if (!mounted.current || generation !== epoch.current || !previous) return;
      const lines = toggleLine(previous.lines, lineNo);
      if (!lines) return;
      const content = lines.join("\n");
      await invoke("write_file", {
        path: previous.path,
        content,
        expectedContent: previous.lines.join("\n"),
      });
      // A committed write remains the next queued operation's input even if UI was closed.
      assign({ path: previous.path, ...parseTasks(content) });
      if (mounted.current) toast.current("已更新任务进度");
    });
    queue.current = task.catch((error) => {
      if (mounted.current) {
        setPlanNote(String(error));
        toast.current("保存失败：" + String(error));
      }
    });
    return queue.current;
  }, []);
  const reloadPlan = useCallback(() => {
    void load(current.current?.path || path);
  }, [load, path]);
  return {
    plan,
    planPath: plan?.path || path,
    planNote,
    togglePlanTask,
    reloadPlan,
  };
}
