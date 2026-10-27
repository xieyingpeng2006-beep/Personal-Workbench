// Agent 工具定义（OpenAI function calling 格式）
// 权限分级：L0 = 只读直接执行；L2 = 写操作需确认卡片；L3 = 永不执行（本版不含）

export interface ToolDef {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export const TOOL_DEFS: ToolDef[] = [
  {
    type: "function",
    function: {
      name: "query_todo",
      description: "查询待办列表，可按状态筛选",
      parameters: {
        type: "object",
        properties: {
          status: { type: "string", enum: ["待办", "进行中", "已完成", "全部"], description: "状态筛选，默认全部" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "query_schedule",
      description: "查询日程，默认查询今天和未来 7 天的日程",
      parameters: {
        type: "object",
        properties: {
          date: { type: "string", description: "指定日期 YYYY-MM-DD，不传则查未来 7 天" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_budget_status",
      description: "查询本月收支与预算使用情况",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "create_todo",
      description: "创建一个待办事项",
      parameters: {
        type: "object",
        properties: {
          标题: { type: "string", description: "待办标题" },
          优先级: { type: "string", enum: ["P0", "P1", "P2", "P3"], description: "优先级，默认 P2" },
          截止日期: { type: "string", description: "截止日期 YYYY-MM-DD，可选" },
        },
        required: ["标题"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "complete_todo",
      description: "按标题将一个待办标记为已完成",
      parameters: {
        type: "object",
        properties: {
          标题: { type: "string", description: "待办标题（精确匹配）" },
        },
        required: ["标题"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "create_schedule",
      description: "创建一个日程事件",
      parameters: {
        type: "object",
        properties: {
          标题: { type: "string", description: "日程标题" },
          日期: { type: "string", description: "日期 YYYY-MM-DD，默认今天" },
          开始时间: { type: "string", description: "开始时间 HH:mm，可选" },
          地点: { type: "string", description: "地点，可选" },
        },
        required: ["标题"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "add_txn",
      description: "记一笔收支流水",
      parameters: {
        type: "object",
        properties: {
          类型: { type: "string", enum: ["支出", "收入"], description: "支出或收入" },
          金额: { type: "number", description: "金额（元）" },
          分类: { type: "string", description: "分类，如 吃饭/交通/工资 等" },
          备注: { type: "string", description: "备注，可选" },
        },
        required: ["类型", "金额"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "set_budget",
      description: "设置本月预算金额",
      parameters: {
        type: "object",
        properties: {
          金额: { type: "number", description: "预算金额（元）" },
        },
        required: ["金额"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delete_todo",
      description: "按标题删除一个待办",
      parameters: {
        type: "object",
        properties: {
          标题: { type: "string", description: "待办标题（精确匹配）" },
        },
        required: ["标题"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "find_free_slot",
      description: "在指定日期找一个空闲时间段",
      parameters: {
        type: "object",
        properties: {
          日期: { type: "string", description: "日期 YYYY-MM-DD，默认今天" },
          时长分钟: { type: "number", description: "需要的时长（分钟），默认 60" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_memory",
      description: "检索用户此前保存的记忆（偏好/习惯/待记事项）",
      parameters: {
        type: "object",
        properties: {
          关键词: { type: "string", description: "检索关键词，留空返回最近记忆" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "save_memory",
      description: "记住一件事（用户偏好、习惯、重要信息），供以后检索",
      parameters: {
        type: "object",
        properties: {
          内容: { type: "string", description: "要记住的内容" },
        },
        required: ["内容"],
      },
    },
  },
];

export const L2_TOOLS = new Set(["create_todo", "complete_todo", "create_schedule", "add_txn", "set_budget", "delete_todo"]);

// 撤销载荷（写前快照）：可序列化、可持久化到 agent_action，用于 30s 撤销与历史回滚
export interface UndoPayload {
  kind: "schedule" | "todo" | "txn" | "settings";
  op: "create" | "update" | "restore";
  id: string;
  before?: Record<string, unknown>;
  children?: string[];
}

// 生成人类可读的变更预览（用于确认卡片）
export function toolPreview(name: string, args: Record<string, unknown>): string {
  const s = (v: unknown) => String(v ?? "");
  switch (name) {
    case "create_todo":
      return `创建待办「${s(args.标题)}」${args.优先级 ? "（" + s(args.优先级) + "）" : ""}${args.截止日期 ? "，截止 " + s(args.截止日期) : ""}`;
    case "complete_todo":
      return `完成待办「${s(args.标题)}」`;
    case "create_schedule":
      return `创建日程「${s(args.标题)}」${args.日期 ? "（" + s(args.日期) + (args.开始时间 ? " " + s(args.开始时间) : "") + "）" : ""}${args.地点 ? " @ " + s(args.地点) : ""}`;
    case "add_txn":
      return `记一笔【${s(args.类型)}】¥${s(args.金额)}（${s(args.分类) || "其他"}）${args.备注 ? " · " + s(args.备注) : ""}`;
    case "set_budget":
      return `设置本月预算为 ¥${s(args.金额)}`;
    case "delete_todo":
      return `删除待办「${s(args.标题)}」`;
    case "find_free_slot":
      return `查找 ${s(args.日期) || "今天"} 的空闲时间段`;
    default:
      return name;
  }
}
