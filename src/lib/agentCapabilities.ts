import {
  canReadLocally,
  canShareRemotely,
  isRemoteBindingStale,
  type AgentPermissions,
  type RemoteTarget,
} from "./agentPermissions";
import { supportsResearch } from "./agentResearch";
import { hostedSearch } from "./publicSearch";
import { usesChatCompletionTools, type AgentModel, type AgentOptions } from "./agentModels";
import { isCliAgentProvider, providerName, type AgentProvider } from "./agentProviders";
import type { AgentMode } from "./agentWork";

export type CapabilityStatus =
  | "ready"
  | "local_only"
  | "need_auth"
  | "need_setup"
  | "need_install"
  | "unchecked"
  | "unavailable";

export type CapabilityActionTarget =
  | "permissions"
  | "memory"
  | "local_models"
  | "usage_credentials"
  | "workspace"
  | "journal"
  | "task_center"
  | "today"
  | "schedule";

export interface CapabilityItem {
  id: string;
  group: string;
  title: string;
  summary: string;
  status: CapabilityStatus;
  statusLabel: string;
  detail: string;
  examples: string[];
  actionLabel?: string;
  actionTarget?: CapabilityActionTarget;
}

export interface CapabilityRuntimeInput {
  mode: AgentMode;
  localOnly: boolean;
  localModelReady: boolean;
  localModelName?: string;
  hasRemoteKey: boolean;
  provider: AgentProvider;
  options: AgentOptions;
  selectedModel?: AgentModel;
  configId?: string;
  isOnline: boolean;
  permissions: AgentPermissions;
  profileMemoryEnabled: boolean;
  workspaceConnected: boolean;
  workspacePath?: string;
  hasDesktop: boolean;
  /** 由能力页只读探测得到的系统条件；未提供时如实显示“未检测”。 */
  systemCalendar?: "unchecked" | "ready" | "need_auth" | "need_setup" | "unavailable";
  weatherEnabled?: boolean;
  microphonePermission?: "granted" | "denied" | "prompt" | "unknown" | "unavailable";
  offlineTranscription?: "available" | "missing" | "unknown";
  availableTools: readonly { function: { name: string } }[];
}

export const CAPABILITY_STATUS_LABELS: Record<CapabilityStatus, string> = {
  ready: "可用",
  local_only: "仅本机",
  need_auth: "需授权",
  need_setup: "需设置",
  need_install: "需安装",
  unchecked: "未检测",
  unavailable: "不可用",
};

function labelOf(status: CapabilityStatus): string {
  return CAPABILITY_STATUS_LABELS[status];
}

function personalDataCapability(
  category: "schedule" | "todo" | "finance" | "brief",
  input: CapabilityRuntimeInput,
  target: RemoteTarget | undefined,
  remoteReady: boolean,
  labels: {
    id: string;
    group: string;
    title: string;
    summary: string;
    examples: string[];
    defaultTarget?: CapabilityActionTarget;
    defaultActionLabel?: string;
  },
): CapabilityItem {
  const localOk = canReadLocally(input.permissions, category);
  if (!localOk) {
    return {
      ...labels,
      status: "need_auth",
      statusLabel: labelOf("need_auth"),
      detail: "本机读取权限已关闭，请先在「数据与权限」中开启本机读取。",
      examples: [],
      actionLabel: "前往数据权限",
      actionTarget: "permissions",
    };
  }
  if (input.localOnly) {
    return {
      ...labels,
      status: "local_only",
      statusLabel: labelOf("local_only"),
      detail: input.localModelReady
        ? `当前使用本地模型（${input.localModelName || "本机"}）与本机规则处理，数据不外发。`
        : "当前使用本机规则处理，数据不外发；可前往设置下载本地模型以增强理解。",
      actionLabel: input.localModelReady ? labels.defaultActionLabel : "配置本地模型",
      actionTarget: input.localModelReady ? labels.defaultTarget : "local_models",
    };
  }
  if (!input.hasRemoteKey) {
    return {
      ...labels,
      status: "local_only",
      statusLabel: labelOf("local_only"),
      detail: `当前未配置 ${providerName(input.provider)} 凭据；本机规则仍可用，远程推理需先配置密钥。`,
      actionLabel: "前往凭据管理",
      actionTarget: "usage_credentials",
    };
  }
  if (!input.isOnline) {
    return {
      ...labels,
      status: "unavailable",
      statusLabel: labelOf("unavailable"),
      detail: "当前处于离线状态，远程模型不可用；切回本地模式可继续本机使用。",
      examples: [],
    };
  }
  if (!remoteReady) {
    return {
      ...labels,
      status: "local_only",
      statusLabel: labelOf("local_only"),
      detail: "当前远程路由不支持工具调用，仅可使用本机规则或切换支持工具的模型。",
      actionLabel: "前往数据权限",
      actionTarget: "permissions",
    };
  }
  if (canShareRemotely(input.permissions, category, target)) {
    return {
      ...labels,
      status: "ready",
      statusLabel: labelOf("ready"),
      detail: `本机与当前远程模型（${input.selectedModel?.name || input.options.model}）均已授权，写操作仍须确认。`,
      actionLabel: "调整数据权限",
      actionTarget: "permissions",
    };
  }
  const stale = isRemoteBindingStale(input.permissions, target);
  return {
    ...labels,
    status: "local_only",
    statusLabel: labelOf("local_only"),
    detail: stale
      ? "已切换模型，远程共享已自动暂停；本机可用，如需远程模型读取请重新授权当前模型。"
      : "本机可用；远程共享默认关闭，如需让远程模型读取摘要请在「数据与权限」开启。",
    actionLabel: "前往数据权限",
    actionTarget: "permissions",
  };
}

