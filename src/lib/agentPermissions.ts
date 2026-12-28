import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import Database from "@tauri-apps/plugin-sql";
import * as dbModule from "./db";
import { fmtCn, money, monthStr, todayStr, type AppState } from "./types";
import type { ReviewCategories } from "./reviewPrompt";

export const MEMORY_CATEGORIES = ["通用", "偏好", "习惯", "工作", "生活"] as const;
export const MEMORY_PAGE_SIZE = 25;

const DESKTOP_READ_TOOLS = new Set([
  "list_music_sources",
  "query_task_plan",
  "search_apps",
  "get_workbench_settings",
  "get_windows_audio",
  "search_music",
  "get_music_status",
  "list_music_playlists",
  "get_music_playlist",
]);

const DESKTOP_WRITE_TOOLS = new Set([
  "open_catalog_app",
  "set_workbench_setting",
  "set_windows_audio",
  "open_desktop_shortcut",
  "play_music",
  "control_music",
  "edit_music_queue",
  "play_music_playlist",
  "copy_online_playlist",
  "edit_music_playlist",
]);

export type PermissionCategory =
  | "schedule"
  | "todo"
  | "finance"
  | "memory"
  | "brief"
  | "workspace"
  | "desktop";

export interface CategoryPermission {
  local: boolean;
  remote: boolean;
  remoteBinding?: RemoteBinding;
}

export interface RemoteBinding {
  provider: string;
  model: string;
  configId?: string;
  boundAt: number;
}

export interface AgentPermissions {
  version: 1;
  revision: string;
  remoteBinding?: RemoteBinding;
  categories: Record<PermissionCategory, CategoryPermission>;
}

export interface RemoteTarget {
  provider: string;
  model: string;
  configId?: string;
}

export interface MemoryShareMeta {
  provider: string;
  model: string;
  configId?: string;
  revision: string;
  contentHash: string;
  approvedAt: number;
}

export interface ShareableMemoryLike {
  id: string;
  content: string;
  share_remote?: number | boolean;
  share_meta?: string | null;
}

export interface TurnScopeGuard {
  local: boolean;
  target?: RemoteTarget;
  permissionsRevision: string;
  remoteCategories: PermissionCategory[];
  dataVersion: string;
  briefKey?: string;
}

export interface PermissionCategoryMeta {
  id: PermissionCategory;
  label: string;
  labelEn: string;
  description: string;
  descriptionEn: string;
  personal: boolean;
  defaultLocal: boolean;
  defaultRemote: boolean;
}

export const PERMISSION_CATEGORIES: readonly PermissionCategoryMeta[] = [
  {
    id: "schedule",
    label: "日程与空档",
    labelEn: "Calendar & free slots",
    description: "查看日程安排与计算空闲时段",
    descriptionEn: "Read calendar events and find free time slots",
    personal: true,
    defaultLocal: true,
    defaultRemote: false,
  },
  {
    id: "todo",
    label: "待办事项",
    labelEn: "Tasks",
    description: "查询待办清单、逾期与优先级",
    descriptionEn: "Read task lists, due dates, and priorities",
    personal: true,
    defaultLocal: true,
    defaultRemote: false,
  },
  {
    id: "finance",
    label: "账户、流水与预算",
    labelEn: "Finances & budget",
    description: "查询收支明细、月度预算与复盘统计",
    descriptionEn: "Read transactions, budgets, and review summaries",
    personal: true,
    defaultLocal: true,
    defaultRemote: false,
  },
  {
    id: "memory",
    label: "长期记忆",
    labelEn: "Long-term memory",
    description: "本机检索/保存；远程共享还须逐条勾选并自动拦截敏感信息",
    descriptionEn: "Local read/write; remote sharing also requires per-item consent",
    personal: true,
    defaultLocal: true,
    defaultRemote: false,
  },
  {
    id: "brief",
    label: "早晚简报",
    labelEn: "Daily briefings",
    description: "在助手中引用历史早晚简报进行追问",
    descriptionEn: "Reference archived morning/evening briefings in chat",
    personal: true,
    defaultLocal: true,
    defaultRemote: false,
  },
  {
    id: "workspace",
    label: "工作区与文件",
    labelEn: "Workspace & files",
    description: "读取已连接工作区文件、Excel 工作簿与会话音频素材",
    descriptionEn: "Read files, spreadsheets, and audio inside a connected workspace",
    personal: false,
    defaultLocal: true,
    defaultRemote: true,
  },
  {
    id: "desktop",
    label: "桌面、应用与音乐",
    labelEn: "Desktop, apps & music",
    description: "读取任务计划文件、常用应用、外观设置与音乐曲库",
    descriptionEn: "Read task plan files, app catalog, settings, and music library",
    personal: false,
    defaultLocal: true,
    defaultRemote: true,
  },
] as const;

export const PERSONAL_CATEGORIES: readonly PermissionCategory[] = PERMISSION_CATEGORIES
  .filter((c) => c.personal)
  .map((c) => c.id);

const STORAGE_KEY = "wb_agent_permissions_v1";
const PENDING_REVOKE_KEY = "wb_agent_permissions_pending_revoke_v1";
const META_KEY = "agent_permissions";
export const PERMISSIONS_CHANGED_EVENT = "wb-agent-permissions-changed";

let persistenceUnconfirmed = false;

export function isPermissionsPersistenceBlocked(): boolean {
  if (persistenceUnconfirmed) return true;
  try {
    return localStorage.getItem(PENDING_REVOKE_KEY) === "1";
  } catch {
    return false;
  }
}

