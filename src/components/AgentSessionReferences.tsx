import { useLocale } from "../lib/locale";
import { useEffect, useId, useState, type KeyboardEvent, type RefObject } from "react";
import { sessionMention, sessionReference, MAX_SESSION_REFERENCES, type Mention, type SessionReference } from "../lib/agentSessionReferences";
import type { AgentSessionSummary } from "../lib/agentConversation";
import { Icon } from "../lib/icons";

const modeLabel = { chat: "Chat", work: "Work" };
const sourceLabel = (session: SessionReference) => session.origin === "deepseek-web" ? "DeepSeek 官网" : modeLabel[session.mode];

export function SessionReferenceChips({ references, remove, disabled = false }: {
  references: readonly SessionReference[]; remove?: (id: string) => void; disabled?: boolean;
}) {
  const { t: ui } = useLocale();
  if (!references.length) return null;
  return <ul className="agent-session-references" aria-label={remove ? ui("待发送的会话引用", "Chat references to send") : ui("已引用的会话", "Referenced chats")}>
    {references.map(reference => <li key={reference.id} title={reference.title}>
      <span>{sourceLabel(reference)}</span><strong>{reference.title}</strong>
      {remove && <button type="button" disabled={disabled} aria-label={`移除引用 ${reference.title}`} onClick={() => remove(reference.id)}>
        <Icon name="close" size={13}/>
      </button>}
    </li>)}
  </ul>;
}

export function useSessionMentionPicker({ input, setInput, inputRef, sessionId, sessions, references, add, enabled, refresh, openLibrary }: {
  input: string; setInput: (input: string) => void; inputRef: RefObject<HTMLTextAreaElement | null>;
  sessionId: string; sessions: readonly AgentSessionSummary[]; references: readonly SessionReference[];
  add: (reference: SessionReference) => void; enabled: boolean; refresh: () => Promise<void>;
  openLibrary?: () => void;
}) {
  const [mention, setMention] = useState<Mention | null>(null);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const listId = useId();
  const open = !!mention && enabled;
  const full = references.length >= MAX_SESSION_REFERENCES;
  const query = mention?.query.toLocaleLowerCase() ?? "";
  const choices = open && !full ? sessions.filter(session => session.id !== sessionId
    && !references.some(reference => reference.id === session.id)
    && `${sourceLabel(session)} ${session.title}`.toLocaleLowerCase().includes(query)).slice(0, 12) : [];
  const active = Math.min(index, Math.max(0, choices.length - 1));
  const optionId = (position: number) => `${listId}-${position}`;

  useEffect(() => {
    if (!open) return;
    let current = true;
    setError(false); setLoading(true);
    void refresh().catch(() => { if (current) setError(true); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [open, refresh]);
  useEffect(() => {
    if (open) document.getElementById(optionId(active))?.scrollIntoView?.({ block: "nearest" });
  }, [open, active, listId]);

  const close = () => setMention(null);
  const track = (text: string, caret: number, end: number) => {
    const next = enabled && caret === end ? sessionMention(text, caret) : null;
    if (next?.start === mention?.start && next?.end === mention?.end && next?.query === mention?.query) return;
    setMention(next);
    setIndex(0);
  };
  const moveCaret = (caret: number) => requestAnimationFrame(() => {
    inputRef.current?.focus();
    inputRef.current?.setSelectionRange(caret, caret);
  });
  const trigger = () => {
    if (!enabled) return;
    if (open) { close(); inputRef.current?.focus(); return; }
    const caret = document.activeElement === inputRef.current ? inputRef.current?.selectionEnd ?? input.length : input.length;
    const prefix = input.slice(0, caret);
    const separator = prefix && !/\s$/u.test(prefix) ? " " : "";
    const next = prefix + separator + "@" + input.slice(caret);
    const end = caret + separator.length + 1;
    setInput(next); track(next, end, end); moveCaret(end);
  };
  const select = (session: AgentSessionSummary) => {
    if (!open || !mention || full) return;
    setInput(input.slice(0, mention.start) + input.slice(mention.end));
    add(sessionReference(session));
    close(); moveCaret(mention.start);
  };
  const handleKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!open || event.nativeEvent.isComposing) return false;
    if (event.key === "Escape") {
      event.preventDefault(); event.stopPropagation(); close(); return true;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (choices.length) setIndex((active + (event.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length);
      return true;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (choices[active]) select(choices[active]);
      return true;
    }
    return false;
  };

  const panel = open && <section className="agent-session-reference-picker" aria-label="引用会话">
    <header><strong>引用会话</strong><small>发送时读取会话摘录</small>
      {openLibrary && <button type="button" className="btn btn-sm btn-soft" onMouseDown={event => event.preventDefault()} onClick={() => {
        if (mention) setInput(input.slice(0, mention.start) + input.slice(mention.end));
        close();
        openLibrary();
      }}>官网引用库</button>}
    </header>
    <div id={listId} role="listbox" aria-label="可引用的会话" aria-busy={loading}>
      {choices.map((session, position) => <button type="button" role="option" tabIndex={-1}
        id={optionId(position)} key={session.id} aria-selected={position === active}
        onMouseDown={event => event.preventDefault()} onClick={() => select(session)}>
        <span>{sourceLabel(session)}</span><strong title={session.title}>{session.title}</strong>
        <time dateTime={new Date(session.updated).toISOString()}>{new Date(session.updated).toLocaleDateString()}</time>
      </button>)}
    </div>
    {full ? <p role="status">每条消息最多引用 {MAX_SESSION_REFERENCES} 个会话。</p> :
      error ? <p role="status">会话列表刷新失败，可以关闭后重试。</p> :
      !choices.length && <p role="status">{loading ? "正在读取会话…" : "没有匹配的会话"}</p>}
  </section>;

  return {
    open, panel, track, trigger, close, handleKey,
    inputAccessibility: open ? { "aria-controls": listId, "aria-activedescendant": choices.length ? optionId(active) : undefined } : {},
    triggerAccessibility: { "aria-expanded": open, "aria-controls": open ? listId : undefined },
  };
}
