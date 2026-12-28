import { TaskCenter, useTaskTimer } from "./components/views/TaskCenter";
import { useAgentProfile } from "./lib/agentProfile";
import { BackgroundSurface } from "./components/Backgrounds";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { listen } from "@tauri-apps/api/event";
import { useTaskPlan } from "./hooks/useTaskPlan";
import { useToday } from "./hooks/useToday";
import { Icon } from "./lib/icons";
import { TopbarClock } from "./components/ui/TopbarClock";

import { useLocale, viewTitle } from "./lib/locale";
import { parseDate } from "./lib/types";
import { getLockConfig } from "./lib/lock";
import { useAppState } from "./hooks/useAppState";
import { TodayView as TodayContent } from "./components/views/TodayView";
import { ScheduleView as ScheduleContent } from "./components/views/ScheduleView";
import { TimelineView } from "./components/views/TimelineView";
import { TodoView as TodoContent } from "./components/views/TodoView";
import { FinanceView as FinanceContent } from "./components/views/FinanceView";
import { JournalView as JournalContent, hasRetainedJournalWork, subscribeJournalRetainedWork } from "./components/views/JournalView";
import { PlanView as PlanContent } from "./components/views/PlanView";
import { ReviewView as ReviewContent } from "./components/views/ReviewView";
import { AgentPanel as AgentContent } from "./components/AgentPanel";
import { AgentSideWorkspace, AgentWorkspaceLayout } from "./components/AgentSideWorkspace";
import { PetOverlay, type PetVisibility } from "./components/PetOverlay";
import type { MessageQuote } from "./lib/agentConversation";
import type { BriefReport } from "./lib/briefings";
import { importPendingDeepSeekArchives } from "./lib/deepseekChatDownload";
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
import { useRhythmMode } from "./hooks/useRhythmMode";
import { openWindowsSetting, type DesktopToolHost } from "./lib/agentDesktop";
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
const PlanView = memo(PlanContent), ReviewView = memo(ReviewContent), SettingsView = memo(SettingsContent), JournalView = memo(JournalContent);

