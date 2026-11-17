import { invoke } from "@tauri-apps/api/core";
import { processAttachment, readBytes, type ChatAttachment } from "./agentAttachments";
import type { WorkArtifact } from "./agentWork";
import { bytesBase64 } from "./agentFileEncoding";
import type { RequestScope } from "./requests";

const LIMIT = 32 * 1024 * 1024;
export const MEDIA_TOOLS = [
  { type: "function", function: { name: "export_source", description: "将本会话已有原文件原样导出，保留任意文件格式和全部字节。这不是格式转换。sourceId 必须来自附件或已有产物。", parameters: { type: "object", properties: { sourceId: { type: "string" } }, required: ["sourceId"] } } },
  { type: "function", function: { name: "convert_audio", description: "将本会话可解码的音频转换为真正的 16-bit PCM WAV。浏览器不支持的编解码器会明确失败；不更换扩展名冒充转换。", parameters: { type: "object", properties: { sourceId: { type: "string" } }, required: ["sourceId"] } } },
  { type: "function", function: { name: "transcribe_audio", description: "用户要求听取、转录音频/视频或提取歌词时，将本会话该文件发给 ElevenLabs 付费转录。生成完整文字与带时间戳 SRT/LRC。识别内容不等于可靠的歌曲身份匹配。不要自动转录普通附件。", parameters: { type: "object", properties: { sourceId: { type: "string" } }, required: ["sourceId"] } } },
  { type: "function", function: { name: "generate_music", description: "用户明确要求创作歌曲时，调用 ElevenLabs 付费生成真实 MP3。prompt 说明语言、风格、结构、歌词及人声；有人声时明确写入 prompt。instrumental=true 为纯器乐。失败或超时不得自动重复付费调用。", parameters: { type: "object", properties: { name: { type: "string" }, prompt: { type: "string", maxLength: 4100 }, seconds: { type: "integer", minimum: 3, maximum: 600 }, instrumental: { type: "boolean" } }, required: ["name", "prompt", "seconds", "instrumental"] } } },
];
export async function retainWorkFile(file: File): Promise<ChatAttachment> {
  if (file.size > LIMIT) throw Error(`${file.name} 超过 32 MB，请拆分后添加`);
  const data = bytesBase64(new Uint8Array(await readBytes(file)));
  const asset = await invoke<{ id: string }>("agent_file_store", { data });
  const attachment = await processAttachment(file);
  attachment.sourceId = asset.id;
  attachment.note = (attachment.note || "图片随消息发送") + "；原文件已保留";
  if (attachment.kind === "audio") {
    try { attachment.text = "音频标签（不是听取结果）：" + JSON.stringify(await invoke("agent_audio_info", { id: asset.id })); }
    catch { /* A readable audio stream need not have metadata supported by lofty. */ }
  }
  return attachment;
}
export async function sourceBytes(id: string): Promise<Uint8Array> {
  const data = await invoke<string>("agent_file_read", { id });
  return Uint8Array.from(atob(data), c => c.charCodeAt(0));
}
export async function speechWav(bytes: ArrayBuffer): Promise<Uint8Array> {
  const decoder = new AudioContext();
  try {
    const clip = await decoder.decodeAudioData(bytes);
    if (!clip.length || clip.duration > 120) throw Error("录音长度需大于 0 秒且不超过 120 秒");
    const rate = 16000;
    const context = new OfflineAudioContext(1, Math.ceil(clip.duration * rate), rate);
    const source = context.createBufferSource();
    source.buffer = clip;
    source.connect(context.destination);
    source.start();
    return encodeWav([(await context.startRendering()).getChannelData(0)], rate);
  } finally { await decoder.close(); }
}
export function encodeWav(channels: Float32Array[], sampleRate: number): Uint8Array {
  const frames = channels[0]?.length || 0;
  if (!frames || channels.length > 2 || channels.some(c => c.length !== frames) || !Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000) throw Error("音频采样参数无效");
  const size = frames * channels.length * 2;
  if (size + 44 > LIMIT) throw Error("转换后的 WAV 超过 32 MB，请缩短音频");
  const bytes = new Uint8Array(44 + size), view = new DataView(bytes.buffer);
  const label = (at: number, s: string) => bytes.set(new TextEncoder().encode(s), at);
  label(0, "RIFF"); view.setUint32(4, 36 + size, true); label(8, "WAVEfmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels.length, true); view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * channels.length * 2, true); view.setUint16(32, channels.length * 2, true); view.setUint16(34, 16, true); label(36, "data"); view.setUint32(40, size, true);
  for (let i = 0; i < frames; i++) for (let c = 0; c < channels.length; c++) { const n = Math.max(-1, Math.min(1, channels[c][i])); view.setInt16(44 + (i * channels.length + c) * 2, n < 0 ? n * 32768 : n * 32767, true); }
  return bytes;
}
type Word = { text: string; start: number; end: number; type: string };
export function timedTranscript(words: Word[], format: "srt" | "lrc"): string {
  const time = (seconds: number, srt: boolean) => { const n = Math.round(Math.max(0, seconds) * 1000); const pad = (v: number, w = 2) => String(v).padStart(w, "0"); return srt ? `${pad(Math.floor(n / 3600000))}:${pad(Math.floor(n / 60000) % 60)}:${pad(Math.floor(n / 1000) % 60)},${pad(n % 1000, 3)}` : `${pad(Math.floor(n / 60000))}:${pad(Math.floor(n / 1000) % 60)}.${pad(Math.floor(n % 1000 / 10))}`; };
  return (Array.isArray(words) ? words : []).filter(w => w && w.type === "word" && Number.isFinite(w.start) && Number.isFinite(w.end) && w.end >= w.start && typeof w.text === "string").map((w, i) => format === "srt" ? `${i + 1}\n${time(w.start, true)} --> ${time(w.end, true)}\n${w.text}\n` : `[${time(w.start, false)}]${w.text}`).join("\n");
}
function mediaName(value: string, extension: string): string {
  let name = value.replace(/\.[^.]+$/, "").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "").slice(0, 100) || "音频";
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) name = "音频_" + name;
  return name + "." + extension;
}
export async function runMediaTool(name: string, args: Record<string, unknown>, sources: { sourceId?: string; name: string; kind?: string }[], scope: RequestScope, current: () => boolean): Promise<WorkArtifact[]> {
  const source = sources.find(s => s.sourceId === args.sourceId);
  if (name !== "generate_music" && !source?.sourceId) throw Error("请选择当前会话中已保留的原文件");
  if ((name === "transcribe_audio" || name === "convert_audio") && !/\.(mp3|wav|flac|ogg|opus|m4a|aac|wma|mp4|webm|mov|mkv|avi)$/i.test(source!.name) && !["audio", "video"].includes(source!.kind || "")) throw Error("所选文件不是音频或视频");
  const artifact = (filename: string, sourceId: string, bytes: number): WorkArtifact => ({ id: crypto.randomUUID(), name: filename, sourceId, bytes, format: "file", title: filename, content: "" });
  if (name === "export_source") { const bytes = await sourceBytes(source!.sourceId!); return [artifact(source!.name, source!.sourceId!, bytes.length)]; }
  if (name === "convert_audio") {
    const bytes = await sourceBytes(source!.sourceId!);
    const context = new AudioContext();
    try {
      const audio = await context.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      if (!current()) throw Error("任务已停止");
      const wav = encodeWav(Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i)), audio.sampleRate);
      const asset = await invoke<{ id: string; bytes: number }>("agent_file_store", { data: bytesBase64(wav) });
      return [artifact(mediaName(source!.name, "wav"), asset.id, asset.bytes)];
    } finally { await context.close(); }
  }
  const request = scope.start();
  if (name === "generate_music") {
    const asset = await scope.invoke<{ id: string; bytes: number }>(request, "agent_audio_request", { operation: name, args });
    const filename = mediaName(String(args.name || "歌曲"), "mp3");
    return [artifact(filename, asset.id, asset.bytes)];
  }
  const response = await scope.invoke<{ text: string; words?: Word[] }>(request, "agent_audio_request", { operation: name, args: { sourceId: source!.sourceId } });
  const base = source!.name.replace(/\.[^.]+$/, "").slice(0, 90) + "-转录";
  const entries = [{ format: "txt" as const, content: response.text }, ...(["srt", "lrc"] as const).map(format => ({ format, content: timedTranscript(response.words || [], format) }))].filter(v => v.content.trim());
  if (!entries.length) throw Error("未识别到可转录的语音或歌词");
  const results: WorkArtifact[] = [];
  for (const entry of entries) {
    if (!current()) throw Error("任务已停止");
    const bytes = new TextEncoder().encode(entry.content);
    const asset = await invoke<{ id: string }>("agent_file_store", { data: bytesBase64(bytes) });
    results.push({ ...artifact(`${base}.${entry.format}`, asset.id, bytes.length), content: entry.content.slice(0, 150000) });
  }
  return results;
}
