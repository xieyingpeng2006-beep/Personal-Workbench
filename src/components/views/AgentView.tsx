import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { RequestScope } from "../../lib/requests";
import { AgentStream, type ToolCallRaw, type ToolDoneResp } from "../../lib/agentStream";
import { AppState, Priority, TxnKind, todayStr, addDays, monthStr, fmtCn, money, RecordInput } from "../../lib/types";
import { Icon } from "../../lib/icons";
import { newId } from "../../lib/constants";
import { recordAgentAction, listAgentActions, markActionUndone, AgentAction, recordUsage, getUsageStats, saveMemory, listMemory } from "../../lib/db";
import { TOOL_DEFS, L2_TOOLS, toolPreview, UndoPayload } from "../../lib/tools";
import { Tag } from "../ui";
import { PetOverlay, PetMenuPanel, petAnim, WHISPERS, ActionItem } from "../PetOverlay";

interface ChatAttachment {
  name: string;
  mime: string;
  kind: "image" | "text" | "other";
  dataUrl?: string;
  text?: string;
}
type ChatMessage = { role: "user" | "assistant"; content: string; images?: string[]; img?: string };
const ChatHistory = memo(function ChatHistory({ chat }: { chat: ChatMessage[] }) {
  return <>{chat.map((m, i) => (
    <div className={"chat-bubble " + m.role} key={i}>
      {m.img && <img src={m.img} className="chat-state-img" alt="" />}
      {m.images && m.images.length > 0 && <div className="chat-images">
        {m.images.map((src, j) => <img src={src} key={j} className="chat-img" alt="附件图片" />)}
      </div>}
      <div className="chat-content">{m.content}</div>
    </div>
  ))}</>;
});
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  onresult: ((e: SpeechEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}
interface SpeechEventLike {
  results: { length: number; [i: number]: { [j: number]: { transcript: string } } };
}

export function AgentView(props: {
  state: AppState;
  createRecord: (kind: "schedule" | "todo" | "txn", obj: RecordInput) => Promise<string>;
  updateRecord: (kind: "schedule" | "todo" | "txn", id: string, patch: object) => Promise<void>;
  removeRecord: (kind: "schedule" | "todo" | "txn", id: string) => Promise<void>;
  setBudget: (v: number) => Promise<void>;
  showToast: (msg: string, undo?: () => void) => void;
  showPet?: boolean;
}) {
  const { state, createRecord, updateRecord, removeRecord, setBudget, showToast, showPet } = props;
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasKey, setHasKey] = useState(false);
  const [listening, setListening] = useState(false);
  const [pending, setPending] = useState<{ previews: string[]; toolCalls: ToolCallRaw[] } | null>(null);
  const [audit, setAudit] = useState<AgentAction[]>([]);
  const [showAudit, setShowAudit] = useState(false);
  const [usage, setUsage] = useState({ calls: 0, token_in: 0, token_out: 0 });
  const [streamingText, setStreamingText] = useState("");
  const historyRef = useRef<Record<string, unknown>[]>([]);
  const listRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recogRef = useRef<unknown>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const balanceRequests = useRef(new RequestScope());
  const actionEpoch = useRef(0);
  const confirming = useRef(false);
  const streamRef = useRef<AgentStream | null>(null);
  const mountedRef = useRef(false);
  const memoriesRef = useRef<string[]>([]);

  /* —— 宠物工作状态联动（FR-08）：thinking / success / error 事件 —— */
  const [petEvent, setPetEvent] = useState<{ type: "thinking" | "success" | "error"; seq: number } | null>(null);
  const petSeq = useRef(0);
  const firePet = useCallback((type: "thinking" | "success" | "error") => {
    petSeq.current += 1;
    setPetEvent({ type, seq: petSeq.current });
  }, []);

  /* 鲸鱼娘立绘气泡：实时数据台词，点击立绘或每 10s 轮换 */
  const [bubbleIdx, setBubbleIdx] = useState(0);
  const [wVideo, setWVideo] = useState("idle");
  const [wLoop, setWLoop] = useState(true);
  const [wBubble, setWBubble] = useState<string | null>(null);
  const [petMenu, setPetMenu] = useState<{ x: number; y: number } | null>(null);
  const wBubbleTimer = useRef<number | null>(null);
  const showWBubble = useCallback((text: string, ms = 6000) => {
    setWBubble(text);
    if (wBubbleTimer.current) clearTimeout(wBubbleTimer.current);
    wBubbleTimer.current = window.setTimeout(() => setWBubble(null), ms);
  }, []);
  const bubbleDay = todayStr(), bubbleMonth = monthStr();
  const expW = useMemo(() => state.txn.filter((x) => (x.日期 || "").slice(0, 7) === bubbleMonth && x.类型 === "支出")
    .reduce((s, x) => s + (+x.金额 || 0), 0), [state.txn, bubbleMonth]);
  const budgetW = +state.settings.budget || 0;
  const pctW = budgetW ? Math.min(100, Math.round((expW / budgetW) * 100)) : 0;
  const odW = useMemo(() => state.todo.filter((x) => x.状态 !== "已完成" && x.状态 !== "已取消" && x.截止日期 && x.截止日期 < bubbleDay).length, [state.todo, bubbleDay]);
  const tdW = useMemo(() => state.todo.filter((x) => x.状态 !== "已取消" && x.截止日期 === bubbleDay && x.状态 !== "已完成").length, [state.todo, bubbleDay]);
  const petBubbles = [
    "主人，欢迎回来～今天想从哪里开始？",
    budgetW ? `本月已支出 ${money(expW)}，预算用了 ${pctW}% 哦` : `本月已支出 ${money(expW)} 哦`,
    odW > 0 ? `有 ${odW} 项待办逾期啦，呜…快去处理嘛` : "待办全部清空，主人真棒！",
    tdW > 0 ? `今天还有 ${tdW} 件事等着我们呢` : "今天没有待办，可以一起摸鱼吗？",
  ];
  useEffect(() => {
    const t = window.setInterval(() => setBubbleIdx((i) => i + 1), 10000);
    return () => window.clearInterval(t);
  }, []);

  /* —— 欢迎页中心鲸鱼娘：与浮宠同一套右键菜单（Word APP3 需求1） —— */
  const onWelcomeCommand = (cmd: string, item?: ActionItem) => {
    setPetMenu(null);
    if (cmd === "open") showWBubble("已经在工作台里啦～");
    else if (cmd === "balance") {
      showWBubble("余额查询中…");
      const requestId = balanceRequests.current.start();
      balanceRequests.current.invoke<string>(requestId, "get_balance", {})
        .then((b) => { if (balanceRequests.current.isCurrent(requestId)) showWBubble(`余额（💰）${b}`); })
        .catch((e) => { if (balanceRequests.current.isCurrent(requestId)) showWBubble("余额查询失败：" + String(e)); });
    } else if (cmd === "whisper") showWBubble(WHISPERS[Math.floor(Math.random() * WHISPERS.length)]);
    else if (cmd === "chat") inputRef.current?.focus();
    else if (cmd === "home") showWBubble("我常驻在欢迎页哦～");
    else if (cmd === "item" && item) {
      showWBubble(item.line);
      setWLoop(!!item.loop);
      setWVideo(item.video);
    }
  };

  /* 输入框自适应高度：随内容增高，上限 140px，发送后回落 */
  useEffect(() => {
    const ta = inputRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 140) + "px";
  }, [input]);

  useEffect(() => {
    let active = true;
    invoke<boolean>("has_api_key").then((value) => { if (active) setHasKey(value); }).catch((error) => { if (active) { setHasKey(false); showToast("密钥读取失败：" + String(error)); } });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [chat, loading, pending, streamingText]);

  const buildSystem = (): Record<string, unknown> => ({
    role: "system",
    content:
      "你是「个人工作台」的内置助手，可以调用工具查询或修改用户的日程、待办、资金数据。" +
      "当用户要求创建/修改/记账/完成任务时，调用对应工具；纯咨询时直接回答。" +
      "回答用简洁中文。日期用 YYYY-MM-DD 格式。" +
      "【重要】禁止删除账户、清空全部数据等不可逆操作；若用户要求此类操作，只提示用户到「设置」手动处理，绝不调用工具执行。",
  });

  const buildContextMsg = (): Record<string, unknown> => {
    const today = todayStr();
    const todays = state.schedule.filter((e) => e.日期 === today).map((e) => `${e.开始时间 || "?"} ${e.标题}`).join("；") || "无";
    const overdue = state.todo.filter((x) => x.状态 !== "已完成" && x.状态 !== "已取消" && x.截止日期 && x.截止日期 < today).map((x) => x.标题).join("；") || "无";
    const mt = state.txn.filter((x) => (x.日期 || "").slice(0, 7) === monthStr());
    const inc = mt.filter((x) => x.类型 === "收入").reduce((s, x) => s + (+x.金额 || 0), 0);
    const exp = mt.filter((x) => x.类型 === "支出").reduce((s, x) => s + (+x.金额 || 0), 0);
    const mems = memoriesRef.current.slice(0, 3);
    return { role: "user", content: `当前状态快照——今天 ${fmtCn(today)}；今日日程：${todays}；逾期待办：${overdue}；本月收入 ${money(inc)}，支出 ${money(exp)}，预算 ${money(state.settings.budget)}。${mems.length ? "用户记忆：" + mems.join("；") + "。" : ""}` };
  };

  const executeTool = async (name: string, args: Record<string, unknown>): Promise<{ result: string; undo_payload: UndoPayload | null }> => {
    const s = (v: unknown) => String(v ?? "");
    switch (name) {
      case "query_todo": {
        const list = state.todo.filter((x) => args.status && args.status !== "全部" ? x.状态 === args.status : true);
        const text = list.map((x) => `- ${x.标题}（${x.优先级}/${x.状态}${x.截止日期 ? "，截止" + x.截止日期 : ""}）`).join("\n");
        return { result: text || "无待办", undo_payload: null };
      }
      case "query_schedule": {
        const today = todayStr();
        const list = state.schedule
          .filter((x) => (args.date ? x.日期 === args.date : x.日期 >= today))
          .sort((a, b) => a.日期.localeCompare(b.日期));
        const text = list.slice(0, 20).map((x) => `- ${x.日期} ${x.开始时间 || ""} ${x.标题}${x.地点 ? " @" + x.地点 : ""}`).join("\n");
        return { result: text || "无日程", undo_payload: null };
      }
      case "get_budget_status": {
        const mt = state.txn.filter((x) => (x.日期 || "").slice(0, 7) === monthStr());
        const inc = mt.filter((x) => x.类型 === "收入").reduce((a, x) => a + (+x.金额 || 0), 0);
        const exp = mt.filter((x) => x.类型 === "支出").reduce((a, x) => a + (+x.金额 || 0), 0);
        const budget = +state.settings.budget || 0;
        const pct = budget ? Math.round((exp / budget) * 100) : 0;
        return { result: `本月收入 ${money(inc)}，支出 ${money(exp)}，预算 ${money(budget)}（已用 ${pct}%，剩余 ${money(budget - exp)}）`, undo_payload: null };
      }
      case "create_todo": {
        const id = await createRecord("todo", { 标题: s(args.标题), 优先级: (args.优先级 as Priority) || "P2", 截止日期: s(args.截止日期), 状态: "待办", 备注: "", parent_id: "", focus: false });
        return { result: "已创建待办", undo_payload: { kind: "todo", op: "create", id } };
      }
      case "complete_todo": {
        const t = state.todo.find((x) => x.标题 === args.标题 && x.状态 !== "已完成");
        if (!t) return { result: `未找到「${args.标题}」或已完成`, undo_payload: null };
        await updateRecord("todo", t.id, { 状态: "已完成" });
        return { result: `已完成「${t.标题}」`, undo_payload: { kind: "todo", op: "update", id: t.id, before: { 状态: t.状态 } } };
      }
      case "create_schedule": {
        const id = await createRecord("schedule", { 标题: s(args.标题), 日期: s(args.日期) || todayStr(), 开始时间: s(args.开始时间), 结束时间: "", 全天: false, 地点: s(args.地点), 备注: "", remind: false });
        return { result: "已创建日程", undo_payload: { kind: "schedule", op: "create", id } };
      }
      case "add_txn": {
        const id = await createRecord("txn", { 类型: (args.类型 as TxnKind) || "支出", 金额: Number(args.金额) || 0, 分类: s(args.分类) || "其他", 账户: "现金", 日期: todayStr(), 备注: s(args.备注) });
        return { result: "已记账", undo_payload: { kind: "txn", op: "create", id } };
      }
      case "set_budget": {
        const v = Number(args.金额) || 0;
        const prev = +state.settings.budget || 0;
        await setBudget(v);
        return { result: `已设置本月预算 ¥${v}`, undo_payload: { kind: "settings", op: "update", id: "budget", before: { budget: prev } } };
      }
      case "delete_todo": {
        const t = state.todo.find((x) => x.标题 === args.标题);
        if (!t) return { result: `未找到「${args.标题}」`, undo_payload: null };
        const snapshot = { 标题: t.标题, 优先级: t.优先级, 截止日期: t.截止日期, 状态: t.状态, 备注: t.备注, parent_id: t.parent_id, focus: t.focus };
        await removeRecord("todo", t.id);
        return { result: `已删除待办「${t.标题}」`, undo_payload: { kind: "todo", op: "restore", id: t.id, before: snapshot } };
      }
      case "find_free_slot": {
        const day = s(args.日期) || todayStr();
        const busy = state.schedule.filter((x) => x.日期 === day && !x.全天 && x.开始时间 && x.结束时间)
          .map((x) => ({ s: x.开始时间, e: x.结束时间 }))
          .sort((a, b) => a.s.localeCompare(b.s));
        const slots = ["09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00", "18:00", "19:00", "20:00"];
        const free = slots.filter((st) => !busy.some((b) => st >= b.s && st < b.e));
        return { result: `${day} 可用的候选时段：${free.join("、") || "全天已排满"}`, undo_payload: null };
      }
      case "search_memory": {
        const kw = s(args.关键词).trim();
        const all = await listMemory();
        const hits = kw ? all.filter((m) => m.content.includes(kw)) : all.slice(0, 5);
        return { result: hits.length ? hits.map((m) => `- ${m.content}`).join("\n") : "无相关记忆", undo_payload: null };
      }
      case "save_memory": {
        const content = s(args.内容).trim();
        if (!content) return { result: "内容为空", undo_payload: null };
        await saveMemory(content);
        memoriesRef.current = [content, ...memoriesRef.current].slice(0, 50);
        return { result: "已记住", undo_payload: null };
      }
      default:
        return { result: "未知工具：" + name, undo_payload: null };
    }
  };

  const applyUndo = async (p: UndoPayload) => {
    if (p.kind === "settings") {
      await setBudget(Number(p.before?.budget) || 0);
    } else if (p.op === "create") {
      await removeRecord(p.kind as "schedule" | "todo" | "txn", p.id);
    } else if (p.op === "update") {
      await updateRecord(p.kind as "schedule" | "todo" | "txn", p.id, p.before || {});
    } else if (p.op === "restore") {
      await createRecord(p.kind as "schedule" | "todo" | "txn", p.before as never);
    }
  };

  /* 本地规则模式：确定性解析，不依赖 LLM（无 Key 兜底） */
  const ruleMode = async (q: string): Promise<string | null> => {
    const t = q.trim();
    if (!t) return null;
    const today = todayStr();
    let m = t.match(/(记一笔|记账|花了|花|支出|消费|收入|赚了?|入账)[:：\s]*(\d+(?:\.\d+)?)\s*(?:元|块|¥)?\s*([\u4e00-\u9fa5A-Za-z]*)/);
    if (m) {
      const isIncome = /收入|赚|入账/.test(m[1]);
      const amount = parseFloat(m[2]);
      const category = m[3] || "其他";
      const id = await createRecord("txn", { 类型: isIncome ? "收入" : "支出", 金额: amount, 分类: category, 账户: "现金", 日期: today, 备注: "" });
      showToast(`已${isIncome ? "收入" : "支出"} ${money(amount)}（${category}）`, () => removeRecord("txn", id));
      return `已${isIncome ? "收入" : "支出"} ${money(amount)}（${category}），可撤销。`;
    }
    m = t.match(/(?:建|添加|新建|加).{0,4}待办[:：\s]*(.+)/);
    if (m) {
      const title = m[1].trim();
      const id = await createRecord("todo", { 标题: title, 优先级: "P2", 截止日期: "", 状态: "待办", 备注: "", parent_id: "", focus: false });
      showToast(`已创建待办「${title}」`, () => removeRecord("todo", id));
      return `已创建待办「${title}」，可撤销。`;
    }
    if (/今天|日程|安排/.test(t)) {
      const evs = state.schedule.filter((e) => e.日期 === today);
      return evs.length ? "今日日程：" + evs.map((e) => `${e.开始时间 || ""} ${e.标题}`).join("；") : "今天暂无日程。";
    }
    if (/预算|收支|花了多少|还剩/.test(t)) {
      const mt = state.txn.filter((x) => (x.日期 || "").slice(0, 7) === monthStr());
      const inc = mt.filter((x) => x.类型 === "收入").reduce((a, x) => a + (+x.金额 || 0), 0);
      const exp = mt.filter((x) => x.类型 === "支出").reduce((a, x) => a + (+x.金额 || 0), 0);
      const budget = +state.settings.budget || 0;
      return `本月收入 ${money(inc)}，支出 ${money(exp)}，预算 ${money(budget)}（已用 ${budget ? Math.round((exp / budget) * 100) : 0}%）。`;
    }
    if (/待办|任务/.test(t)) {
      const list = state.todo.filter((x) => x.状态 !== "已完成" && x.状态 !== "已取消");
      return list.length ? "待办清单：\n" + list.map((x) => `- ${x.标题}（${x.优先级}${x.截止日期 ? "，截止" + x.截止日期 : ""}）`).join("\n") : "暂无待办。";
    }
    return null;
  };

  const loadAudit = async () => { try { setAudit(await listAgentActions()); } catch { /* ignore */ } };
  const loadUsage = async () => { try { setUsage(await getUsageStats()); } catch { /* ignore */ } };

  const handleDone = async (result: ToolDoneResp, current: () => boolean) => {
    if (!current()) return;
    void recordUsage({ token_in: result.usage?.token_in || 0, token_out: result.usage?.token_out || 0, latency_ms: 0, ok: true }).then(() => { if (mountedRef.current) void loadUsage(); }).catch((error) => console.error("记录用量失败", error));
    if (result.tool_calls && result.tool_calls.length) {
      historyRef.current.push({ role: "assistant", content: result.content || null, tool_calls: result.tool_calls });
      const l0 = result.tool_calls.filter((tc) => !L2_TOOLS.has(tc.function.name));
      const l2 = result.tool_calls.filter((tc) => L2_TOOLS.has(tc.function.name));
      for (const tc of l0) {
        if (!current()) return;
        const { result: r } = await executeTool(tc.function.name, JSON.parse(tc.function.arguments || "{}"));
        if (!current()) return;
        historyRef.current.push({ role: "tool", tool_call_id: tc.id, content: r });
      }
      if (!current()) return;
      setStreamingText("");
      if (l2.length) {
        const previews = l2.map((tc) => toolPreview(tc.function.name, JSON.parse(tc.function.arguments || "{}")));
        setPending({ previews, toolCalls: l2 });
        setLoading(false);
        return;
      }
      runStream();
    } else {
      const text = result.content || "";
      historyRef.current.push({ role: "assistant", content: text });
      setChat((m) => [...m, { role: "assistant", content: text }]);
      setStreamingText("");
      setLoading(false);
      firePet("success");
    }
  };

  const runStream = () => {
    if (!streamRef.current) { showToast("Agent 尚未就绪，请稍后重试"); return; }
    setLoading(true);
    setStreamingText("");
    firePet("thinking");
    streamRef.current.start(structuredClone(historyRef.current), TOOL_DEFS, {
      delta: (text) => setStreamingText((value) => value + text),
      done: (result, current) => handleDoneRef.current(result, current),
      error: (error) => {
        void recordUsage({ token_in: 0, token_out: 0, latency_ms: 0, ok: false }).then(() => { if (mountedRef.current) void loadUsage(); }).catch((e) => console.error("记录用量失败", e));
        const msg = "请求失败：" + String(error);
        // Failed/cancelled generations must not leave unmatched tool_calls in history.
        historyRef.current = [];
        setPending(null);
        setChat((messages) => [...messages, { role: "assistant", content: msg, img: "/whale/error.png" }]);
        setStreamingText("");
        setLoading(false);
        firePet("error");
      },
    });
  };

  const stopStream = () => {
    actionEpoch.current++;
    streamRef.current?.cancel();
    historyRef.current = [];
    setPending(null);
    setStreamingText("");
    setLoading(false);
  };

  const handleDoneRef = useRef(handleDone);
  handleDoneRef.current = handleDone;
  useEffect(() => {
    mountedRef.current = true;
    const stream = new AgentStream();
    streamRef.current = stream;
    return () => {
      mountedRef.current = false;
      actionEpoch.current++;
      stream.dispose();
      balanceRequests.current.cancel();
      if (streamRef.current === stream) streamRef.current = null;
      (recogRef.current as SpeechRecognitionLike | null)?.stop();
    };
  }, []);

  const processFile = (file: File): Promise<ChatAttachment> =>
    new Promise((resolve) => {
      if (file.size > 5 * 1024 * 1024) { resolve({ name: file.name, mime: file.type, kind: "other" }); return; }
      const reader = new FileReader();
      if (file.type.startsWith("image/")) {
        reader.onerror = () => resolve({ name: file.name, mime: file.type, kind: "other" });
        reader.onabort = reader.onerror;
        reader.onload = () => resolve({ name: file.name, mime: file.type, kind: "image", dataUrl: String(reader.result) });
        reader.readAsDataURL(file);
      } else if (/\.(txt|md|csv|json|log)$/i.test(file.name) || file.type.startsWith("text/")) {
        reader.onerror = () => resolve({ name: file.name, mime: file.type, kind: "other" });
        reader.onabort = reader.onerror;
        reader.onload = () => resolve({ name: file.name, mime: file.type, kind: "text", text: String(reader.result).slice(0, 20000) });
        reader.readAsText(file);
      } else {
        resolve({ name: file.name, mime: file.type, kind: "other" });
      }
    });

  const onFilesSelected = async (files: FileList | null) => {
    if (!files || !files.length) return;
    const results: ChatAttachment[] = [];
    for (const f of Array.from(files)) results.push(await processFile(f));
    setAttachments((a) => [...a, ...results].slice(0, 5));
  };

  const toggleVoice = () => {
    const W = window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike; SpeechRecognition?: new () => SpeechRecognitionLike };
    const SR = W.SpeechRecognition || W.webkitSpeechRecognition;
    if (!SR) { showToast("当前环境不支持语音识别"); return; }
    if (listening) { (recogRef.current as SpeechRecognitionLike)?.stop(); setListening(false); return; }
    const rec = new SR();
    rec.lang = "zh-CN";
    rec.interimResults = false;
    rec.onresult = (e: SpeechEventLike) => {
      let text = "";
      for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
      setInput((v) => (v ? v + " " : "") + text);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recogRef.current = rec;
    rec.start();
    setListening(true);
  };

  const send = async () => {
    const q = input.trim();
    if ((!q && attachments.length === 0) || loading || pending) return;
    let textPart = q;
    for (const a of attachments.filter((x) => x.kind === "text" && x.text)) {
      textPart += `\n\n[附件：${a.name}]\n${a.text}`;
    }
    const images = attachments.filter((x) => x.kind === "image" && x.dataUrl);
    setChat((m) => [...m, { role: "user", content: textPart || "（图片）", images: images.map((x) => x.dataUrl!) }]);
    setInput("");
    setAttachments([]);
    if (!hasKey) {
      try {
        const reply = await ruleMode(textPart) || "未识别该指令。规则模式支持：\n· 记一笔 X 元 Y（记账）\n· 建待办 X\n· 今天安排 / 待办 / 预算（查询）";
        setChat((m) => [...m, { role: "assistant", content: reply }]);
        firePet("success");
      } catch (error) { showToast("执行失败：" + String(error)); }
      return;
    }
    if (historyRef.current.length === 0) {
      historyRef.current.push(buildSystem());
      historyRef.current.push(buildContextMsg());
    }
    let content: string | Array<Record<string, unknown>> = textPart;
    if (images.length > 0) {
      content = [{ type: "text", text: textPart || "请看这些图片" }];
      for (const img of images) content.push({ type: "image_url", image_url: { url: img.dataUrl! } });
    }
    historyRef.current.push({ role: "user", content });
    runStream();
  };

  const confirmPending = async () => {
    if (!pending || confirming.current) return;
    confirming.current = true;
    const epoch = actionEpoch.current;
    const current = () => mountedRef.current && actionEpoch.current === epoch;
    setLoading(true);
    try {
      const undos: { payload: UndoPayload; actionId: string }[] = [];
      const results: string[] = [];
      for (const tc of pending.toolCalls) {
        if (!current()) return;
        const args = JSON.parse(tc.function.arguments || "{}");
        const { result, undo_payload } = await executeTool(tc.function.name, args);
        if (!current()) return;
        historyRef.current.push({ role: "tool", tool_call_id: tc.id, content: result });
        results.push(result);
        if (undo_payload) {
          const actionId = newId();
          await recordAgentAction({
            id: actionId, tool: tc.function.name, level: "L2",
            args_json: tc.function.arguments || "{}",
            preview: toolPreview(tc.function.name, args),
            undo_payload: JSON.stringify(undo_payload),
            status: "executed", created_at: Date.now(), executed_at: Date.now(), undone_at: null,
          });
          undos.push({ payload: undo_payload, actionId });
        }
      }
      if (!current()) return;
      setPending(null);
      loadAudit();
      if (undos.length) {
        showToast("已执行：" + results.join("；"), () => {
          void (async () => {
            try {
              for (const u of undos.slice().reverse()) {
                await applyUndo(u.payload);
                await markActionUndone(u.actionId);
              }
              loadAudit();
            } catch (error) { showToast("撤销失败：" + String(error)); }
          })();
        });
      } else {
        showToast("已执行：" + results.join("；"));
      }
      runStream();
    } catch (error) { if (current()) { setPending(null); setLoading(false); showToast("执行失败：" + String(error)); } }
    finally { confirming.current = false; }
  };

  const cancelPending = () => {
    if (!pending) return;
    for (const tc of pending.toolCalls) historyRef.current.push({ role: "tool", tool_call_id: tc.id, content: "用户取消了此操作" });
    setPending(null);
    showToast("已取消");
    runStream();
  };

  useEffect(() => {
    loadAudit(); loadUsage();
    listMemory().then((ms) => { memoriesRef.current = ms.map((m) => m.content); }).catch(() => {});
  }, []);

  const rollbackAction = async (a: AgentAction) => {
    if (!a.undo_payload) return;
    try {
      await applyUndo(JSON.parse(a.undo_payload) as UndoPayload);
      await markActionUndone(a.id);
      showToast("已回滚：" + a.preview);
      loadAudit();
    } catch (e) {
      showToast("回滚失败：" + String(e));
    }
  };

  const genWeekly = async () => {
    if (loading || pending) return;
    const today = todayStr();
    const weekStart = addDays(today, -6);
    const evs = state.schedule.filter((e) => e.日期 >= weekStart && e.日期 <= today);
    const done = state.todo.filter((x) => x.状态 === "已完成");
    const mt = state.txn.filter((x) => x.日期 >= weekStart && x.日期 <= today);
    const inc = mt.filter((x) => x.类型 === "收入").reduce((a, x) => a + (+x.金额 || 0), 0);
    const exp = mt.filter((x) => x.类型 === "支出").reduce((a, x) => a + (+x.金额 || 0), 0);
    const prompt = `请生成本周（${weekStart} 至 ${today}）生活周报，包括：1. 日程情况（共 ${evs.length} 条${evs.length ? "：" + evs.map((e) => e.标题).join("、") : ""}）；2. 待办完成情况（已完成 ${done.length} 条）；3. 收支概况（收入 ${money(inc)}，支出 ${money(exp)}，预算 ${money(+state.settings.budget || 0)}）；4. 给出下周建议。用简洁中文分点输出。`;
    setChat((m) => [...m, { role: "user", content: "📊 生成周报" }]);
    if (!hasKey) {
      try {
        const reply = await ruleMode(prompt) || "规则模式暂不支持周报生成，请配置 DeepSeek Key 后使用。";
        setChat((m) => [...m, { role: "assistant", content: reply }]);
      } catch (error) { showToast("执行失败：" + String(error)); }
      return;
    }
    if (historyRef.current.length === 0) {
      historyRef.current.push(buildSystem());
      historyRef.current.push(buildContextMsg());
    }
    historyRef.current.push({ role: "user", content: prompt });
    runStream();
  };

  return (
    <div className="card agent-chat">
      <div className="card-h agent-head">
        <h2><Icon name="chat" size={20} />Agent</h2>
        <div className="agent-head-tools">
          <span className={"tag " + (hasKey ? "tag-income" : "tag-soft")}>{hasKey ? "已连接" : "规则模式"}</span>
          {usage.calls > 0 && <span className="agent-usage">{usage.calls}次·{(usage.token_in + usage.token_out).toLocaleString()}t</span>}
          <button className="btn btn-sm btn-ghost" onClick={genWeekly}>周报</button>
          <button className="btn btn-sm btn-soft" onClick={() => { setShowAudit((v) => !v); if (!showAudit) loadAudit(); }}>历史{audit.length > 0 ? ` ${audit.length}` : ""}</button>
        </div>
      </div>
      {showAudit && (
        <div className="audit-panel">
          {audit.length === 0 ? (
            <div className="empty"><Icon name="chat" size={24} />暂无 Agent 写操作记录</div>
          ) : (
            audit.map((a) => (
              <div className={"item" + (a.status === "undone" ? " done" : "")} key={a.id}>
                <div className="item-main">
                  <div className="item-title">{a.preview || a.tool}</div>
                  <div className="item-sub">
                    <Tag cls="tag-soft">{a.tool}</Tag>
                    <Tag cls={a.status === "undone" ? "tag-soft" : "tag-income"}>{a.status === "undone" ? "已撤销" : "已执行"}</Tag>
                    <span>{new Date(a.created_at).toLocaleString("zh-CN")}</span>
                  </div>
                </div>
                {a.status !== "undone" && a.undo_payload && (
                  <button className="btn btn-sm btn-danger" onClick={() => rollbackAction(a)}>回滚</button>
                )}
              </div>
            ))
          )}
        </div>
      )}
      <div className="chat-list" ref={listRef}>
        {chat.length === 0 && !pending && !loading && (
          <div className="agent-welcome">
            <div className="pet-stage">
              <div className="pet-bubble" key={wBubble ?? "b" + (bubbleIdx % petBubbles.length)}>
                {wBubble ?? petBubbles[bubbleIdx % petBubbles.length]}
              </div>
              <div className="pet-stand-wrap" onClick={() => { setWBubble(null); setBubbleIdx((i) => i + 1); }} title="点我说话 / 右键打开菜单">
                <video
                  key={wVideo}
                  src={petAnim(wVideo)}
                  className="pet-stand-video"
                  autoPlay muted loop={wLoop} playsInline
                  onEnded={() => { if (!wLoop) { setWLoop(true); setWVideo("idle"); } }}
                  onContextMenu={(e) => { e.preventDefault(); setPetMenu({ x: e.clientX, y: e.clientY }); }}
                />
              </div>
            </div>
            <div className="welcome-title">欢迎回来，想从哪里开始？</div>
            <div className="welcome-sub">{hasKey ? "鲸鱼娘随时待命 · 可上传图片或文件" : "本地规则模式 · 配置 Key 解锁全部能力"}</div>
            <div className="welcome-chips">
              {(hasKey
                ? ["记一笔 30 元午饭", "今天有什么安排", "帮我建个待办", "本周复盘总结"]
                : ["记一笔 30 元午饭", "建待办 写周报", "今天安排", "预算"]
              ).map((c) => (
                <button className="welcome-chip" key={c} onClick={() => { if (c === "本周复盘总结") genWeekly(); else { setInput(c); } }}>
                  {c}
                </button>
              ))}
            </div>
          </div>
        )}
        <ChatHistory chat={chat} />
        {pending && (
          <div className="confirm-card">
            <div className="confirm-head">🤖 我将执行以下操作：</div>
            {pending.previews.map((p, i) => <div className="confirm-line" key={i}>{p}</div>)}
            <div className="confirm-actions">
              <button className="btn btn-primary btn-sm" onClick={confirmPending}>确认执行</button>
              <button className="btn btn-soft btn-sm" onClick={cancelPending}>取消</button>
            </div>
          </div>
        )}
        {loading && (
          <div className="chat-bubble assistant">
            {!streamingText && <img src="/whale/thinking.png" className="chat-state-img" alt="" />}
            {!streamingText && <div className="agent-tsundere">呜哇，人家在思考啦～</div>}
            <div className="chat-content">{streamingText}</div>
          </div>
        )}
      </div>
      {attachments.length > 0 && (
        <div className="attach-chips">
          {attachments.map((a, i) => (
            <span className="attach-chip" key={i}>
              <span className="attach-kind">{a.kind === "image" ? "图片" : a.kind === "text" ? "文本" : "文件"}</span>
              {a.name}
              <button className="attach-remove" onClick={() => setAttachments((x) => x.filter((_, j) => j !== i))}>✕</button>
            </span>
          ))}
        </div>
      )}
      <div className="chat-input-row">
        <div className={"agent-avatar" + (loading ? " thinking" : "")} title="鲸鱼娘"><img src="/whale/avatar.png" alt="鲸鱼娘" /></div>
        <input ref={fileInputRef} type="file" multiple style={{ display: "none" }} onChange={(e) => { onFilesSelected(e.target.files); e.target.value = ""; }} />
        <button className="icon-btn" onClick={() => fileInputRef.current?.click()} title="上传文件/图片"><Icon name="upload" size={18} /></button>
        <button className={"icon-btn" + (listening ? " voice-on" : "")} onClick={toggleVoice} title="语音输入"><Icon name="mic" size={18} /></button>
        <textarea
          ref={inputRef}
          className="input chat-input"
          rows={1}
          placeholder={hasKey ? "输入你的问题，Enter 发送；Shift+Enter 换行；可上传图片/文件" : "规则模式：记一笔 X 元 / 建待办 X / 今天安排"}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
          disabled={loading}
        />
        {loading ? <button className="btn btn-soft" onClick={stopStream}>停止生成</button> : <button className="btn btn-primary" onClick={send}>发送</button>}
      </div>
      {showPet && createPortal(
        <PetOverlay state={state} petEvent={petEvent} onChatFocus={() => inputRef.current?.focus()} />,
        document.body,
      )}
      {petMenu && createPortal(
        <PetMenuPanel x={petMenu.x} y={petMenu.y} onCommand={onWelcomeCommand} />,
        document.body,
      )}
    </div>
  );
}
