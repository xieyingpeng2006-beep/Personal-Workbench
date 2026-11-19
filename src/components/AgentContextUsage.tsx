import { estimateTokens, type AgentSession } from "../lib/agentConversation";
import type { AgentModel } from "../lib/agentModels";
import { useEffect, useMemo, useRef } from "react";
export function AgentContextUsage({ session, model, draft, tools, hasReferences = false }: { session: AgentSession; model?: AgentModel; draft: unknown; tools: unknown[]; hasReferences?: boolean }) {
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      const panel = details.current;
      if (panel?.open && !panel.contains(event.target as Node)) panel.open = false;
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);
  const historyTokens = useMemo(() => estimateTokens([session.history, tools]), [session.history, tools]);
  const estimated = historyTokens + estimateTokens(draft);
  const limit = model?.context_length;
  const percent = limit ? Math.min(100, estimated / limit * 100) : null;
  const actual = session.lastUsage;
  return <details className="agent-context-usage" ref={details} onKeyDown={event => {
    if (event.key === "Escape" && event.currentTarget.open) {
      event.stopPropagation();
      event.currentTarget.open = false;
    }
  }}>
    <summary aria-label="上下文使用情况"><span className="agent-context-ring" style={{ background: `conic-gradient(var(--accent) ${percent ?? 0}%, var(--line) 0)` }} />上下文 {percent === null ? "上限未知" : `约 ${percent.toFixed(1)}%`}</summary>
    <div className="agent-context-popover" role="status">
      <strong>当前上下文 · 发送前估算</strong>
      <div>约 {estimated.toLocaleString()} Token / {limit ? limit.toLocaleString() : "未知"}</div>
      <div>{percent !== null ? `约 ${percent.toFixed(1)}% 已用，剩余 ${(100 - percent).toFixed(1)}%` : "模型未提供窗口上限，无法计算剩余比例"}</div>
      <div>含历史、工具定义、附件和草稿；图片为粗估。</div>
      {hasReferences && <div>会话摘录在发送时读取，尚未计入当前估算。</div>}
      {actual && <div>上次接口实测：输入 {actual.input.toLocaleString()}，输出 {actual.output.toLocaleString()} Token（{actual.model}）。</div>}
      {limit && <div>上限来源：{model?.context_source === "catalog" ? "官方模型目录" : "官方文档（2026-11-01）"}；输出也占窗口。</div>}
      {(percent ?? 0) >= 80 && <strong>上下文接近上限，建议新建会话；旧会话仍保留。</strong>}
    </div>
  </details>;
}
