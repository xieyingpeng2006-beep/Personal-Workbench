export type PublicSearchEngine = "auto" | "ddg" | "bing";
export type WebSearchSource = "auto" | "public" | "hosted";

export const WEB_SEARCH_ENGINE_KEY = "wb_web_search_engine_v1";
/** Global default for every search turn; mounted Agent panels listen for changes. */
export const WEB_SEARCH_SOURCE_KEY = "wb_web_search_source_v1";
/** Older builds stored a source per session under this prefix. Those values are no longer read. */
export const LEGACY_WEB_SEARCH_SESSION_SOURCE_PREFIX = "wb_web_search_source_v1:";
export const WEB_SEARCH_SETTINGS_CHANGED_EVENT = "wb-web-search-settings-changed";

export const WEB_SEARCH_SOURCES: { id: WebSearchSource; label: string; labelEn: string; detail: string; detailEn: string }[] = [
  {
    id: "auto", label: "自动路由（默认）", labelEn: "Auto route (default)",
    detail: "优先模型内置联网，模型不支持、未连接或离线时回退公共检索",
    detailEn: "Prefer the model's built-in web search; fall back to public search when the model is unsupported, disconnected, or offline",
  },
  {
    id: "public", label: "仅公共检索", labelEn: "Public search only",
    detail: "只发送本轮查询词，不发送对话历史、附件或本机资料",
    detailEn: "Only the current query is sent — no conversation history, attachments, or local files",
  },
  {
    id: "hosted", label: "模型联网", labelEn: "Model web search",
    detail: "发送当前问题与按权限过滤的对话上下文，并按服务商规则计费",
    detailEn: "Sends the current question and permission-filtered conversation context; provider charges may apply",
  },
];

export const PUBLIC_SEARCH_ENGINES: { id: PublicSearchEngine; label: string; labelEn: string; detail: string; detailEn: string }[] = [
  {
    id: "auto", label: "自动", labelEn: "Auto",
    detail: "优先 DuckDuckGo，失败或没有结果时回退 Bing",
    detailEn: "Prefer DuckDuckGo; fall back to Bing when it fails or finds nothing",
  },
  {
    id: "ddg", label: "DuckDuckGo", labelEn: "DuckDuckGo",
    detail: "优先 DuckDuckGo，失败时如实说明并回退 Bing",
    detailEn: "Prefer DuckDuckGo; report failures honestly and fall back to Bing",
  },
  {
    id: "bing", label: "Bing", labelEn: "Bing",
    detail: "优先 Bing，失败时如实说明并回退 DuckDuckGo",
    detailEn: "Prefer Bing; report failures honestly and fall back to DuckDuckGo",
  },
];

export function publicSearchEngineLabel(engine: PublicSearchEngine): string {
  return PUBLIC_SEARCH_ENGINES.find((item) => item.id === engine)?.label ?? "自动";
}

export function webSearchSourceLabel(source: WebSearchSource): string {
  return WEB_SEARCH_SOURCES.find((item) => item.id === source)?.label ?? WEB_SEARCH_SOURCES[0].label;
}

export function loadPublicSearchEngine(): PublicSearchEngine {
  try {
    const raw = localStorage.getItem(WEB_SEARCH_ENGINE_KEY);
    if (raw === "ddg" || raw === "bing" || raw === "auto") return raw;
  } catch { /* storage is optional */ }
  return "auto";
}

function notifyWebSearchSettingsChanged(): void {
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(WEB_SEARCH_SETTINGS_CHANGED_EVENT));
  } catch { /* notifications are best-effort; the stored value still applies on the next read */ }
}

export function savePublicSearchEngine(engine: PublicSearchEngine): void {
  const next: PublicSearchEngine = engine === "ddg" || engine === "bing" ? engine : "auto";
  try { localStorage.setItem(WEB_SEARCH_ENGINE_KEY, next); } catch { /* keep current session selection */ }
  notifyWebSearchSettingsChanged();
}

/** Global (not per-session) search source. Defaults to automatic routing. */
export function loadWebSearchSource(): WebSearchSource {
  try {
    const raw = localStorage.getItem(WEB_SEARCH_SOURCE_KEY);
    if (raw === "public" || raw === "hosted" || raw === "auto") return raw;
  } catch { /* storage is optional */ }
  return "auto";
}

export function saveWebSearchSource(source: WebSearchSource): void {
  const next: WebSearchSource = source === "public" || source === "hosted" ? source : "auto";
  try { localStorage.setItem(WEB_SEARCH_SOURCE_KEY, next); } catch { /* keep current session selection */ }
  notifyWebSearchSettingsChanged();
}
