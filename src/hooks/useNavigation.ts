import { useCallback, useEffect, useRef, useState } from "react";
import { ViewKey, TxnKind, todayStr } from "../lib/types";

export const JOURNAL_BEFORE_LEAVE_EVENT = "wb-before-leave-journal";
export const JOURNAL_LEAVE_CONFIRMED_EVENT = "wb-journal-leave-confirmed";
export const JOURNAL_LEAVE_CANCELLED_EVENT = "wb-journal-leave-cancelled";

/** 日记页确认“保存/放弃后继续离页”时调用；target 省略时沿用被阻断时记录的目标视图。 */
export function confirmJournalLeave(target?: ViewKey | null) {
  window.dispatchEvent(new CustomEvent(JOURNAL_LEAVE_CONFIRMED_EVENT, { detail: { target: target ?? null } }));
}

/** 日记页选择“留在页面”或关闭决策框时调用，清掉被阻断的过期目标。 */
export function cancelJournalLeave() {
  window.dispatchEvent(new Event(JOURNAL_LEAVE_CANCELLED_EVENT));
}

export function useNavigation(initialView: ViewKey = "today") {
  const [view, changeView] = useState<ViewKey>(initialView);
  const pendingJournalTargetRef = useRef<ViewKey | null>(null);
  useEffect(() => {
    const onConfirmed = (event: Event) => {
      const detail = (event as CustomEvent<{ target?: ViewKey | null }>).detail;
      const target = detail?.target ?? pendingJournalTargetRef.current;
      pendingJournalTargetRef.current = null;
      if (target && target !== "journal") changeView(target);
    };
    const onCancelled = () => {
      pendingJournalTargetRef.current = null;
    };
    window.addEventListener(JOURNAL_LEAVE_CONFIRMED_EVENT, onConfirmed);
    window.addEventListener(JOURNAL_LEAVE_CANCELLED_EVENT, onCancelled);
    return () => {
      window.removeEventListener(JOURNAL_LEAVE_CONFIRMED_EVENT, onConfirmed);
      window.removeEventListener(JOURNAL_LEAVE_CANCELLED_EVENT, onCancelled);
    };
  }, []);
  const setView = useCallback((next: ViewKey): boolean => {
    if (next === "journal") {
      pendingJournalTargetRef.current = null;
    } else {
      // 先记录目标：日记页可能 preventDefault 并弹出离页决策框，等用户确认后再继续导航。
      pendingJournalTargetRef.current = next;
      const allowed = window.dispatchEvent(
        new CustomEvent(JOURNAL_BEFORE_LEAVE_EVENT, { cancelable: true, detail: { target: next } }),
      );
      if (!allowed) return false;
      pendingJournalTargetRef.current = null;
    }
    changeView(next);
    return true;
  }, []);
  const openUsage = useCallback(() => {
    if (setView("usage")) setNavSection("用量中心");
  }, [setView]);
  const [navOpen, setNavOpen] = useState<Record<string, boolean>>({});
  const [navSection, setNavSection] = useState("工作台");
  const [compactNav, setCompactNav] = useState(() => window.matchMedia?.("(max-width: 1000px)").matches ?? false);
  const [compactExpanded, setCompactExpanded] = useState(false);
  useEffect(() => {
    const query = window.matchMedia?.("(max-width: 1000px)");
    if (!query) return;
    const change = () => { setCompactNav(query.matches); setCompactExpanded(false); };
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  const auxiliaryOpen = ["工作台", "常用应用", "应用"].includes(navSection)
    && (navOpen[navSection] ?? true) && (!compactNav || compactExpanded);
  const selectNavSection = (section: string) => {
    if (section === navSection) {
      if (compactNav) {
        setCompactExpanded(!auxiliaryOpen);
        setNavOpen(previous => ({ ...previous, [section]: !auxiliaryOpen }));
      } else setNavOpen(previous => ({ ...previous, [section]: !auxiliaryOpen }));
    } else {
      setNavSection(section);
      setCompactExpanded(compactNav && (navOpen[section] ?? true));
    }
  };
  const [catOpen, setCatOpen] = useState<Record<string, boolean>>({});
  const [musicOpen, setMusicOpen] = useState(false);
  const [calCursor, setCalCursor] = useState(new Date());
  const [calSelected, setCalSelected] = useState<string>(todayStr());
  const [todoFilter, setTodoFilter] = useState("all");
  const [txnCat, setTxnCat] = useState("全部");
  const [qType, setQType] = useState<TxnKind>("支出");
  const [agentOpen, setAgentOpen] = useState<boolean>(() => localStorage.getItem("wb_agent_open") !== "0");
  const toggleAgent = useCallback(() => {
    setAgentOpen((v) => {
      localStorage.setItem("wb_agent_open", v ? "0" : "1");
      return !v;
    });
  }, []);

  return { view, setView, openUsage, navOpen, setNavOpen, navSection, setNavSection, auxiliaryOpen, selectNavSection, compactNav, setCompactExpanded, catOpen, setCatOpen, musicOpen, setMusicOpen, calCursor, setCalCursor, calSelected, setCalSelected, todoFilter, setTodoFilter, txnCat, setTxnCat, qType, setQType, agentOpen, setAgentOpen, toggleAgent };
}
