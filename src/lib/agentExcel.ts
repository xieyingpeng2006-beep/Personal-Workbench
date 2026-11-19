import { invoke } from "@tauri-apps/api/core";

export const EDIT_EXCEL = "edit_existing_excel";
export const INSPECT_EXCEL = "inspect_existing_excel";
export const EXCEL_INSPECT_TOOL = {
  type: "function",
  function: {
    name: INSPECT_EXCEL,
    description: "只读检查工作区已有 .xlsx 或 .xlsm 的工作表名称和顺序。编辑前不知道准确工作表名或用户按顺序指定工作表时使用。",
    parameters: { type: "object", properties: { path: { type: "string", description: "工作区内工作簿相对路径" } }, required: ["path"], additionalProperties: false },
  },
};
export const EXCEL_EDIT_TOOL = {
  type: "function",
  function: {
    name: EDIT_EXCEL,
    description: "用本机 Excel 编辑工作区里已有的 .xlsx 或 .xlsm，预览后由用户确认，自动保留备份并保存回原路径。每轮编辑一份工作簿，把该文件的所有改动放在同一次调用，最多 40 格。仅可写入文本、数字、布尔或清空，文本原样写入。正式保存前不得宣称已经写入。",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "工作区内已有文件的相对路径" },
        edits: {
          type: "array", minItems: 1, maxItems: 40,
          items: {
            type: "object", required: ["sheet", "cell", "content"], additionalProperties: false,
            properties: {
              sheet: { type: "string", description: "准确的工作表名称" },
              cell: { type: "string", description: "单格 A1 地址，例如 B12" },
              content: { oneOf: [
                { type: "object", properties: { kind: { const: "empty" } }, required: ["kind"], additionalProperties: false },
                ...["text", "number", "boolean"].map(kind => ({
                  type: "object", properties: { kind: { const: kind }, value: { type: kind === "text" ? "string" : kind } },
                  required: ["kind", "value"], additionalProperties: false,
                })),
              ] },
            },
          },
        },
      },
      required: ["path", "edits"],
      additionalProperties: false,
    },
  },
};

type Cell = { kind: "empty" | "text" | "number" | "boolean" | "formula" | "other"; value?: string | number | boolean | null };
export type ExcelPreview = { token: string; file: string; backup: string; changes: { sheet: string; cell: string; before: Cell; after: Cell }[] };
export type ExcelSaved = { file: string; backup: string; edited: number };

export function prepareExcel(workspaceId: string, args: Record<string, unknown>) {
  if (typeof args.path !== "string" || !Array.isArray(args.edits)) throw Error("需要工作簿相对路径和单元格改动");
  return invoke<ExcelPreview>("agent_excel_preview", { workspaceId, path: args.path, edits: args.edits });
}

export function discardExcel(preview: ExcelPreview) {
  void invoke("agent_excel_discard", { token: preview.token }).catch(() => {});
}

export async function saveExcel(workspaceId: string, preview: ExcelPreview) {
  const saved = await invoke<ExcelSaved>("agent_excel_commit", { workspaceId, token: preview.token });
  if (!saved || saved.edited !== preview.changes.length || saved.file !== preview.file || saved.backup !== preview.backup) {
    throw Error("未收到 Excel 保存回执，请检查原文件及备份");
  }
  return saved;
}

export function displayExcelCell(cell: Cell) {
  if (cell.kind === "empty") return "（空白）";
  if (cell.kind === "text") return "文本 " + JSON.stringify(cell.value);
  if (cell.kind === "formula") return "公式 " + cell.value;
  if (cell.kind === "boolean") return cell.value ? "TRUE" : "FALSE";
  return String(cell.value ?? "");
}