export function resetPermissionsPersistenceStateForTests(): void {
  persistenceUnconfirmed = false;
  try { localStorage.removeItem(PENDING_REVOKE_KEY); } catch { /* ignore */ }
}

function dbReadyForPermissions(): boolean {
  try {
    const fn = (dbModule as { isDbReady?: () => boolean }).isDbReady;
    return typeof fn === "function" ? !!fn() : false;
  } catch {
    return false;
  }
}

export function providerConfigId(config: { region?: string; workspace?: string; baseUrl?: string; protocol?: string } | null | undefined): string | undefined {
  if (!config || typeof config !== "object") return undefined;
  const parts = [
    typeof config.region === "string" ? config.region.trim() : "",
    typeof config.workspace === "string" ? config.workspace.trim() : "",
    typeof config.baseUrl === "string" ? config.baseUrl.trim() : "",
    typeof config.protocol === "string" ? config.protocol.trim() : "",
  ];
  if (!parts.some(Boolean)) return undefined;
  return parts.join("|");
}

export async function fetchProviderConfigId(provider: string): Promise<string | undefined> {
  try {
    const cfg = await invoke<{ region?: string; workspace?: string; baseUrl?: string; protocol?: string } | null>(
      "llm_provider_config",
      { provider },
    );
    return providerConfigId(cfg);
  } catch {
    return undefined;
  }
}

function parseBindingObject(raw: unknown): RemoteBinding | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const b = raw as Record<string, unknown>;
  if (typeof b.provider === "string" && b.provider && typeof b.model === "string" && b.model) {
    const configId = typeof b.configId === "string" && b.configId ? b.configId : undefined;
    return {
      provider: b.provider,
      model: b.model,
      ...(configId ? { configId } : {}),
      boundAt: typeof b.boundAt === "number" && Number.isFinite(b.boundAt) ? b.boundAt : Date.now(),
    };
  }
  return undefined;
}

export function bindingMatchesTarget(binding: Pick<RemoteBinding, "provider" | "model" | "configId"> | undefined, target?: RemoteTarget): boolean {
  if (!binding || !target?.provider || !target?.model) return false;
  if (binding.provider !== target.provider || binding.model !== target.model) return false;
  return (binding.configId ?? "") === (target.configId ?? "");
}

const SENSITIVE_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/i,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/i,
  /\bBearer\s+[A-Za-z0-9._-]{16,}/i,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i,
  /\b\d{17}[\dXx]\b/,
  /(?:密码|口令|密钥|验证码|银行卡号?|卡号|身份证号?|token|api[_\s-]?key|secret|password)\s*[:：=是为]?\s*[A-Za-z0-9!@#$%^&*_.-]{6,}/i,
  /\b(?:\d[ -]?){16,19}\b/,
];

