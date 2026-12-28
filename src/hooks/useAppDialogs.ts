import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, ViewKey, money, type ScheduleDraft, type TodoDraft } from "../lib/types";
import { todoLocation } from "../lib/todoTiming";

export function useAppDialogs(state: AppState, setView: (view: ViewKey) => void) {
  const [modal, setModal] = useState<{ type: "schedule" | "todo" | "txn"; id?: string; parentId?: string; scheduleDraft?: ScheduleDraft; todoDraft?: TodoDraft } | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const [appsManage, setAppsManage] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  /* 快捷键：⌘/Ctrl+K 全局搜索；⌘/Ctrl+Shift+M 快速记账；? 快捷键面板；Esc 关闭 */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || (e.target instanceof Element && e.target.closest("dialog:modal"))) return;
      const k = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && k === "k") {
        e.preventDefault();
        setSearchOpen((v) => !v);
        setSearchQuery("");
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && k === "m") {
        e.preventDefault();
        setView("finance");
      } else if (e.key === "?") {
        e.preventDefault();
        setHelpOpen((v) => !v);
      } else if (e.key === "Escape") {
        setSearchOpen(false);
        setHelpOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setView]);

  const openModal = useCallback((type: "schedule" | "todo" | "txn", id?: string, parentId?: string) => setModal({ type, id, parentId }), []);
  const openSchedule = useCallback((scheduleDraft: ScheduleDraft) => setModal({ type: "schedule", scheduleDraft }), []);
  const openTodo = useCallback((todoDraft: TodoDraft) => setModal({ type: "todo", todoDraft }), []);
  const closeModal = useCallback(() => setModal(null), []);
  /* 全局搜索结果 */
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const hit = (...fields: (string | number)[]) => fields.some((f) => String(f ?? "").toLowerCase().includes(q));
    const out: { type: string; icon: string; title: string; sub: string; action: () => void }[] = [];
    for (const x of state.todo) {
      if (out.length === 40) break;
      const loc = todoLocation(x);
      if (hit(x.标题, x.备注, x.优先级, loc)) out.push({ type: "待办", icon: "check", title: x.标题, sub: `${x.状态} · ${x.优先级} · ${x.截止日期 || "无截止"}${loc ? " · " + loc : ""}`, action: () => { setView("todo"); setSearchOpen(false); } });
    }
    for (const x of state.schedule) {
      if (out.length === 40) break;
      if (hit(x.标题, x.备注, x.地点)) out.push({ type: "日程", icon: "cal", title: x.标题, sub: `${x.日期} ${x.开始时间 || ""}${x.地点 ? " · " + x.地点 : ""}`, action: () => { setView("schedule"); setSearchOpen(false); } });
    }
    for (const x of state.txn) {
      if (out.length === 40) break;
      if (hit(x.备注, x.分类, x.账户, x.金额)) out.push({ type: "资金", icon: "wallet", title: x.备注 || x.分类, sub: `${x.类型} ${money(x.金额)} · ${x.分类} · ${x.日期}`, action: () => { setView("finance"); setSearchOpen(false); } });
    }
    return out;
  }, [searchQuery, state.todo, state.schedule, state.txn, setView]);

  return { modal, openModal, openSchedule, openTodo, closeModal, appsManage, setAppsManage, searchOpen, setSearchOpen, searchQuery, setSearchQuery, searchResults, searchInputRef, helpOpen, setHelpOpen };
}
