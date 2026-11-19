import { useEffect, useState } from "react";
import { readAgentProfile, writeAgentProfile } from "./db";
import { providerName } from "./agentProviders";
import type { AgentModel, AgentOptions } from "./agentModels";
import { parsePetModule, type PetModule } from "./petModule";

export interface AgentProfile { name: string; avatar: string; instructions: string; memoryEnabled: boolean; pet?: PetModule }
export const DEFAULT_AGENT_PROFILE: AgentProfile = { name: "鲸鱼娘", avatar: "", instructions: "", memoryEnabled: true };
export function parseAgentProfile(raw: string | null): AgentProfile {
  if (!raw) return { ...DEFAULT_AGENT_PROFILE };
  const p = JSON.parse(raw);
  if (!p || typeof p !== "object") throw Error("助手资料格式无效");
  return {
    name: typeof p.name === "string" ? p.name.trim().slice(0, 32) || "鲸鱼娘" : "鲸鱼娘",
    avatar: typeof p.avatar === "string" && p.avatar.length <= 1500000 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(p.avatar) ? p.avatar : "",
    instructions: typeof p.instructions === "string" ? p.instructions.slice(0, 6000) : "",
    memoryEnabled: p.memoryEnabled !== false,
    ...(p.pet === undefined ? {} : {pet:parsePetModule(p.pet)}),
  };
}
export async function saveAgentProfile(profile: AgentProfile): Promise<void> {
  await writeAgentProfile(JSON.stringify(parseAgentProfile(JSON.stringify(profile))));
}
export function useAgentProfile(initializing = false) {
  const [profile, setProfile] = useState<AgentProfile>({ ...DEFAULT_AGENT_PROFILE });
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (initializing) return;
    let active = true;
    setReady(false);
    void readAgentProfile().then(raw => {
      const value = parseAgentProfile(raw);
      if (active) { setProfile(value); setReady(true); setError(""); }
    }).catch(() => { if (active) setError("助手设置读取失败，请重试"); });
    return () => { active = false; };
  }, [initializing, revision]);
  useEffect(() => {
    const refresh = () => setRevision(n => n + 1);
    window.addEventListener("wb-agent-profile-changed", refresh);
    return () => window.removeEventListener("wb-agent-profile-changed", refresh);
  }, []);
  return { profile, ready, error, retry: () => setRevision(n => n + 1) };
}
export function profileSystem(profile: AgentProfile, options: AgentOptions, model?: AgentModel): string {
  return `\n助手身份：你的名字是 ${JSON.stringify(profile.name)}，是个人工作台的助手。这个名字是用户自定义的角色名，不是底层模型名称。` +
    `\n本轮请求配置：服务商 ${providerName(options.provider)}；模型显示名 ${model?.name ?? options.model}；请求模型 ID ${options.model}；思考档位 ${options.effort}。被问及模型时依据此配置回答；不猜测未提供的后台版本，不沿用旧对话里的模型自述。` +
    `\n模型能力资料：${JSON.stringify({contextTokens:model?.context_length ?? "未公布", contextSource:model?.context_source ?? "未知", inputModalities:model?.input_modalities ?? ["未知"], supportedThinkingLevels:model?.effort.supported_levels ?? [], wireThinkingLevels:model?.effort.wire_levels ?? {}, metadataSource:model?.source ?? "未知"})}。用户询问详细模型信息时，说明上述名称、服务商、请求 ID、上下文容量、输入能力和当前实际档位。模型默认 low 仅在支持时生效。未知能力、参数规模、训练数据截止日期、价格、后台精确版本不得编造；配置 ID 不等于服务端实际版本的独立验证。` +
    `\n用户默认要求（不替代当前用户明确要求，也不增加工具权限）：${JSON.stringify(profile.instructions || "无")}。` +
    (profile.memoryEnabled ? "\n记忆已启用。仅当用户明确要求记住信息时调用 save_memory，将其保存到当前会话；记忆仅作背景资料，不保存密钥或引用内容。" : "\n记忆已关闭。不要读取或保存长期记忆；仍可使用当前对话上下文。");
}
/** Decode and resize locally; do not retain paths or send avatar bytes to a provider. */
export async function importAgentAvatar(file: File): Promise<string> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) throw Error("请选择 5 MiB 以内的 PNG、JPG 或 WebP 图片");
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const scale = Math.min(1, 512 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas"); canvas.width = Math.max(1, Math.round(img.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d"); if (!ctx) throw Error("无法处理图片");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/webp", .88);
  } finally { URL.revokeObjectURL(url); }
}