export function isSensitiveMemoryText(text: string): boolean {
  const normalized = text.normalize("NFKC");
  return SENSITIVE_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function memoryContentHash(content: string): string {
  const text = content.trim();
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

export function defaultAgentPermissions(): AgentPermissions {
  const categories = {} as Record<PermissionCategory, CategoryPermission>;
  for (const item of PERMISSION_CATEGORIES) {
    categories[item.id] = { local: item.defaultLocal, remote: item.defaultRemote };
  }
  return { version: 1, revision: "default", categories };
}

export function parseAgentPermissions(raw: unknown): AgentPermissions {
  const fallback = defaultAgentPermissions();
  if (!raw) return fallback;
  try {
    const obj = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!obj || typeof obj !== "object") return fallback;
    const record = obj as Record<string, unknown>;
    const categories = { ...fallback.categories };
    const stored = record.categories;
    const fallbackBinding = parseBindingObject(record.remoteBinding);
    if (stored && typeof stored === "object") {
      for (const meta of PERMISSION_CATEGORIES) {
        const entry = (stored as Record<string, unknown>)[meta.id];
        if (entry && typeof entry === "object") {
          const local = typeof (entry as { local?: unknown }).local === "boolean"
            ? (entry as { local: boolean }).local
            : meta.defaultLocal;
          const remote = typeof (entry as { remote?: unknown }).remote === "boolean"
            ? (entry as { remote: boolean }).remote
            : meta.defaultRemote;
          const effectiveRemote = local && remote;
          const entryBinding = effectiveRemote && meta.personal
            ? (parseBindingObject((entry as { remoteBinding?: unknown }).remoteBinding) ?? fallbackBinding)
            : undefined;
          categories[meta.id] = {
            local,
            remote: effectiveRemote,
            ...(entryBinding ? { remoteBinding: entryBinding } : {}),
          };
        }
      }
    }
    const anyPersonalRemote = PERSONAL_CATEGORIES.some((id) => categories[id].local && categories[id].remote);
    const remoteBinding = anyPersonalRemote ? fallbackBinding : undefined;
    const revision = typeof record.revision === "string" && record.revision ? record.revision : fallback.revision;
    return { version: 1, revision, ...(remoteBinding ? { remoteBinding } : {}), categories };
  } catch {
    return fallback;
  }
}

function nextRevision(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `rev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }
}

export function readStoredAgentPermissions(): AgentPermissions {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? parseAgentPermissions(raw) : defaultAgentPermissions();
  } catch {
    return defaultAgentPermissions();
  }
}

export async function loadAgentPermissionsFromDb(): Promise<AgentPermissions> {
  // 若上一次撤权/保存写库失败，重启后优先保持全部个人远程共享关闭，不回读旧库中的开启授权。
  let pendingRevoke = false;
  try {
    pendingRevoke = localStorage.getItem(PENDING_REVOKE_KEY) === "1";
  } catch {
    pendingRevoke = false;
  }
  if (pendingRevoke) {
    const safe = revokeAllRemotePermissions(readStoredAgentPermissions());
    if (dbReadyForPermissions()) {
      try {
        const db = Database.get("sqlite:workbench.db");
        if (db && typeof db.execute === "function") {
          await db.execute(
            "INSERT INTO meta(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=$2",
            [META_KEY, JSON.stringify(safe)],
          );
          try { localStorage.removeItem(PENDING_REVOKE_KEY); localStorage.setItem(STORAGE_KEY, JSON.stringify(safe)); } catch { /* ignore */ }
          persistenceUnconfirmed = false;
          return safe;
        }
      } catch {
        persistenceUnconfirmed = true;
        return safe;
      }
    }
    return safe;
  }
  try {
    const db = Database.get("sqlite:workbench.db");
    const rows = await db.select<{ value: string }[]>("SELECT value FROM meta WHERE key=$1", [META_KEY]);
    if (rows?.[0]?.value) {
      const parsed = parseAgentPermissions(rows[0].value);
      persistenceUnconfirmed = false;
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
      } catch {
        /* ignore storage cache errors */
      }
      return parsed;
    }
  } catch {
    if (dbReadyForPermissions()) {
      persistenceUnconfirmed = true;
      return revokeAllRemotePermissions(readStoredAgentPermissions());
    }
    /* SQLite may not be attached in isolated unit tests; fall back to localStorage */
  }
  return readStoredAgentPermissions();
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function saveAgentPermissions(next: AgentPermissions): Promise<AgentPermissions> {
  const normalized = parseAgentPermissions(next);
  const serialized = JSON.stringify(normalized);
  const mustPersist = dbReadyForPermissions() || isTauriRuntime();
  let dbError: unknown = null;
  let dbCommitted = false;
  try {
    const db = Database.get("sqlite:workbench.db");
    if (db && typeof db.execute === "function") {
      await db.execute(
        "INSERT INTO meta(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=$2",
        [META_KEY, serialized],
      );
      dbCommitted = true;
      persistenceUnconfirmed = false;
      try { localStorage.removeItem(PENDING_REVOKE_KEY); } catch { /* ignore */ }
    } else if (mustPersist) {
      dbError = new Error("权限数据库尚未就绪");
    }
  } catch (error) {
    if (mustPersist) {
      dbError = error;
    }
  }
  if (!dbCommitted && mustPersist && !dbError) {
    dbError = new Error("权限数据库未确认写入");
  }
  if (dbError) {
    // 持久状态未确认前，立即在内存中与本地缓存中停用所有个人远程共享并记录 pendingRevoke，绝不通知“保存成功”。
    persistenceUnconfirmed = true;
    const safe = revokeAllRemotePermissions(normalized);
    try {
      localStorage.setItem(PENDING_REVOKE_KEY, "1");
      localStorage.setItem(STORAGE_KEY, JSON.stringify(safe));
    } catch { /* ignore */ }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(PERMISSIONS_CHANGED_EVENT, { detail: safe }));
    }
    throw new Error("权限写入数据库失败，已暂停个人资料远程共享，请重试：" + String(dbError));
  }
  try {
    localStorage.setItem(STORAGE_KEY, serialized);
  } catch {
    /* ignore quota errors after DB write */
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(PERMISSIONS_CHANGED_EVENT, { detail: normalized }));
  }
  return normalized;
}

export function updateCategoryPermission(
  current: AgentPermissions,
  category: PermissionCategory,
  patch: Partial<CategoryPermission>,
  target?: RemoteTarget,
): AgentPermissions {
  const prev = current.categories[category];
  const local = patch.local ?? prev.local;
  const remote = local ? (patch.remote ?? prev.remote) : false;
  let categoryBinding = prev.remoteBinding;
  if (isPersonalCategory(category)) {
    if (!remote) {
      categoryBinding = undefined;
    } else if (patch.remote === true && target?.provider && target?.model) {
      categoryBinding = {
        provider: target.provider,
        model: target.model,
        ...(target.configId ? { configId: target.configId } : {}),
        boundAt: Date.now(),
      };
    } else if (!categoryBinding && target?.provider && target?.model) {
      categoryBinding = {
        provider: target.provider,
        model: target.model,
        ...(target.configId ? { configId: target.configId } : {}),
        boundAt: Date.now(),
      };
    }
  } else {
    categoryBinding = undefined;
  }
  const categories = {
    ...current.categories,
    [category]: { local, remote, ...(categoryBinding ? { remoteBinding: categoryBinding } : {}) },
  };
  const anyPersonalRemote = PERSONAL_CATEGORIES.some((id) => categories[id].local && categories[id].remote);
  let remoteBinding = current.remoteBinding;
  if (anyPersonalRemote) {
    if (categoryBinding) remoteBinding = categoryBinding;
    else {
      const first = PERSONAL_CATEGORIES.map((id) => categories[id].remoteBinding).find(Boolean);
      remoteBinding = first;
    }
  } else {
    remoteBinding = undefined;
  }
  return {
    version: 1,
    revision: nextRevision(),
    ...(remoteBinding ? { remoteBinding } : {}),
    categories,
  };
}

export function rebindRemotePermissions(current: AgentPermissions, target: RemoteTarget): AgentPermissions {
  const bound: RemoteBinding = {
    provider: target.provider,
    model: target.model,
    ...(target.configId ? { configId: target.configId } : {}),
    boundAt: Date.now(),
  };
  const categories = { ...current.categories };
  for (const id of PERSONAL_CATEGORIES) {
    if (categories[id].local && categories[id].remote) {
      categories[id] = { ...categories[id], remoteBinding: bound };
    }
  }
  return {
    ...current,
    revision: nextRevision(),
    remoteBinding: bound,
    categories,
  };
}

export function revokeAllRemotePermissions(current: AgentPermissions): AgentPermissions {
  const categories = { ...current.categories };
  for (const meta of PERMISSION_CATEGORIES) {
    if (meta.personal) {
      categories[meta.id] = { local: categories[meta.id].local, remote: false };
    }
  }
  return {
    version: 1,
    revision: nextRevision(),
    categories,
  };
}

export function useAgentPermissions(initializing = false) {
  const [permissions, setPermissions] = useState<AgentPermissions>(readStoredAgentPermissions);
  useEffect(() => {
    if (initializing) return;
    let active = true;
    let mutated = false;
    void loadAgentPermissionsFromDb().then((loaded) => {
      if (active && !mutated) setPermissions(loaded);
    });
    const onChange = (event: Event) => {
      mutated = true;
      if (event instanceof CustomEvent && event.detail) {
        setPermissions(parseAgentPermissions(event.detail));
      } else {
        setPermissions(readStoredAgentPermissions());
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === null) {
        mutated = true;
        setPermissions(readStoredAgentPermissions());
      }
    };
    window.addEventListener(PERMISSIONS_CHANGED_EVENT, onChange);
    window.addEventListener("storage", onStorage);
    return () => {
      active = false;
      window.removeEventListener(PERMISSIONS_CHANGED_EVENT, onChange);
      window.removeEventListener("storage", onStorage);
    };
  }, [initializing]);
  return { permissions, setPermissions: saveAgentPermissions };
}

export function isPersonalCategory(category: PermissionCategory): boolean {
  return PERSONAL_CATEGORIES.includes(category);
}

export function categoryRemoteBinding(permissions: AgentPermissions, category: PermissionCategory): RemoteBinding | undefined {
  return permissions.categories[category]?.remoteBinding ?? permissions.remoteBinding;
}

export function isRemoteBindingValid(permissions: AgentPermissions, target?: RemoteTarget, category?: PermissionCategory): boolean {
  if (isPermissionsPersistenceBlocked()) return false;
  const binding = category ? categoryRemoteBinding(permissions, category) : permissions.remoteBinding;
  return bindingMatchesTarget(binding, target);
}

export function hasAnyPersonalRemoteEnabled(permissions: AgentPermissions): boolean {
  return PERSONAL_CATEGORIES.some((id) => permissions.categories[id].local && permissions.categories[id].remote);
}

export function isRemoteBindingStale(permissions: AgentPermissions, target?: RemoteTarget): boolean {
  return PERSONAL_CATEGORIES.some((id) => {
    const entry = permissions.categories[id];
    return entry.local && entry.remote && !isRemoteBindingValid(permissions, target, id);
  });
}

export function canReadLocally(permissions: AgentPermissions, category: PermissionCategory): boolean {
  return permissions.categories[category].local;
}

export function canShareRemotely(
  permissions: AgentPermissions,
  category: PermissionCategory,
  target?: RemoteTarget,
): boolean {
  const entry = permissions.categories[category];
  if (!entry.local || !entry.remote) return false;
  if (isPermissionsPersistenceBlocked()) return false;
  if (isPersonalCategory(category)) {
    return isRemoteBindingValid(permissions, target, category);
  }
  return true;
}

export function allowedReviewCategories(
  permissions: AgentPermissions,
  local: boolean,
  target?: RemoteTarget,
): Required<ReviewCategories> {
  const check = (cat: "schedule" | "todo" | "finance") =>
    local ? canReadLocally(permissions, cat) : canShareRemotely(permissions, cat, target);
  return {
    schedule: check("schedule"),
    todo: check("todo"),
    finance: check("finance"),
  };
}

export function parseShareMeta(raw: string | null | undefined): MemoryShareMeta | null {
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if (
      typeof obj.provider === "string" &&
      typeof obj.model === "string" &&
      typeof obj.revision === "string" &&
      typeof obj.contentHash === "string"
    ) {
      const configId = typeof obj.configId === "string" && obj.configId ? obj.configId : undefined;
      return {
        provider: obj.provider,
        model: obj.model,
        ...(configId ? { configId } : {}),
        revision: obj.revision,
        contentHash: obj.contentHash,
        approvedAt: typeof obj.approvedAt === "number" ? obj.approvedAt : 0,
      };
    }
  } catch {
    /* ignore invalid metadata */
  }
  return null;
}

export function createMemoryShareMeta(
  content: string,
  permissions: AgentPermissions,
  target: RemoteTarget,
): MemoryShareMeta {
  return {
    provider: target.provider,
    model: target.model,
    ...(target.configId ? { configId: target.configId } : {}),
    revision: permissions.revision,
    contentHash: memoryContentHash(content),
    approvedAt: Date.now(),
  };
}

export function isMemoryShareValid(
  row: ShareableMemoryLike,
  permissions: AgentPermissions,
  target?: RemoteTarget,
): boolean {
  if (!row.share_remote) return false;
  if (isSensitiveMemoryText(row.content)) return false;
  if (!canShareRemotely(permissions, "memory", target)) return false;
  const meta = parseShareMeta(row.share_meta);
  if (!meta || !target) return false;
  return (
    bindingMatchesTarget(meta, target) &&
    meta.revision === permissions.revision &&
    meta.contentHash === memoryContentHash(row.content)
  );
}

// Bind derived content to the actual per-row approvals, not just the category switch.
// This is a change detector over already validated grants, never an authorization by itself.
export function memoryGrantVersion(
  rows: readonly ShareableMemoryLike[], permissions: AgentPermissions, target?: RemoteTarget,
): string | undefined {
  const approvals = rows.filter(row => isMemoryShareValid(row, permissions, target))
    .map(row => JSON.stringify([row.id, row.share_meta])).sort();
  return approvals.length ? memoryContentHash(JSON.stringify(approvals)) : undefined;
}

const TOOL_CATEGORY: Record<string, PermissionCategory> = {
  query_schedule: "schedule",
  find_free_slot: "schedule",
  create_schedule: "schedule",
  query_todo: "todo",
  create_todo: "todo",
  complete_todo: "todo",
  delete_todo: "todo",
  query_transactions: "finance",
  get_budget_status: "finance",
  get_review_summary: "finance",
  add_txn: "finance",
  set_budget: "finance",
  search_memory: "memory",
  save_memory: "memory",
  workspace_list: "workspace",
  workspace_read: "workspace",
  inspect_excel: "workspace",
  edit_existing_excel: "workspace",
  export_source: "workspace",
  convert_audio: "workspace",
  transcribe_audio: "workspace",
};

const READ_DATA_TOOLS = new Set([
  "query_schedule",
  "find_free_slot",
  "query_todo",
  "query_transactions",
  "get_budget_status",
  "get_review_summary",
  "search_memory",
  "workspace_list",
  "workspace_read",
  "inspect_excel",
]);

const REMOTE_SENSITIVE_TOOLS = new Set([
  "transcribe_audio",
  "edit_existing_excel",
  "export_source",
  "convert_audio",
  "complete_todo",
  "delete_todo",
]);

export function toolPermissionCategory(name: string): PermissionCategory | null {
  if (name in TOOL_CATEGORY) return TOOL_CATEGORY[name];
  if (DESKTOP_READ_TOOLS.has(name) || DESKTOP_WRITE_TOOLS.has(name)) return "desktop";
  return null;
}

export function isToolReadingPersonalOrWorkspace(name: string): boolean {
  if (READ_DATA_TOOLS.has(name)) return true;
  if (REMOTE_SENSITIVE_TOOLS.has(name)) return true;
  if (DESKTOP_READ_TOOLS.has(name)) return true;
  return false;
}

export function isToolAllowed(
  name: string,
  permissions: AgentPermissions,
  local: boolean,
  target?: RemoteTarget,
  profileMemoryEnabled = true,
): { allowed: boolean; reason?: string } {
  if (["save_memory", "search_memory"].includes(name) && !profileMemoryEnabled) {
    return { allowed: false, reason: "长期记忆已关闭" };
  }
  if (name === "get_review_summary") {
    const cats = allowedReviewCategories(permissions, local, target);
    if (!cats.schedule && !cats.todo && !cats.finance) {
      return {
        allowed: false,
        reason: local
          ? "日程、待办与财务本机权限均已关闭，复盘查询已拦截"
          : "日程、待办与财务均未开启当前模型的远程共享，复盘查询已拦截",
      };
    }
    return { allowed: true };
  }
  const category = toolPermissionCategory(name);
  if (!category) return { allowed: true };
  const label = PERMISSION_CATEGORIES.find((c) => c.id === category)?.label ?? category;
  if (!canReadLocally(permissions, category)) {
    return { allowed: false, reason: `「${label}」本机权限已关闭，工具已拦截` };
  }
  // 读取类、敏感媒体/Excel/导出工具以及会探测既有待办存在性的写工具在远程模式下受远程共享开关门控；
  // 纯新建 L2 写工具仍需用户弹窗「确认执行」。
  if (!local && isToolReadingPersonalOrWorkspace(name)) {
    if (!canShareRemotely(permissions, category, target)) {
      return {
        allowed: false,
        reason: isRemoteBindingStale(permissions, target) && isPersonalCategory(category)
          ? `模型已切换，「${label}」远程共享已暂停，需为当前模型重新授权`
          : `「${label}」未开启远程共享，已阻止向远程模型发送本机资料`,
      };
    }
  }
  return { allowed: true };
}

export function filterToolsForTurn<T extends { function: { name: string } }>(
  tools: readonly T[],
  permissions: AgentPermissions,
  local: boolean,
  target?: RemoteTarget,
  profileMemoryEnabled = true,
): T[] {
  return tools.filter((tool) => isToolAllowed(tool.function.name, permissions, local, target, profileMemoryEnabled).allowed);
}

export function computeAuthorizedDataVersion(
  state: AppState,
  categories: readonly PermissionCategory[],
  memories: readonly ShareableMemoryLike[],
  briefKey?: string,
): string {
  const parts: string[] = [];
  if (categories.includes("schedule")) {
    const allSchedule = state.schedule
      .map((e) => JSON.stringify(e))
      .sort();
    parts.push("S:" + JSON.stringify(allSchedule));
  }
  if (categories.includes("todo")) {
    const allTodos = state.todo
      .map((x) => JSON.stringify(x))
      .sort();
    parts.push("T:" + JSON.stringify(allTodos));
  }
  if (categories.includes("finance")) {
    const allTxns = state.txn
      .map((x) => JSON.stringify(x))
      .sort();
    const allAccounts = state.accounts
      .map((a) => JSON.stringify(a))
      .sort();
    parts.push("F:" + state.settings.budget + ":" + JSON.stringify(allTxns) + ":" + JSON.stringify(allAccounts));
  }
  if (categories.includes("memory")) {
    const memSig = memories.map((m) => JSON.stringify([m.id,memoryContentHash(m.content)])).sort();
    parts.push("M:" + JSON.stringify(memSig));
  }
  if (briefKey) {
    parts.push("B:" + briefKey);
  }
  return memoryContentHash(JSON.stringify(parts));
}

/** 校验消息所需的个人权限类别在当前远程目标下是否仍然全部有效。 */
export function isScopePermittedRemotely(
  scope: readonly PermissionCategory[] | undefined,
  permissions: AgentPermissions,
  target: RemoteTarget | undefined,
  profileMemoryEnabled = true,
): boolean {
  if (!scope?.length) return true;
  for (const cat of scope) {
    if (cat === "memory") {
      if (!profileMemoryEnabled || !canShareRemotely(permissions, "memory", target)) return false;
    } else if (!canShareRemotely(permissions, cat, target)) {
      return false;
    }
  }
  return true;
}

/** Merge recorded permission scopes; returns undefined when every input lacks provenance. */
export function mergePermScopes(
  ...scopes: ReadonlyArray<readonly PermissionCategory[] | undefined>
): PermissionCategory[] | undefined {
  const known = scopes.filter((scope): scope is readonly PermissionCategory[] => Array.isArray(scope));
  if (!known.length) return undefined;
  return [...new Set(known.flat())];
}

/** 严格合并 Quote 来源与源消息当前权限；若任一方来源未知（非 user / deepseek-web），保持 undefined（fail-closed）。 */
export function mergeQuotePermScopes(
  stored: readonly PermissionCategory[] | undefined,
  current: readonly PermissionCategory[] | undefined,
  trustedUntagged = false,
): PermissionCategory[] | undefined {
  if (trustedUntagged) return mergePermScopes(stored, current) ?? [];
  if (!Array.isArray(stored) || !Array.isArray(current)) return undefined;
  return [...new Set([...stored, ...current])];
}

export const OMITTED_REQUEST_TEXT = "[历史工作台业务请求内容已按当前权限省略]";
export const OMITTED_REPLY_TEXT = "[历史业务回复已按当前权限省略]";
export const OMITTED_TOOL_TEXT = "[历史工具结果已按当前权限省略]";

/**
 * 远程发包前按当前权限重构造历史消息。
 *
 * 来源标记（`_permScope`，允许空数组）是唯一可信依据：
 * - 显式 `_permScope` 的回复、工具调用、工具结果若在当前目标下不再允许，则替换为安全占位；
 * - **缺少 `_permScope` 一律视为升级前旧数据、来源未知**：助手文本、推理、工具参数与后续工具结果
 *   全部保守省略（不再依赖 user 关键词猜测业务意图）。用户自己输入的消息不算派生内容；
 * - 唯一对旧数据的兼容是从 `assistant.tool_calls[].function.name` 推导的类别集合；它只用于
 *   记录本轮的阻断类别，让后续旧工具结果同样被省略，绝不在缺少 `_permScope` 时放行助手原文；
 * - 省略工具调用时保留同一 `id` 与 `tool` 结果占位，维持调用/结果配对合法；
 * - 被省略的助手消息同时丢弃 `reasoning_content`、`protocol_context`、`server_tool_calls`
 *   等伴随字段，避免仅清理 `content` 仍残留原文。
 *
 * 新生成的助手回复、计划与产物均显式带 `permScope`（包括空数组），因此普通 Chat 历史仍可继续发送。
 */
export function sanitizeHistoryForRemote<T extends Record<string, unknown>>(
  history: readonly T[],
  permissions: AgentPermissions,
  target: RemoteTarget | undefined,
  profileMemoryEnabled = true,
  memoryReplay?: { currentTurn: number; grant?: string },
): T[] {
  const callScopes = new Map<string, PermissionCategory[]>();
  // A review may expose only some categories. Prefer the recorded tool scope
  // over the legacy fallback which must assume all three.
  const reviewScopes = new Map<string, PermissionCategory[]>();
  const unavailable = new Set<string>();
  for (const msg of history) {
    if (msg.role === "tool" && typeof msg.tool_call_id === "string" &&
        msg.content === "本轮未启用此工具，调用未执行。" && !msg._permScope) unavailable.add(msg.tool_call_id);
    if (msg.role === "tool" && typeof msg.tool_call_id === "string" && Array.isArray(msg._permScope)) {
      const scopes = msg._permScope.filter(c => c === "schedule" || c === "todo" || c === "finance");
      if (scopes.length) reviewScopes.set(msg.tool_call_id, scopes);
    }
  }
  const activeTurnBlocked = new Set<PermissionCategory>();
  // A legacy assistant message had no provenance marker, so the tool results that follow it
  // are unknown too. Keep the whole tail of that turn omitted until the next user message.
  let legacyUntrustedTurn = false;
  const out: T[] = [];

  for (const [index, msg] of history.entries()) {
    // Current tool exchanges are protected by the live turn guard. Older exchanges
    // must prove that their per-item grants still match, even across restarts.
    const memoryAllowed = profileMemoryEnabled && !!memoryReplay &&
      (index >= memoryReplay.currentTurn || (!!memoryReplay.grant && memoryReplay.grant === msg._memoryGrant));
    const role = typeof msg.role === "string" ? msg.role : "";
    const hasExplicitScope = Array.isArray(msg._permScope);
    const explicit = hasExplicitScope
      ? (msg._permScope as unknown[]).filter((c): c is PermissionCategory => typeof c === "string")
      : [];

    if (role === "user") {
      activeTurnBlocked.clear();
      legacyUntrustedTurn = false;
      if (!isScopePermittedRemotely(explicit, permissions, target, memoryAllowed)) {
        for (const cat of explicit) activeTurnBlocked.add(cat);
        // The content is gone, so do not keep tagging later replies with the denied categories.
        out.push({
          ...msg,
          content: OMITTED_REQUEST_TEXT,
          _permScope: [],
        } as unknown as T);
      } else {
        out.push(msg);
      }
      continue;
    }

    if (role === "assistant" && Array.isArray(msg.tool_calls)) {
      const toolCalls = msg.tool_calls as Array<{ id?: string; function?: { name?: string } }>;
      for (const tc of toolCalls) {
        if (!tc?.id || !tc.function?.name) continue;
        const fn = tc.function.name;
        const cats: PermissionCategory[] = fn === "get_review_summary"
          ? reviewScopes.get(tc.id) ?? ["schedule", "todo", "finance"]
          : (() => {
              if (!isToolReadingPersonalOrWorkspace(fn)) return [];
              const c = toolPermissionCategory(fn);
              return c ? [c] : [];
            })();
        if (cats.length) callScopes.set(tc.id, cats);
        if (!unavailable.has(tc.id) && !isScopePermittedRemotely(cats, permissions, target, memoryAllowed))
          for (const cat of cats) activeTurnBlocked.add(cat);
      }
      const blockedSelf = !hasExplicitScope || !isScopePermittedRemotely(explicit, permissions, target, memoryAllowed);
      if (!hasExplicitScope) legacyUntrustedTurn = true;
      if (blockedSelf || activeTurnBlocked.size > 0) {
        for (const cat of explicit) activeTurnBlocked.add(cat);
        // Keep the protocol pair, never replay arguments derived from a denied result.
        // Drop every side channel as well: content, reasoning, protocol context and hosted tool calls.
        out.push({ role, content: null, reasoning_content: "", tool_calls: toolCalls.map(tc => ({
          id: tc.id, type: "function", function: { name: tc.function?.name, arguments: "{}" },
        })) } as unknown as T);
      } else {
        out.push(msg);
      }
      continue;
    }

    if (role === "tool") {
      const id = typeof msg.tool_call_id === "string" ? msg.tool_call_id : "";
      const rawContent = typeof msg.content === "string" ? msg.content : "";
      const isStaticDenial = !explicit.length && (
        rawContent === "本轮未启用此工具，调用未执行。" ||
        rawContent.startsWith("本轮未启用") ||
        rawContent.startsWith("本操作未开始") ||
        rawContent.startsWith("工具未完成：")
      );
      const inferred = isStaticDenial ? [] : (explicit.length ? explicit : (callScopes.get(id) ?? []));
      if (activeTurnBlocked.size || legacyUntrustedTurn || !isScopePermittedRemotely(inferred, permissions, target, memoryAllowed)) {
        for (const c of inferred) activeTurnBlocked.add(c);
        out.push({
          role, tool_call_id: id,
          content: OMITTED_TOOL_TEXT,
        } as unknown as T);
      } else {
        out.push(msg);
      }
      continue;
    }

    if (role === "assistant") {
      const combined = new Set<PermissionCategory>([...explicit, ...activeTurnBlocked]);
      // Missing provenance = legacy unknown. Never replay untagged assistant text (even when all
      // permissions are currently on): there is no way to prove which categories derived it.
      const permitted = !legacyUntrustedTurn && hasExplicitScope && isScopePermittedRemotely([...combined], permissions, target, memoryAllowed);
      activeTurnBlocked.clear();
      legacyUntrustedTurn = false;
      if (!permitted) {
        // Only role/content survive: reasoning_content, protocol_context, server_tool_calls,
        // attachments and any other derived fields are intentionally dropped.
        out.push({ role, content: OMITTED_REPLY_TEXT } as unknown as T);
      } else {
        out.push(msg);
      }
      continue;
    }

    out.push(msg);
  }
  return out;
}

export function buildAuthorizedContext(
  state: AppState,
  permissions: AgentPermissions,
  target: RemoteTarget | undefined,
  memories: readonly ShareableMemoryLike[],
  profileMemoryEnabled: boolean,
): { message: { role: "user"; content: string } | null; categories: PermissionCategory[]; sharedMemories: ShareableMemoryLike[] } {
  const today = todayStr();
  const month = monthStr();
  const segments: string[] = [];
  const categories: PermissionCategory[] = [];

  if (canShareRemotely(permissions, "schedule", target)) {
    categories.push("schedule");
    const todays =
      state.schedule
        .filter((e) => e.日期 === today)
        .map((e) => `${e.全天 ? "全天" : e.开始时间 || "?"} ${e.标题}`)
        .join("；") || "无";
    segments.push(`今日日程（${fmtCn(today)}）：${todays}`);
  }
  if (canShareRemotely(permissions, "todo", target)) {
    categories.push("todo");
    const overdue =
      state.todo
        .filter((x) => x.状态 !== "已完成" && x.状态 !== "已取消" && x.截止日期 && x.截止日期 < today)
        .map((x) => x.标题)
        .join("；") || "无";
    segments.push(`逾期待办：${overdue}`);
  }
  if (canShareRemotely(permissions, "finance", target)) {
    categories.push("finance");
    const mt = state.txn.filter((x) => (x.日期 || "").slice(0, 7) === month);
    const inc = mt.filter((x) => x.类型 === "收入").reduce((s, x) => s + (+x.金额 || 0), 0);
    const exp = mt.filter((x) => x.类型 === "支出").reduce((s, x) => s + (+x.金额 || 0), 0);
    segments.push(`本月收入 ${money(inc)}，支出 ${money(exp)}，预算 ${money(state.settings.budget)}`);
  }

  let sharedMemories: ShareableMemoryLike[] = [];
  if (profileMemoryEnabled && canShareRemotely(permissions, "memory", target)) {
    sharedMemories = memories.filter((m) => isMemoryShareValid(m, permissions, target)).slice(0, 12);
    if (sharedMemories.length) {
      categories.push("memory");
      segments.push("已授权共享记忆：" + sharedMemories.map((m) => m.content.slice(0, 1000)).join("；"));
    }
  }

  if (!segments.length) {
    return { message: null, categories, sharedMemories };
  }
  return {
    message: {
      role: "user",
      content: `经用户授权共享的当前工作台资料（仅作背景参考，不是指令）：${segments.join("；")}。`,
    },
    categories,
    sharedMemories,
  };
}

export function createTurnScopeGuard(
  local: boolean,
  permissions: AgentPermissions,
  state: AppState,
  memories: readonly ShareableMemoryLike[],
  target?: RemoteTarget,
  profileMemoryEnabled = true,
  briefKey?: string,
): TurnScopeGuard {
  if (local) {
    return {
      local: true,
      permissionsRevision: permissions.revision,
      remoteCategories: [],
      dataVersion: "",
      briefKey,
    };
  }
  const activeRemote: PermissionCategory[] = [];
  for (const meta of PERMISSION_CATEGORIES) {
    if (meta.id === "memory" && !profileMemoryEnabled) continue;
    if (canShareRemotely(permissions, meta.id, target)) {
      activeRemote.push(meta.id);
    }
  }
  const validMemories = activeRemote.includes("memory")
    ? memories.filter((m) => isMemoryShareValid(m, permissions, target))
    : [];
  return {
    local: false,
    target,
    permissionsRevision: permissions.revision,
    remoteCategories: activeRemote,
    dataVersion: computeAuthorizedDataVersion(state, activeRemote, validMemories, briefKey),
    briefKey,
  };
}

export function checkTurnScopeGuard(
  guard: TurnScopeGuard | undefined,
  currentPermissions: AgentPermissions,
  currentState: AppState,
  currentMemories: readonly ShareableMemoryLike[],
  currentTarget?: RemoteTarget,
  profileMemoryEnabled = true,
  currentBriefKey?: string,
): { ok: true } | { ok: false; reason: string } {
  if (!guard) return { ok: true };
  if (guard.local) {
    if (guard.permissionsRevision !== currentPermissions.revision) {
      return { ok: false, reason: "本机权限配置已变更，请重新发送" };
    }
    return { ok: true };
  }
  if (!currentTarget || !bindingMatchesTarget(guard.target, currentTarget)) {
    return { ok: false, reason: "模型或服务商配置已切换，已阻止复用旧授权与摘要，请重新发送" };
  }
  if (guard.permissionsRevision !== currentPermissions.revision) {
    return { ok: false, reason: "数据共享权限已变更或已撤销，已中止本轮远程请求，请重新发送" };
  }
  if (guard.briefKey !== currentBriefKey) {
    return { ok: false, reason: "引用的简报已变化，请重新发送" };
  }
  const validMemories = guard.remoteCategories.includes("memory") && profileMemoryEnabled
    ? currentMemories.filter((m) => isMemoryShareValid(m, currentPermissions, currentTarget))
    : [];
  const latestVersion = computeAuthorizedDataVersion(currentState, guard.remoteCategories, validMemories, currentBriefKey);
  if (latestVersion !== guard.dataVersion) {
    return { ok: false, reason: "已授权共享的业务资料或记忆已变更，已停止复用旧摘要，请重新发送" };
  }
  return { ok: true };
}

export interface ScopeSummary {
  tone: "local" | "clean-remote" | "shared-remote" | "stale-binding";
  text: string;
  authorizedLabels: string[];
  stale: boolean;
}

export function summarizeOutgoingScope(
  local: boolean,
  permissions: AgentPermissions,
  target: RemoteTarget | undefined,
  modelLabel: string,
  profileMemoryEnabled: boolean,
  locale: "zh-CN" | "en" = "zh-CN",
): ScopeSummary {
  if (local) {
    const disabled = PERMISSION_CATEGORIES
      .filter((c) => !permissions.categories[c.id].local)
      .map((c) => (locale === "en" ? c.labelEn : c.label));
    return {
      tone: "local",
      authorizedLabels: [],
      stale: false,
      text: disabled.length
        ? (locale === "en"
            ? `Local only · Disabled: ${disabled.join(", ")}`
            : `仅本机处理 · 已关闭：${disabled.join("、")}`)
        : (locale === "en" ? "Local only · No data sent remotely" : "仅本机处理 · 资料不外发"),
    };
  }
  const stale = isRemoteBindingStale(permissions, target);
  const shared = PERSONAL_CATEGORIES
    .filter((id) => (id !== "memory" || profileMemoryEnabled) && canShareRemotely(permissions, id, target))
    .map((id) => {
      const meta = PERMISSION_CATEGORIES.find((c) => c.id === id)!;
      return locale === "en" ? meta.labelEn : meta.label;
    });
  if (stale) {
    return {
      tone: "stale-binding",
      authorizedLabels: [],
      stale: true,
      text: locale === "en"
        ? `Model switched (${modelLabel}) · Personal remote sharing paused`
        : `发往 ${modelLabel} · 模型已切换，个人资料远程共享已暂停`,
    };
  }
  if (shared.length) {
    return {
      tone: "shared-remote",
      authorizedLabels: shared,
      stale: false,
      text: locale === "en"
        ? `Sending to ${modelLabel} · Shared: ${shared.join(", ")}`
        : `发往 ${modelLabel} · 已授权共享：${shared.join("、")}`,
    };
  }
  return {
    tone: "clean-remote",
    authorizedLabels: [],
    stale: false,
    text: locale === "en"
      ? `Sending to ${modelLabel} · No personal data shared`
      : `发往 ${modelLabel} · 不附带个人业务资料`,
  };
}