/** 严格从当前工具目录、模型、运行时、W1 权限、工作区和网络状态派生助手能力清单（零副作用、零权限弹窗、零扣费）。 */
export function deriveAgentCapabilities(input: CapabilityRuntimeInput): CapabilityItem[] {
  const toolNames = new Set(input.availableTools.map((t) => t.function.name));
  const target: RemoteTarget | undefined =
    !input.localOnly && input.options.model
      ? { provider: input.provider, model: input.options.model, ...(input.configId ? { configId: input.configId } : {}) }
      : undefined;
  const remoteToolsSupported =
    !input.localOnly &&
    input.hasRemoteKey &&
    input.isOnline &&
    usesChatCompletionTools(input.options);

  const items: CapabilityItem[] = [];

  // 1. 日程与空档
  items.push(
    personalDataCapability("schedule", input, target, remoteToolsSupported && toolNames.has("query_schedule"), {
      id: "schedule",
      group: "日程与待办",
      title: "日程查询与空闲时段",
      summary: "查询今日/明日/历史日程，查找空闲档期，以及确认创建新日程。",
      examples: ["今天有什么安排", "明天下午安排开会 15:00-16:00"],
    }),
  );

  // 2. 待办事项
  items.push(
    personalDataCapability("todo", input, target, remoteToolsSupported && toolNames.has("query_todo"), {
      id: "todo",
      group: "日程与待办",
      title: "待办管理与完成",
      summary: "按状态和关键词查询待办，确认新建、完成或删除待办（支持重复周期）。",
      examples: ["待办里有没有周报", "建待办 整理本周会议纪要"],
    }),
  );

  // 3. 定时任务
  items.push({
    id: "scheduled_tasks",
    group: "日程与待办",
    title: "对话创建与管理定时任务",
    summary: "本机解析单次/每天/每周提醒，查询、暂停、恢复或运行定时任务（执行前需确认）。",
    status: "local_only",
    statusLabel: labelOf("local_only"),
    detail: "采用本机解析与任务中心调度，不依赖远程模型或联网，所有改动均先出确认卡片。",
    examples: ["每天 09:00 提醒我整理资料", "查看定时任务"],
    actionLabel: "打开任务中心",
    actionTarget: "task_center",
  });

  // 3.5 系统日历：只按真实检测结果显示，不因“在线”就冒充已连接
  const calendarState = input.systemCalendar ?? "unchecked";
  const calendarDetail: Record<NonNullable<CapabilityRuntimeInput["systemCalendar"]>, string> = {
    unchecked: "尚未检测本机日历连接，或上次连接结果已超过 5 分钟时效（连接/读取结果 5 分钟后自动失效）。请在日程页手动连接 Windows 日历或经典 Outlook；连接时由系统请求授权，本页不会主动弹权限框，也不代表已经可用。",
    ready: "最近 5 分钟内已连接并读取本机日历（结果 5 分钟后自动失效，需重新连接验证）。写入仍需日历权限与二次确认。",
    need_auth: "系统日历尚未授权；请到日程页手动连接，由系统弹出授权后再读取或写入。此状态 5 分钟后回到未检测。",
    need_setup: "尚未找到可用的系统日历来源；请到日程页选择 Windows 日历或经典 Outlook。此状态 5 分钟后回到未检测。",
    unavailable: "当前环境没有可用的系统日历连接器；日程页的本地日程仍可使用。此状态 5 分钟后回到未检测。",
  };
  items.push({
    id: "system_calendar",
    group: "日程与待办",
    title: "系统日历连接（Windows 日历 / 经典 Outlook）",
    summary: "在日程页手动连接本机系统日历，读取当天事项、写入或删除前二次确认，并可将外部事项复制为本地日程。",
    status: calendarState,
    statusLabel: labelOf(calendarState),
    detail: calendarDetail[calendarState],
    examples: [],
    actionLabel: "打开日程页",
    actionTarget: "schedule",
  });

  // 3.6 城市天气：受网络与天气显示开关共同影响
  const weatherEnabled = input.weatherEnabled !== false;
  const weatherStatus: CapabilityStatus = !input.isOnline ? "unavailable" : weatherEnabled ? "ready" : "need_setup";
  items.push({
    id: "weather",
    group: "日程与待办",
    title: "城市七日天气",
    summary: "在日程页按城市查询七日天气预报；只把城市名与坐标发往 Open-Meteo。",
    status: weatherStatus,
    statusLabel: labelOf(weatherStatus),
    detail: !input.isOnline
      ? "当前离线，无法查询天气；已缓存的本地视图仍可查看。"
      : !weatherEnabled
        ? "天气显示已隐藏，可在日程页底部的天气城市选择中重新启用。"
        : "在线天气查询可用（Open-Meteo）；在日程页选择城市后会获取七日预报，不发送日程正文。",
    examples: [],
    actionLabel: weatherEnabled ? "查看日程天气" : "启用天气显示",
    actionTarget: "schedule",
  });

  // 4. 财务与预算
  items.push(
    personalDataCapability("finance", input, target, remoteToolsSupported && toolNames.has("query_transactions"), {
      id: "finance",
      group: "财务与预算",
      title: "收支流水、预算与复盘",
      summary: "查询指定日期范围的流水与本月预算进度，确认记账或修改预算。",
      examples: ["本月支出明细", "本月预算", "记一笔 35 元午饭"],
    }),
  );

  // 5. 长期记忆
  const memLocal = input.profileMemoryEnabled && canReadLocally(input.permissions, "memory");
  const memRemote = memLocal && remoteToolsSupported && canShareRemotely(input.permissions, "memory", target);
  items.push({
    id: "memory",
    group: "记忆与简报",
    title: "长期记忆管理",
    summary: "保存用户偏好与习惯，按 Chat / Work 范围隔离；远程外发需总开关与逐条确认。",
    status: !memLocal ? "need_auth" : memRemote ? "ready" : "local_only",
    statusLabel: labelOf(!memLocal ? "need_auth" : memRemote ? "ready" : "local_only"),
    detail: !input.profileMemoryEnabled
      ? "长期记忆总开关已关闭，请在助手设置中启用。"
      : !canReadLocally(input.permissions, "memory")
        ? "记忆本机读取权限已关闭，请在「数据与权限」中开启。"
        : memRemote
          ? "本机记忆与当前模型逐条远程共享均已开启（自动拦截密钥与证件号）。"
          : "本机记忆可用；远程外发默认关闭，需在「数据与权限」开启并在「记忆管理」逐条确认。",
    examples: memLocal ? ["记住我回答问题时优先先给结论", "我的长期记忆"] : [],
    actionLabel: !memLocal ? "打开记忆设置" : "管理记忆与共享",
    actionTarget: !canReadLocally(input.permissions, "memory") ? "permissions" : "memory",
  });

  // 6. 早晚简报与追问
  items.push(
    personalDataCapability("brief", input, target, !input.localOnly && input.hasRemoteKey && input.isOnline, {
      id: "briefings",
      group: "记忆与简报",
      title: "早晚简报与指定日期追问",
      summary: "在今日页生成/归档早晚简报并按原 ID 跳转事项，或引用指定历史简报在助手中追问。",
      examples: ["这份简报有哪些日程？"],
      defaultActionLabel: "前往今日简报",
      defaultTarget: "today",
    }),
  );

  // 7. 工作区与文件生成（Work）
  const workLocal = canReadLocally(input.permissions, "workspace");
  const workRemote = canShareRemotely(input.permissions, "workspace", target);
  let workStatus: CapabilityStatus;
  let workDetail: string;
  let workActionLabel: string | undefined;
  let workActionTarget: CapabilityActionTarget | undefined;
  let workExamples: string[] = [];

  if (!workLocal) {
    workStatus = "need_auth";
    workDetail = "「工作区与文件」本机读取权限已关闭，请在「数据与权限」中重新开启。";
    workActionLabel = "前往数据权限";
    workActionTarget = "permissions";
  } else if (input.mode !== "work") {
    workStatus = "need_setup";
    workDetail = "当前处于 Chat 模式；切换到 Work 模式并连接目录后可读写工作区及编辑 Excel。";
  } else if (!input.hasRemoteKey) {
    workStatus = "need_setup";
    workDetail = `Work 文件与任务执行需先配置 ${providerName(input.provider)} API 凭据。`;
    workActionLabel = "前往凭据管理";
    workActionTarget = "usage_credentials";
  } else if (!input.isOnline) {
    workStatus = "unavailable";
    workDetail = "当前离线，无法调用远程 Work 模型。";
  } else if (isCliAgentProvider(input.provider)) {
    workStatus = "unavailable";
    workDetail = "当前所选 CLI 模型不支持工作区文件与产物生成工具，请切换到 API 模型。";
  } else if (!workRemote) {
    workStatus = "need_auth";
    workDetail = "「工作区与文件」远程共享已关闭，远程模型无法读取工作区文件。";
    workActionLabel = "前往数据权限";
    workActionTarget = "permissions";
  } else if (!input.workspaceConnected) {
    workStatus = "need_setup";
    workDetail = "尚未连接工作区目录；连接目录后可读取文件、编辑现有 Excel 并自动保存产物。";
    workActionLabel = "了解工作区入口";
    workActionTarget = "workspace";
    workExamples = ["制作一份项目介绍 PPT"];
  } else {
    workStatus = "ready";
    workDetail = `已连接工作区（${input.workspacePath || "本地目录"}），支持目录读取、Excel 差异预览编辑与产物保存。`;
    workExamples = ["列出当前工作区文件并梳理任务步骤", "制作月度计划表格"];
  }

  items.push({
    id: "workspace_files",
    group: "文件与工作区",
    title: "工作区文件、产物生成与 Excel 编辑",
    summary: "读取授权目录文件，生成 PPTX/DOCX/XLSX/PDF，或预览单元格差异后安全写回 Excel。",
    status: workStatus,
    statusLabel: labelOf(workStatus),
    detail: workDetail,
    examples: workExamples,
    actionLabel: workActionLabel,
    actionTarget: workActionTarget,
  });

  // 8. 联网搜索与公开网页读取
  const modelWebCapable =
    !input.localOnly &&
    input.hasRemoteKey &&
    (supportsResearch(input.options) || hostedSearch(input.options));
  let webStatus: CapabilityStatus;
  let webDetail: string;
  let webExamples: string[] = [];
  if (!input.isOnline) {
    webStatus = "unavailable";
    webDetail = "当前设备离线，联网搜索与公开网页读取均不可用。";
  } else if (modelWebCapable) {
    webStatus = "ready";
    webDetail = `当前模型（${input.selectedModel?.name || input.options.model}）支持智能联网搜索，同时支持无需密钥的「公共搜索」与 HTTPS 公开网页读取。`;
    webExamples = ["公共搜索 Open Meteo documentation", "读取网页 https://example.org/"];
  } else {
    webStatus = "ready";
    webDetail = "当前模型无内置搜索，但仍可通过显式指令「公共搜索 关键词」或「读取网页 https://...」使用本机公开检索（不发对话历史）。";
    webExamples = ["公共搜索 Open Meteo documentation", "读取网页 https://example.org/"];
  }
  items.push({
    id: "web_search",
    group: "联网与研究",
    title: "联网搜索与公开网页读取",
    summary: "支持指定模型内置搜索及无需密钥的公开检索、HTTPS 网页正文读取。",
    status: webStatus,
    statusLabel: labelOf(webStatus),
    detail: webDetail,
    examples: webExamples,
    actionLabel: !modelWebCapable && input.isOnline ? "配置云端凭据" : undefined,
    actionTarget: !modelWebCapable && input.isOnline ? "usage_credentials" : undefined,
  });

  // 9. 桌面控制、应用与音乐
  const deskLocal = canReadLocally(input.permissions, "desktop");
  const deskRemote = canShareRemotely(input.permissions, "desktop", target);
  let deskStatus: CapabilityStatus;
  let deskDetail: string;
  if (!input.hasDesktop) {
    deskStatus = "unavailable";
    deskDetail = "当前会话未挂载工作台桌面控制宿主。";
  } else if (!deskLocal) {
    deskStatus = "need_auth";
    deskDetail = "「桌面、应用与音乐」本机权限已关闭，请在「数据与权限」开启。";
  } else if (input.localOnly || !input.hasRemoteKey || !input.isOnline || !remoteToolsSupported || !deskRemote) {
    deskStatus = "local_only";
    deskDetail = "本机点歌、歌单、任务计划文件与常用应用控制可用（播放和启动前均需确认）。";
  } else {
    deskStatus = "ready";
    deskDetail = "本机与远程模型均可检索曲库、歌单、应用与任务计划（写操作和播放均需确认）。";
  }
  items.push({
    id: "desktop_music",
    group: "桌面与媒体",
    title: "曲库点歌、应用启动与任务计划",
    summary: "搜索本地/在线音乐曲库、管理歌单、查看 Markdown 任务计划与打开已登记应用。",
    status: deskStatus,
    statusLabel: labelOf(deskStatus),
    detail: deskDetail,
    examples: deskStatus === "ready" || deskStatus === "local_only" ? ["常用应用有哪些", "播放队列", "任务计划进度"] : [],
    actionLabel: deskStatus === "need_auth" ? "前往数据权限" : undefined,
    actionTarget: deskStatus === "need_auth" ? "permissions" : undefined,
  });

  // 10. 本机录音：按麦克风权限与浏览器录音能力分别展示
  const micState = input.microphonePermission ?? "unknown";
  const micStatus: CapabilityStatus =
    micState === "granted" ? "ready" : micState === "prompt" ? "need_auth" : micState === "unknown" ? "unchecked" : "unavailable";
  items.push({
    id: "journal_recording",
    group: "桌面与媒体",
    title: "录音笔记（本机麦克风）",
    summary: "在日记页录制本机语音并保存为 WAV 草稿，录音只保存在本机私有库，不会自动上传。",
    status: micStatus,
    statusLabel: labelOf(micStatus),
    detail:
      micState === "granted"
        ? "麦克风权限已授予；录音与草稿仅在本机保存，可在日记页开始录音（最长 30 分钟，写入失败时保留草稿可重试）。"
        : micState === "prompt"
          ? "麦克风权限尚未授予；只有点击日记页的「开始录音」时才会请求系统权限。"
          : micState === "denied"
            ? "麦克风权限已被拒绝；请在系统隐私设置中允许后重试。"
            : micState === "unavailable"
              ? "当前运行环境未提供麦克风录音接口。"
              : "尚未检测麦克风权限；本页不会主动请求系统权限。",
    examples: [],
    actionLabel: "前往日记",
    actionTarget: "journal",
  });

  // 11. 离线转写：读取本机引擎状态，缺失时明确“需安装”，不自动下载
  const transcribeState = input.offlineTranscription ?? "unknown";
  const transcribeStatus: CapabilityStatus =
    transcribeState === "available" ? "ready" : transcribeState === "missing" ? "need_install" : "unchecked";
  items.push({
    id: "offline_transcription",
    group: "桌面与媒体",
    title: "离线转写（本机引擎）",
    summary: "在日记页把已保存的录音离线转为文字；支持本机 Whisper 或 Windows 离线语音识别，不上传音频。",
    status: transcribeStatus,
    statusLabel: labelOf(transcribeStatus),
    detail: transcribeState === "available"
      ? "已检测到可用的本机离线转写引擎；只在需要转写时于本机处理音频。"
      : transcribeState === "missing"
        ? "未检测到可用的离线转写引擎或语言包；可在日记页的离线引擎配置中安装，能力页不会自动下载或请求权限。"
        : "尚未检测离线转写引擎；打开本页只会读取本机状态，不会下载模型、请求系统权限或上传音频。",
    examples: [],
    actionLabel: "前往日记",
    actionTarget: "journal",
  });

  return items;
}
