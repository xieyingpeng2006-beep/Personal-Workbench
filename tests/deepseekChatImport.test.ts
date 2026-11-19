import { strToU8, zipSync } from "fflate";
import { expect, it } from "vitest";
import { parseDeepSeekSelection, previewDeepSeekArchive } from "../src/lib/deepseekChatImport";

const updated = "2026-11-16T07:10:30.123456Z";
const id = "import-source-7";
const message = (id: number, parent_id: number | null, role: "USER" | "ASSISTANT", content: string, status = "FINISHED") => ({
  id, parent_id, role, status, fragments: [{ type: role === "USER" ? "REQUEST" : "RESPONSE", content }],
});
const conversation = {
  id, title: "深度求索导出", current_message_id: 2,
  messages: [
    message(1, null, "USER", "官网问题"),
    { ...message(2, 1, "ASSISTANT", "当前分支正文"), fragments: [
      { type: "THINK", content: "未展示的思考" }, { type: "RESPONSE", content: "当前分支正文" },
    ] },
    message(3, 1, "ASSISTANT", "已放弃的分支"),
  ],
};

function archive(value: unknown, version = 3) {
  const json = (value: unknown) => strToU8(JSON.stringify(value));
  return zipSync({
    "manifest.json": json({ export_format_version: version }),
    "chat_session_index.json": json([
      { id, title: "索引标题", updated_at: updated, message_count: 3 },
      { id: "missing", title: "损坏会话", updated_at: updated },
      { id: "../outside", title: "非法路径", updated_at: updated },
    ]),
    [`chat_sessions/${id}.json`]: json(value),
    "user.json": json({ email: "not-referenced@example.invalid" }),
  });
}

it("previews the indexed sources and imports only selected visible-branch text", () => {
  const zip = archive(conversation);
  expect(previewDeepSeekArchive(zip)).toEqual({ items: [
    { id, title: "索引标题", updated: Date.parse(updated), messages: 3 },
    { id: "missing", title: "损坏会话", updated: Date.parse(updated), messages: undefined },
  ], skipped: 1 });
  const result = parseDeepSeekSelection(zip, [id, "missing"]);
  expect(result.skipped).toBe(1);
  expect(result.sessions[0]).toMatchObject({
    id: `deepseek-web:${id}`, origin: "deepseek-web", mode: "chat", history: [],
    chat: [{ role: "user", content: "官网问题" }, { role: "assistant", content: "当前分支正文" }],
  });
});

it("rejects an unsupported export and skips an invalid selected message tree", () => {
  expect(() => previewDeepSeekArchive(archive(conversation, 4))).toThrow("第 3 版");
  const broken = { ...conversation, messages: [message(2, 2, "USER", "循环")] };
  expect(parseDeepSeekSelection(archive(broken), [id])).toEqual({ sessions: [], skipped: 1 });
});
