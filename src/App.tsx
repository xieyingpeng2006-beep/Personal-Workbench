import { BackgroundSurface } from "./components/Backgrounds";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { Icon } from "./lib/icons";
import { todayStr, fmtCn } from "./lib/types";
import { parseTasks, toggleLine, TaskPlan } from "./lib/taskplan";
import { VIEW_TITLES } from "./lib/constants";
import { getLockConfig } from "./lib/lock";
import { useAppState } from "./hooks/useAppState";
import { TodayView } from "./components/views/TodayView";
import { ScheduleView } from "./components/views/ScheduleView";
import { TodoView } from "./components/views/TodoView";
import { FinanceView } from "./components/views/FinanceView";
import { PlanView } from "./components/views/PlanView";
import { ReviewView } from "./components/views/ReviewView";
import { AgentView } from "./components/views/AgentView";
import { SettingsView } from "./components/views/SettingsView";
import { LockScreen } from "./components/LockScreen";
import { MusicPlayer } from "./components/MusicPlayer";
import { useNavigation } from "./hooks/useNavigation";
import { useApps } from "./hooks/useApps";
import { useReminders } from "./hooks/useReminders";
import { useAppDialogs } from "./hooks/useAppDialogs";
import { Sidebar } from "./components/navigation/Sidebar";
import { AppDialogs } from "./components/AppDialogs";
import { useSystemControls } from "./hooks/useSystemControls";
import { usePlayerValue } from "./hooks/usePlayerValue";
import { player } from "./lib/player";
import "./App.css";
import "./styles/ui.css";
import "./styles/personalization.css";
import "./styles/alignment.css";
import "./styles/musicPolish.css";

