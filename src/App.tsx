import { useAgentProfile } from "./lib/agentProfile";
import { BackgroundSurface } from "./components/Backgrounds";
import { memo, useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTaskPlan } from "./hooks/useTaskPlan";
import { useToday } from "./hooks/useToday";
import { Icon } from "./lib/icons";
import { fmtCn } from "./lib/types";

import { VIEW_TITLES } from "./lib/constants";
import { getLockConfig } from "./lib/lock";
import { useAppState } from "./hooks/useAppState";
import { TodayView as TodayContent } from "./components/views/TodayView";
import { ScheduleView as ScheduleContent } from "./components/views/ScheduleView";
import { TodoView as TodoContent } from "./components/views/TodoView";
import { FinanceView as FinanceContent } from "./components/views/FinanceView";
import { PlanView as PlanContent } from "./components/views/PlanView";
import { ReviewView as ReviewContent } from "./components/views/ReviewView";
import { AgentPanel as AgentContent } from "./components/AgentPanel";
import { SettingsView as SettingsContent } from "./components/views/SettingsView";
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
import "./styles/agentLayout.css";
import { UsageCenterView } from "./components/views/UsageCenterView";
import "./styles/usageCenter.css";
import "./styles/appHeader.css";

// Dialog/search/toast/navigation state must not re-render unchanged page trees.
// Defined outside App so memoization never remounts a page or its local state.
// A day token invalidates memoized date-dependent displays after midnight;
// components still read the current clock during their own state updates.
const TodayView = memo((props: React.ComponentProps<typeof TodayContent> & { renderDay: string }) => <TodayContent {...props} />);
const ScheduleView = memo((props: React.ComponentProps<typeof ScheduleContent> & { renderDay: string }) => <ScheduleContent {...props} />);
const TodoView = memo((props: React.ComponentProps<typeof TodoContent> & { renderDay: string }) => <TodoContent {...props} />);
const FinanceView = memo((props: React.ComponentProps<typeof FinanceContent> & { renderDay: string }) => <FinanceContent {...props} />);
const AgentView = memo((props: React.ComponentProps<typeof AgentContent> & { renderDay: string }) => <AgentContent {...props} />);
const PlanView = memo(PlanContent), ReviewView = memo(ReviewContent), SettingsView = memo(SettingsContent);

export default function App() {
  const {
    state, toast, setToast, showToast, initializing,
    createRecord, updateRecord, removeRecord,
    toggleTodo, setTodoStatus, moveEvent, toggleFocus,
    createAccount, updateAccount, removeAccount,
    setBudget, toggleReduce, importRecords, clearData, runAgentAction, undoAgentAction, restoreBackup, repairLegacyData,
  } = useAppState();
  useSystemControls(showToast);
  const { profile: agentProfile } = useAgentProfile(initializing);

  const navigation = useNavigation();
  const { openUsage } = navigation;
  const openUsageCredentials = useCallback(() => openUsage("settings"), [openUsage]);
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
  const { plan, planPath, planNote, togglePlanTask, reloadPlan } = useTaskPlan(state.settings.taskFile, showToast);
  const today = useToday();

  if (locked) return <LockScreen onUnlock={() => setLocked(false)} />;

  return (
    <div className={"app-shell" + (navigation.auxiliaryOpen ? " auxiliary-open" : "") + (hasDock ? " player-docked" : "") + (agentOpen && view !== "agent" ? " agent-open" : "")}>
      <BackgroundSurface target="app" active={!musicPlayerOpen} />
      <Sidebar navigation={navigation} applications={applications} onManageApps={() => dialogs.setAppsManage(true)} onOpenPlayer={() => setMusicPlayerOpen(true)} />

      <main className="main">
        <div className="topbar">
          <div className="topbar-identity chrome-surface">
            <h1>{VIEW_TITLES[view]}</h1>
            <time className="today-sub" dateTime={today} title={`今天 · ${fmtCn(today)}`}>{fmtCn(today)}</time>
          </div>
          <div className="topbar-actions chrome-surface" role="group" aria-label="快捷操作">
            <button className="icon-btn" onClick={() => openModal("todo")} title="快速添加待办"><Icon name="plus" size={20} /></button>
            {view !== "agent" && (
              <button className={"agent-toggle" + (agentOpen ? " on" : "")} onClick={toggleAgent} title="Agent 抽屉" aria-label="Agent 抽屉" aria-pressed={agentOpen}>
                <img src={agentProfile.avatar || "/whale/avatar.png"} alt={agentProfile.name} />
                <Icon name="chat" size={16} />
              </button>
            )}
          </div>
        </div>

        {view === "today" && <TodayView renderDay={today} state={state} toggleTodo={toggleTodo} openModal={openModal} />}

        {view === "schedule" && (
          <ScheduleView renderDay={today} state={state} calCursor={calCursor} calSelected={calSelected}
            setCalCursor={setCalCursor} setCalSelected={setCalSelected}
            openModal={openModal} removeRecord={removeRecord} moveEvent={moveEvent} showToast={showToast} />
        )}

        {view === "todo" && (
          <TodoView renderDay={today} state={state} todoFilter={todoFilter} setTodoFilter={setTodoFilter} openModal={openModal} removeRecord={removeRecord} toggleTodo={toggleTodo} setTodoStatus={setTodoStatus} toggleFocus={toggleFocus} />
        )}

        {view === "finance" && (
          <FinanceView renderDay={today} state={state} qType={qType} setQType={setQType} txnCat={txnCat} setTxnCat={setTxnCat} createRecord={createRecord} removeRecord={removeRecord} createAccount={createAccount} updateAccount={updateAccount} removeAccount={removeAccount} />
        )}

        {view === "plan" && (
          <PlanView plan={plan} planPath={planPath} planNote={planNote} togglePlanTask={togglePlanTask} onReload={reloadPlan} />
        )}

        {view === "review" && <ReviewView state={state} showToast={showToast} />}

        {view === "agent" && (
          <AgentView initializing={initializing} runAgentAction={runAgentAction} undoAgentAction={undoAgentAction} renderDay={today} state={state} createRecord={createRecord} removeRecord={removeRecord} showToast={showToast} showPet />
        )}

        {view === "usage" && <UsageCenterView initialPage={navigation.usageStart} initializing={initializing} showToast={showToast} />}

        {view === "settings" && (
          <SettingsView onManageCredentials={openUsageCredentials} repairLegacyData={repairLegacyData} restoreBackup={restoreBackup} state={state} setBudget={setBudget} toggleReduce={toggleReduce} showToast={showToast} importRecords={importRecords} clearData={clearData} darkMode={darkMode} setDarkMode={setDarkMode} />
        )}
      </main>

      {agentOpen && view !== "agent" && (
        <aside className="agent-drawer">
          <AgentView initializing={initializing} chatOnly runAgentAction={runAgentAction} undoAgentAction={undoAgentAction} renderDay={today} state={state} createRecord={createRecord} removeRecord={removeRecord} showToast={showToast} />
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
