import { parseDeepSeekBatch, parseDeepSeekSelection, previewDeepSeekArchive } from "./deepseekChatImport";
import { DEEPSEEK_ARCHIVE_LIMIT, DEEPSEEK_IMPORT_BATCH, type DeepSeekImportItem, type DeepSeekImportReply, type DeepSeekImportRequest } from "./deepseekChatArchive";

let automatic: { bytes: Uint8Array; items: DeepSeekImportItem[]; index: number; skipped: number } | undefined;
function nextBatch(): DeepSeekImportReply {
  if (!automatic) throw Error("没有待导入的会话");
  const { bytes, items, index, skipped } = automatic;
  const end = Math.min(items.length, index + DEEPSEEK_IMPORT_BATCH);
  const batch = parseDeepSeekBatch(bytes, items.slice(index, end));
  const more = end < items.length;
  automatic = more ? { bytes, items, index: end, skipped: 0 } : undefined;
  return { ...batch, skipped: batch.skipped + skipped, more };
}

self.onmessage = async (event: MessageEvent<DeepSeekImportRequest>) => {
  let reply: DeepSeekImportReply;
  try {
    if ("next" in event.data) reply = nextBatch();
    else {
      const { file, ids, automatic: auto } = event.data;
      if (!file.size || file.size > DEEPSEEK_ARCHIVE_LIMIT) throw Error("请选择不超过 128 MiB 的 DeepSeek 导出 ZIP");
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (auto) {
        automatic = { bytes, ...previewDeepSeekArchive(bytes), index: 0 };
        reply = nextBatch();
      } else reply = ids ? parseDeepSeekSelection(bytes, ids) : previewDeepSeekArchive(bytes);
    }
  } catch (error) {
    automatic = undefined;
    reply = { error: error instanceof Error ? error.message : "无法读取 DeepSeek 导出包" };
  }
  self.postMessage(reply);
};
