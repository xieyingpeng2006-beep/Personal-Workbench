import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { parseTasks, toggleLine, type TaskPlan } from "../lib/taskplan";

export function useTaskPlan(
  path: string,
  showToast: (message: string) => void,
  savePath: (path: string) => Promise<void>,
) {
  const [plan, setPlan] = useState<TaskPlan | null>(null);
  const [planNote, setPlanNote] = useState("");
  const current = useRef<TaskPlan | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const epoch = useRef(0);
  const mounted = useRef(false);
  const picking = useRef(false);
  const [selectingFile, setSelectingFile] = useState(false);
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
      if (!mounted.current || epoch.current !== generation) return;
      if (current.current?.path !== requested) {
        current.current = null;
        setPlan(null);
        setPlanNote("");
      }
      if (!requested) return;
      const text = await invoke<string>("read_file", { path: requested });
      if (mounted.current && epoch.current === generation)
        assign({ path: requested, ...parseTasks(text) });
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
      if (!mounted.current || generation !== epoch.current || previous?.path !== path) return;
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
  }, [path]);
  const reloadPlan = useCallback(() => {
    void load(path);
  }, [load, path]);
  const choosePlanFile = useCallback(async () => {
    if (picking.current) return;
    picking.current = true;
    setSelectingFile(true);
    try {
      const selected = await invoke<string | null>("pick_task_file");
      if (!selected || !mounted.current) return;
      if (selected === path) await load(selected);
      else await savePath(selected);
    } catch (error) {
      if (mounted.current) toast.current("选择任务文件失败：" + String(error));
    } finally {
      picking.current = false;
      if (mounted.current) setSelectingFile(false);
    }
  }, [load, path, savePath]);
  return {
    plan: plan?.path === path ? plan : null,
    planPath: path,
    planNote,
    togglePlanTask,
    reloadPlan,
    choosePlanFile,
    selectingFile,
  };
}
