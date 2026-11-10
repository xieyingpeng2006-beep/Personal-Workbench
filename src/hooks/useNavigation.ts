import { useCallback, useEffect, useState } from "react";
import { ViewKey, TxnKind, todayStr } from "../lib/types";

export function useNavigation() {
  const [view, setView] = useState<ViewKey>("today");
  const [usageStart, setUsageStart] = useState<"local" | "settings">("local");
  const openUsage = useCallback((start: "local" | "settings" = "local") => {
    setUsageStart(start);
    setNavSection("用量中心");
    setView("usage");
  }, []);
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

  return { view, setView, usageStart, openUsage, navOpen, setNavOpen, navSection, setNavSection, auxiliaryOpen, selectNavSection, compactNav, setCompactExpanded, catOpen, setCatOpen, musicOpen, setMusicOpen, calCursor, setCalCursor, calSelected, setCalSelected, todoFilter, setTodoFilter, txnCat, setTxnCat, qType, setQType, agentOpen, setAgentOpen, toggleAgent };
}
