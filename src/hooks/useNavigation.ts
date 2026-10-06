import { useCallback, useState } from "react";
import { ViewKey, TxnKind, todayStr } from "../lib/types";

export function useNavigation() {
  const [view, setView] = useState<ViewKey>("today");
  const [navOpen, setNavOpen] = useState<Record<string, boolean>>({});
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

  return { view, setView, navOpen, setNavOpen, catOpen, setCatOpen, musicOpen, setMusicOpen, calCursor, setCalCursor, calSelected, setCalSelected, todoFilter, setTodoFilter, txnCat, setTxnCat, qType, setQType, agentOpen, setAgentOpen, toggleAgent };
}