export default function App() {
  const {
    state, toast, setToast, showToast,
    createRecord, updateRecord, removeRecord,
    toggleTodo, setTodoStatus, moveEvent, toggleFocus,
    createAccount, updateAccount, removeAccount,
    setBudget, toggleReduce, importRecords, clearData,
  } = useAppState();
  useSystemControls(showToast);

  const navigation = useNavigation();
  const { view, setView, calCursor, setCalCursor, calSelected, setCalSelected, todoFilter, setTodoFilter, txnCat, setTxnCat, qType, setQType, agentOpen, toggleAgent } = navigation;
  const applications = useApps(showToast);
  const dialogs = useAppDialogs(state, setView);
  const { openModal } = dialogs;
  const [musicPlayerOpen, setMusicPlayerOpen] = useState(false);
  const openMusicPlayer = useCallback(() => setMusicPlayerOpen(true), []);
  const closeMusicPlayer = useCallback(() => setMusicPlayerOpen(false), []);
  const hasDock = usePlayerValue(() => !!player.song) && !musicPlayerOpen;
  useReminders(state);
  const [locked, setLocked] = useState<boolean>(() => {
    const c = getLockConfig();
    return c.enabled && !!c.hash;
  });
  const [darkMode, setDarkMode] = useState<boolean>(() => localStorage.getItem("wb_dark") === "1");
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", darkMode ? "dark" : "light");
    localStorage.setItem("wb_dark", darkMode ? "1" : "0");
  }, [darkMode]);
  const [plan, setPlan] = useState<TaskPlan | null>(null);
  const [planPath, setPlanPath] = useState<string>(state.settings.taskFile || "");
  const [planNote, setPlanNote] = useState<string>("");
  const loadPlan = useCallback(async (path: string) => {
    try {
      const content = await invoke<string>("read_file", { path });
      const parsed = parseTasks(content);
      setPlan({ path, lines: parsed.lines, tasks: parsed.tasks, groups: parsed.groups });
      setPlanPath(path);
      setPlanNote("");
    } catch (e) {
      setPlanNote(String(e));
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        let p = state.settings.taskFile;
        if (!p) p = await invoke<string>("default_task_file");
        if (p) await loadPlan(p);
        else setPlanNote("未找到默认任务文件");
      } catch (e) {
        setPlanNote(String(e));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const togglePlanTask = useCallback(
    async (lineNo: number) => {
      if (!plan) return;
      const nextLines = toggleLine(plan.lines, lineNo);
      if (!nextLines) return;
      const content = nextLines.join("\n");
      try {
        await invoke<void>("write_file", { path: plan.path, content });
        const parsed = parseTasks(content);
        setPlan({ path: plan.path, lines: parsed.lines, tasks: parsed.tasks, groups: parsed.groups });
        showToast("已更新任务进度");
      } catch (e) {
        showToast("保存失败：" + String(e));
      }
    },
    [plan, showToast],
  );

  const today = todayStr();

  if (locked) return <LockScreen onUnlock={() => setLocked(false)} />;

  return (
    <div className={"app-shell" + (navigation.auxiliaryOpen ? " auxiliary-open" : "") + (hasDock ? " player-docked" : "") + (agentOpen && view !== "agent" ? " agent-open" : "")}>
      <BackgroundSurface target="app" active={!musicPlayerOpen} />
      <Sidebar navigation={navigation} applications={applications} onManageApps={() => dialogs.setAppsManage(true)} onOpenPlayer={() => setMusicPlayerOpen(true)} />

      <main className="main">
        <div className="topbar">
          <div>
            <h1>{VIEW_TITLES[view]}</h1>
            <div className="today-sub">今天 · {fmtCn(today)}</div>
          </div>
          <div className="topbar-actions">
            <button className="icon-btn" onClick={() => openModal("todo")} title="快速添加待办"><Icon name="plus" size={20} /></button>
            {view !== "agent" && (
              <button className={"agent-toggle" + (agentOpen ? " on" : "")} onClick={toggleAgent} title="Agent 抽屉">
                <img src="/whale/avatar.png" alt="鲸鱼娘" />
                <Icon name="chat" size={16} />
              </button>
            )}
          </div>
        </div>

        {view === "today" && <TodayView state={state} toggleTodo={toggleTodo} openModal={openModal} />}

        {view === "schedule" && (
          <ScheduleView state={state} calCursor={calCursor} calSelected={calSelected}
            setCalCursor={setCalCursor} setCalSelected={setCalSelected}
            openModal={openModal} removeRecord={removeRecord} moveEvent={moveEvent} showToast={showToast} />
        )}

        {view === "todo" && (
          <TodoView state={state} todoFilter={todoFilter} setTodoFilter={setTodoFilter} openModal={openModal} removeRecord={removeRecord} toggleTodo={toggleTodo} setTodoStatus={setTodoStatus} toggleFocus={toggleFocus} />
        )}

        {view === "finance" && (
          <FinanceView state={state} qType={qType} setQType={setQType} txnCat={txnCat} setTxnCat={setTxnCat} createRecord={createRecord} removeRecord={removeRecord} createAccount={createAccount} updateAccount={updateAccount} removeAccount={removeAccount} />
        )}

        {view === "plan" && (
          <PlanView plan={plan} planPath={planPath} planNote={planNote} togglePlanTask={togglePlanTask} onReload={() => planPath && loadPlan(planPath)} />
        )}

        {view === "review" && <ReviewView state={state} showToast={showToast} />}

        {view === "agent" && (
          <AgentView state={state} createRecord={createRecord} updateRecord={updateRecord} removeRecord={removeRecord} setBudget={setBudget} showToast={showToast} showPet />
        )}

        {view === "settings" && (
          <SettingsView state={state} setBudget={setBudget} toggleReduce={toggleReduce} showToast={showToast} importRecords={importRecords} clearData={clearData} darkMode={darkMode} setDarkMode={setDarkMode} />
        )}
      </main>

      {agentOpen && view !== "agent" && (
        <aside className="agent-drawer">
          <AgentView state={state} createRecord={createRecord} updateRecord={updateRecord} removeRecord={removeRecord} setBudget={setBudget} showToast={showToast} />
        </aside>
      )}

      <MusicPlayer open={musicPlayerOpen} onClose={closeMusicPlayer} onOpen={openMusicPlayer} showToast={showToast} />

      <AppDialogs dialogs={dialogs} applications={applications} state={state} showToast={showToast}
        onSave={async (type, id, obj) => { await (id ? updateRecord(type, id, obj) : createRecord(type, obj)); }} />
      {toast && createPortal(
        <div className="toast show" aria-live="polite" role="status">
          {toast.msg}
          {toast.undo && <span className="undo" onClick={() => { toast.undo?.(); setToast(null); }}>撤销</span>}
        </div>, document.body
      )}
    </div>
  );
}
