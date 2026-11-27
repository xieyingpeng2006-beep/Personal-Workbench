import { useLocale } from "../lib/locale";
import { estimateTokens, type AgentSession } from "../lib/agentConversation";
import type { AgentModel } from "../lib/agentModels";
import { useEffect, useMemo, useRef } from "react";
export function AgentContextUsage({ session, model, draft, tools, hasReferences = false, localLimit, localFit, history = session.history }: {
  session: AgentSession; model?: AgentModel; draft: unknown; tools: unknown[]; hasReferences?: boolean; localLimit?: number; localFit?: { tokens: number; compacted: boolean; tooLong: boolean }; history?: AgentSession["history"];
}) {
  const { t: ui } = useLocale();
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      const panel = details.current;
      if (panel?.open && !panel.contains(event.target as Node)) panel.open = false;
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);
  const historyTokens = useMemo(() => localFit?.tokens ?? estimateTokens([history, tools]), [localFit, history, tools]);
  const estimated = localFit ? localFit.tokens : historyTokens + estimateTokens(draft);
  const limit = localLimit ?? model?.context_length;
  const percent = limit ? Math.min(100, estimated / limit * 100) : null;
  const actual = session.lastUsage;
  return <details className="agent-context-usage" ref={details} onKeyDown={event => {
    if (event.key === "Escape" && event.currentTarget.open) {
      event.stopPropagation();
      event.currentTarget.open = false;
    }
  }}>
    <summary aria-label={ui("上下文使用情况", "Context usage")}><span className="agent-context-ring" style={{ background: `conic-gradient(var(--accent) ${percent ?? 0}%, var(--line) 0)` }} />{ui("上下文", "Context")} {percent === null ? ui("上限未知", "limit unknown") : `${ui("约", "about")} ${percent.toFixed(1)}%`}</summary>
    <div className="agent-context-popover" role="status">
      <strong>{ui("当前上下文 · 发送前估算", "Estimated context before sending")}</strong>
      <div>{ui("约", "about")} {estimated.toLocaleString()} Token / {limit ? limit.toLocaleString() : ui("未知", "unknown")}</div>
      <div>{percent !== null ? ui(`约 ${percent.toFixed(1)}% 已用，剩余 ${(100 - percent).toFixed(1)}%`, `About ${percent.toFixed(1)}% used, ${(100 - percent).toFixed(1)}% remaining`) : ui("模型未提供窗口上限，无法计算剩余比例", "This model does not report a context limit.")}</div>
      <div>{ui("含历史、工具定义、附件和草稿；图片为粗估。", "Includes history, tool definitions, attachments, and draft. Image tokens are estimated.")}</div>
      {hasReferences && <div>{ui("会话摘录在发送时读取，尚未计入当前估算。", "Chat excerpts are loaded on send and are excluded from this estimate.")}</div>}
      {actual && <div>{ui("上次接口实测：输入", "Last measured input:")} {actual.input.toLocaleString()}{ui("，输出", ", output:")} {actual.output.toLocaleString()} Token（{actual.model}）。</div>}
      {limit && <div>{localLimit ? ui("本地窗口由设置中的上下文档位决定，输出也占窗口。", "The local context is set in Settings. Output tokens also use this space.") : `上限来源：${model?.context_source === "catalog" ? "官方模型目录" : "官方文档（2026-11-01）"}；输出也占窗口。`}</div>}
      {localFit?.compacted && <strong>{ui("此估算已计入自动压缩，完整对话保留在会话中。", "Estimate after compaction. The full transcript is saved.")}</strong>}
      {localFit?.tooLong && <strong>{ui("当前请求超出可用空间，请缩短本轮输入或附件。", "Shorten this message or its attachments to fit.")}</strong>}
      {!localFit && (percent ?? 0) >= 80 && <strong>{ui("上下文接近上限，建议新建会话；旧会话仍保留。", "Context is nearly full. You can keep this chat and start another.")}</strong>}
    </div>
  </details>;
}
