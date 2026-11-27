import { useSyncExternalStore } from "react";
import type { AgentSession, FollowUpMode, ModelMessage } from "./agentConversation";

const deliveryKey = "wb_agent_follow_up_mode";
const deliveryChanged = "hourchord-agent-follow-up-mode-changed";

function readMode(): FollowUpMode {
  try { return localStorage.getItem(deliveryKey) === "queue" ? "queue" : "steer"; }
  catch { return "steer"; }
}

function subscribeMode(listener: () => void) {
  const sync = (event: StorageEvent) => { if (event.key === deliveryKey || event.key === null) listener(); };
  window.addEventListener(deliveryChanged, listener);
  window.addEventListener("storage", sync);
  return () => { window.removeEventListener(deliveryChanged, listener); window.removeEventListener("storage", sync); };
}

export function useFollowUpMode() {
  return useSyncExternalStore(subscribeMode, readMode, readMode);
}

export function setFollowUpMode(mode: FollowUpMode) {
  localStorage.setItem(deliveryKey, mode);
  window.dispatchEvent(new Event(deliveryChanged));
}

export function historyBeforeMessage(session: AgentSession, history: ModelMessage[], index: number): ModelMessage[] {
  const target = session.chat[index];
  const users = history.flatMap((message, i) => i >= 2 && message.role === "user" ? [i] : []);
  const exact = target?.id ? users.find(i => history[i].agentMessageId === target.id) : undefined;
  if (exact !== undefined) return history.slice(0, exact);
  const displayedUsers = session.chat.filter(message => message.role === "user").length;
  if (displayedUsers === users.length) {
    const ordinal = session.chat.slice(0, index).filter(message => message.role === "user").length;
    return history.slice(0, users[ordinal]);
  }
  // A few legacy rule replies had visible messages without a corresponding model turn.
  return [...history.slice(0, 2), ...session.chat.slice(0, index).filter(message => !message.img)
    .map(message => ({ role: message.role, content: message.content }))];
}

export function turnDuration(milliseconds: number, english: boolean) {
  const seconds = Math.floor(milliseconds / 1000);
  if (!seconds) return english ? "<1 s" : "不到 1 秒";
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  const units = english ? ["h", "m", "s"] : ["小时", "分", "秒"];
  return parts.flatMap((value, i) => value ? [`${value}${units[i]}`] : []).join(english ? " " : "");
}
