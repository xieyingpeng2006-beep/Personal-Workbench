import { invoke } from "@tauri-apps/api/core";
import { importDeepSeekSessions } from "./agentConversation";
import type { DeepSeekImportReply, DeepSeekImportRequest } from "./deepseekChatArchive";

async function importArchive(id: string) {
  const bytes = await invoke<ArrayBuffer>("agent_web_read_archive", { id });
  const file = new File([bytes], "deepseek_data.zip", { type: "application/zip" });
  const worker = new Worker(new URL("./deepseekChatImport.worker.ts", import.meta.url), { type: "module" });
  let added = 0, unchanged = 0, skipped = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      worker.onerror = () => reject(Error("无法解析官网 ZIP"));
      worker.onmessage = (event: MessageEvent<DeepSeekImportReply>) => {
        const batch = event.data;
        if ("error" in batch) { reject(Error(batch.error)); return; }
        if (!("sessions" in batch)) { reject(Error("官网 ZIP 返回了无效的导入结果")); return; }
        void importDeepSeekSessions(batch.sessions).then(count => {
          added += count; unchanged += batch.sessions.length - count; skipped += batch.skipped;
          if (batch.more) worker.postMessage({ next: true } satisfies DeepSeekImportRequest);
          else resolve();
        }).catch(reject);
      };
      worker.postMessage({ file, automatic: true } satisfies DeepSeekImportRequest);
    });
    return `已存入官网引用库 ${added} 个会话${unchanged ? `，${unchanged} 个已存在` : ""}${skipped ? `，${skipped} 个无法导入` : ""}。`;
  } catch (error) {
    if (added) throw Error(`已存入 ${added} 个会话，其余导入失败`);
    throw error;
  } finally { worker.terminate(); }
}

// Multiple download-complete events and a renderer re-render share one queue.
let queue: Promise<void> = Promise.resolve();
export function importPendingDeepSeekArchives(notify: (message: string) => void) {
  queue = queue.catch(() => {}).then(async () => {
    const ids = await invoke<string[] | null>("agent_web_pending_archives");
    for (const id of ids ?? []) {
      try { notify(await importArchive(id)); }
      catch (error) {
        notify(`官网 ZIP 已下载，自动导入未完成：${error instanceof Error ? error.message : String(error)}。可在引用库重新选择文件。`);
      }
      await invoke("agent_web_finish_archive", { id });
    }
  });
  return queue;
}