export default function App() {
  const {
    state, toast, setToast, showToast, initializing,
    createRecord, updateRecord, removeRecord,
    toggleTodo, setTodoStatus, moveEvent, toggleFocus,
    createAccount, updateAccount, removeAccount,
    setBudget, setTaskFile, toggleReduce, changeTransparency, importRecords, commitCsvImport, undoCsvImportBatch, clearData, runAgentAction, undoAgentAction, restoreBackup, repairLegacyData,
  } = useAppState();
  useSystemControls(showToast);
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<string>("agent-web-download", ({ payload }) => { if (active) showToast(payload); })
      .then(off => { if (active) unlisten = off; else off(); }).catch(() => {});
    return () => { active = false; unlisten?.(); };
  }, [showToast]);
  useEffect(() => {
    if (initializing) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    const drain = () => {
      if (active) void importPendingDeepSeekArchives(message => { if (active) showToast(message); }).catch(() => {});
    };
    void listen("agent-web-archive-ready", drain)
      .then(off => {
        if (active) { unlisten = off; drain(); }
        else off();
      }).catch(() => {});
    return () => { active = false; unlisten?.(); };
  }, [initializing, showToast]);
  const { profile: agentProfile } = useAgentProfile(initializing);

  const navigation = useNavigation();
  const { locale, t } = useLocale();
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  const { view, setView, setNavSection, calCursor, setCalCursor, calSelected, setCalSelected, todoFilter, setTodoFilter, txnCat, setTxnCat, qType, setQType, agentOpen, toggleAgent } = navigation;
  const [sideOpen, setSideOpen] = useState(false);
  const sideToggle = useRef<HTMLButtonElement>(null);
  const [sideRequest, setSideRequest] = useState<MessageQuote>();
  const [pinnedBrief, setPinnedBrief] = useState<BriefReport | null>(null);
  const [agentVisited, setAgentVisited] = useState(false);
  const [petOutsideAgent, setPetOutsideAgent] = useState(() => {
    try { return localStorage.getItem("wb_pet_outside_agent") === "1"; } catch { return false; }
  });
  const changePetVisibility = useCallback((showOutsideAgent: boolean) => {
    try {
      localStorage.setItem("wb_pet_outside_agent", showOutsideAgent ? "1" : "0");
      setPetOutsideAgent(showOutsideAgent);
    } catch {
      showToast("桌宠显示范围保存失败，请重试。");
    }
  }, [showToast]);
  const petVisibility: PetVisibility = { showOutsideAgent: petOutsideAgent, onChange: changePetVisibility };
  useEffect(() => { if (view === "agent") setAgentVisited(true); }, [view]);
  const askSide = useCallback((quote: MessageQuote) => { setSideRequest(quote); setSideOpen(true); }, []);
  const closeSide = useCallback(() => {
    setSideOpen(false);
    sideToggle.current?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    if (window.scrollY) window.scrollTo(0, 0);
  }, [view]);
  const selectTimelineDate = useCallback((date: string) => {
    setCalSelected(date);
    setCalCursor(parseDate(date));
  }, [setCalSelected, setCalCursor]);
  const openTimelineDay = useCallback((date: string) => {
    setCalSelected(date);
    setCalCursor(parseDate(date));
    setNavSection("工作台");
    setView("timeline");
  }, [setCalSelected, setCalCursor, setNavSection, setView]);
  const openCalendarDay = useCallback((date: string) => {
    setCalSelected(date);
    setCalCursor(parseDate(date));
    setNavSection("工作台");
    setView("schedule");
  }, [setCalSelected, setCalCursor, setNavSection, setView]);
  const applications = useApps(showToast);
  const dialogs = useAppDialogs(state, setView);
  const { openModal } = dialogs;
  const [musicPlayerOpen, setMusicPlayerOpen] = useState(false);
  const openMusicPlayer = useCallback(() => setMusicPlayerOpen(true), []);
  const closeMusicPlayer = useCallback(() => setMusicPlayerOpen(false), []);
  const [keepPlayerDock, setKeepPlayerDock] = useState(() => localStorage.getItem("wb_keep_player_dock") !== "0");
  const [rhythmMode, setRhythmMode] = useRhythmMode(showToast);
  const changePlayerDock = useCallback((keep: boolean) => {
    try {
      localStorage.setItem("wb_keep_player_dock", keep ? "1" : "0");
      setKeepPlayerDock(keep);
    } catch {
      showToast("播放岛设置保存失败，请重试。");
    }
  }, [showToast]);
  const hasDock = usePlayerValue(() => !!player.song) && keepPlayerDock && !musicPlayerOpen && view !== "agent";
  useReminders(state, showToast, initializing);
  useTaskTimer(state, initializing, showToast);
  // 离开日记页后模块级草稿或后台保存仍存在时，持续提供 beforeunload 保护避免刷新/关窗丢失。
  useEffect(() => {
    const onUnload = (event: BeforeUnloadEvent) => {
      if (hasRetainedJournalWork()) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    const unsubscribe = subscribeJournalRetainedWork(() => {});
    window.addEventListener("beforeunload", onUnload);
    return () => {
      unsubscribe();
      window.removeEventListener("beforeunload", onUnload);
    };
  }, []);
  const [locked, setLocked] = useState<boolean>(() => {
    const c = getLockConfig();
    return c.enabled && !!c.hash;
  });
  const [darkMode, setDarkMode] = useState<boolean>(() => localStorage.getItem("wb_dark") === "1");
  const desktop: DesktopToolHost = {
    plan: () => {
      if (planNote) throw Error("任务计划读取失败，请在任务计划页重新加载。");
      if (!plan) throw Error(planPath ? "任务计划尚未加载完成。" : "请先在任务计划页连接计划文件。");
      return plan;
    },
    settings: () => ({ theme: darkMode ? "dark" : "light", reduce_transparency: state.settings.reduceTransparency, player_dock: keepPlayerDock, music_rhythm: rhythmMode }),
    change: async (key, value) => {
      if (key === "theme") {
        localStorage.setItem("wb_dark", value === "dark" ? "1" : "0");
        setDarkMode(value === "dark");
      } else if (key === "reduce_transparency") await changeTransparency(value === "on");
      else if (key === "music_rhythm") {
        if (!setRhythmMode(value === "album" ? "album" : value === "fixed" ? "fixed" : "off")) throw Error("律动光效设置保存失败");
      } else {
        localStorage.setItem("wb_keep_player_dock", value === "on" ? "1" : "0");
        setKeepPlayerDock(value === "on");
      }
    },
    shortcut: async name => {
      if (name === "player") openMusicPlayer();
      else if (name === "quick_todo") openModal("todo");
      else if (name === "quick_schedule") openModal("schedule");
      else if (name === "quick_expense") openModal("txn");
      else await openWindowsSetting(name);
    },
  };
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", darkMode ? "dark" : "light");
    localStorage.setItem("wb_dark", darkMode ? "1" : "0");
  }, [darkMode]);
  const { plan, planPath, planNote, togglePlanTask, reloadPlan, choosePlanFile, selectingFile } = useTaskPlan(state.settings.taskFile, showToast, setTaskFile);
  const today = useToday();
  const [localSettingsVisit, setLocalSettingsVisit] = useState(0);
  const [permissionsSettingsVisit, setPermissionsSettingsVisit] = useState(0);
  const askBrief = useCallback((report: BriefReport) => {
    setPinnedBrief(report);
    setNavSection("Agent");
    setView("agent");
  }, [setNavSection, setView]);
  const openLocalModelSettings = useCallback(() => {
    setNavSection("设置");
    setView("settings");
    setLocalSettingsVisit(visit => visit + 1);
  }, [setNavSection, setView]);
  const openPermissionsSettings = useCallback(() => {
    setNavSection("设置");
    setView("settings");
    setPermissionsSettingsVisit(visit => visit + 1);
  }, [setNavSection, setView]);
  const navigateFromAgent = useCallback((target: import("./lib/types").ViewKey) => {
    if (target === "usage") setNavSection("用量中心");
    else if (target === "settings") setNavSection("设置");
    else setNavSection("工作台");
    setView(target);
  }, [setNavSection, setView]);
  useLayoutEffect(() => {
    if (!localSettingsVisit) return;
    const card = document.getElementById("local-model-settings");
    card?.scrollIntoView?.({ block: "nearest" });
    card?.querySelector("h2")?.focus({ preventScroll: true });
  }, [localSettingsVisit]);
  useLayoutEffect(() => {
    if (!permissionsSettingsVisit) return;
    const card = document.getElementById("agent-permissions-settings");
    card?.scrollIntoView?.({ block: "nearest" });
    card?.querySelector("h2")?.focus({ preventScroll: true });
  }, [permissionsSettingsVisit]);
  const agentProps = { desktop, initializing, runAgentAction, undoAgentAction, state, createRecord, removeRecord, showToast, onOpenLocalModelSettings: openLocalModelSettings, onOpenPermissionsSettings: openPermissionsSettings, onNavigateView: navigateFromAgent, pinnedBrief, onClearPinnedBrief: () => setPinnedBrief(null) };
  const sidePanelToggle = <button ref={sideToggle} type="button" className="agent-side-toggle" onClick={() => setSideOpen(value => !value)}
    title={t("Agent 侧边面板", "Agent side panel")} aria-label={t("Agent 侧边面板", "Agent side panel")} aria-expanded={sideOpen} aria-controls="agent-side-workspace">
    <Icon name="panel-right" size={17} />
  </button>;

  if (locked) return <LockScreen onUnlock={() => setLocked(false)} />;

  return (
    <div className={"app-shell" + (navigation.auxiliaryOpen ? " auxiliary-open" : "") + (hasDock ? " player-docked" : "") + (agentOpen && view !== "agent" ? " agent-open" : "")}>
      <BackgroundSurface target="app" active={!musicPlayerOpen} />
      <Sidebar navigation={navigation} applications={applications} onManageApps={() => dialogs.setAppsManage(true)} onOpenPlayer={() => setMusicPlayerOpen(true)} />

      <main className="main">
        <div className="topbar">
          <div className="topbar-identity chrome-surface">
            <h1 title={viewTitle(view, locale)}>{viewTitle(view, locale)}</h1>
            <TopbarClock />
          </div>
          <div className="topbar-actions chrome-surface" role="group" aria-label={t("快捷操作", "Quick actions")}>
            <button className="icon-btn" onClick={() => openModal("todo")} title={t("快速添加待办", "Quick add task")}><Icon name="plus" size={20} /></button>
            {view !== "agent" && (
              <button className={"agent-toggle" + (agentOpen ? " on" : "")} onClick={toggleAgent} title={t("Agent 抽屉", "Agent drawer")} aria-label={t("Agent 抽屉", "Agent drawer")} aria-pressed={agentOpen}>
                <img src={agentProfile.avatar || "/whale/avatar.png"} alt={agentProfile.name} />
                <Icon name="chat" size={16} />
              </button>
            )}
          </div>
        </div>

        {view === "today" && <TodayView renderDay={today} state={state} toggleTodo={toggleTodo} openModal={openModal} onAskBrief={askBrief} showToast={showToast} />}

        {view === "schedule" && (
          <ScheduleView renderDay={today} state={state} calCursor={calCursor} calSelected={calSelected}
            setCalCursor={setCalCursor} setCalSelected={setCalSelected}
            openModal={openModal} removeRecord={removeRecord} moveEvent={moveEvent} toggleTodo={toggleTodo}
            onOpenTimelineDay={openTimelineDay} onCreateTodo={dialogs.openTodo} onConvertToSchedule={dialogs.openSchedule}
            showToast={showToast} />
        )}

        {view === "timeline" && (
          <TimelineView today={today} selected={calSelected} events={state.schedule} todos={state.todo} onSelectDate={selectTimelineDate}
            openModal={openModal} onCreate={dialogs.openSchedule} onCreateTodo={dialogs.openTodo}
            toggleTodo={toggleTodo} removeRecord={removeRecord} onOpenCalendar={openCalendarDay} showToast={showToast} />
        )}

        {view === "todo" && (
          <TodoView renderDay={today} state={state} todoFilter={todoFilter} setTodoFilter={setTodoFilter} openModal={openModal} removeRecord={removeRecord} toggleTodo={toggleTodo} setTodoStatus={setTodoStatus} toggleFocus={toggleFocus}
            onOpenTimelineDay={openTimelineDay} onOpenCalendarDay={openCalendarDay} onConvertToSchedule={dialogs.openSchedule} showToast={showToast} />
        )}

        {view === "finance" && (
          <FinanceView renderDay={today} state={state} qType={qType} setQType={setQType} txnCat={txnCat} setTxnCat={setTxnCat} createRecord={createRecord} removeRecord={removeRecord} createAccount={createAccount} updateAccount={updateAccount} removeAccount={removeAccount} setBudget={setBudget} commitCsvImport={commitCsvImport} undoCsvImportBatch={undoCsvImportBatch} showToast={showToast} />
        )}

        {view === "journal" && <JournalView showToast={showToast} />}

        {view === "plan" && (
          <TaskCenter state={state}><PlanView plan={plan} planPath={planPath} planNote={planNote} togglePlanTask={togglePlanTask} onReload={reloadPlan}
            onChooseFile={choosePlanFile} selectingFile={selectingFile} /></TaskCenter>
        )}

        {view === "review" && <ReviewView state={state} showToast={showToast} />}

        {(view === "agent" || agentVisited) && (
          <AgentWorkspaceLayout open={sideOpen} hidden={view !== "agent"}
            main={<AgentView {...agentProps} renderDay={today} askSide={askSide} sidePanelToggle={sidePanelToggle}
              showPet={view === "agent"} petVisibility={petVisibility} />}
            side={<AgentSideWorkspace open={sideOpen} close={closeSide} request={sideRequest} agent={agentProps} />} />
        )}

        {view === "usage" && <UsageCenterView showToast={showToast} />}

        {view === "settings" && (
          <SettingsView keepPlayerDock={keepPlayerDock} onChangePlayerDock={changePlayerDock} rhythmMode={rhythmMode} onChangeRhythmMode={setRhythmMode} repairLegacyData={repairLegacyData} restoreBackup={restoreBackup} state={state} setBudget={setBudget} toggleReduce={toggleReduce} showToast={showToast} importRecords={importRecords} commitCsvImport={commitCsvImport} undoCsvImportBatch={undoCsvImportBatch} clearData={clearData} darkMode={darkMode} setDarkMode={setDarkMode} />
        )}
      </main>

      {agentOpen && view !== "agent" && (
        <aside className="agent-drawer">
          <AgentView {...agentProps} chatOnly renderDay={today} petVisibility={petVisibility} />
        </aside>
      )}
      {view !== "agent" && petOutsideAgent && createPortal(
        <PetOverlay profile={agentProfile} state={state} petEvent={null} visibility={petVisibility} onChatFocus={() => setView("agent")} />,
        document.body,
      )}

      <MusicPlayer open={musicPlayerOpen} showDock={hasDock} rhythmMode={rhythmMode} onClose={closeMusicPlayer} onOpen={openMusicPlayer} showToast={showToast} />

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
