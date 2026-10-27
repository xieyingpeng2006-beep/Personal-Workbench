import type { AppState, ScheduleEvent, TodoItem, Txn } from "./types";
import type { UndoPayload } from "./tools";

export function removeRecordState(
  state: AppState,
  kind: "schedule" | "todo" | "txn",
  id: string,
): AppState {
  if (kind === "todo")
    return {
      ...state,
      todo: state.todo
        .filter((item) => item.id !== id)
        .map((item) =>
          item.parent_id === id ? { ...item, parent_id: "" } : item,
        ),
    };
  return { ...state, [kind]: state[kind].filter((item) => item.id !== id) };
}

export function restoreUndo(state: AppState, undo: UndoPayload): AppState {
  if (undo.kind === "settings")
    return {
      ...state,
      settings: { ...state.settings, budget: Number(undo.before?.budget) || 0 },
    };
  const kind = undo.kind;
  if (undo.op === "create") return removeRecordState(state, kind, undo.id);
  if (undo.op === "update") {
    if (!state[kind].some((item) => item.id === undo.id))
      throw Error("原记录已删除，无法撤销修改");
    return {
      ...state,
      [kind]: state[kind].map((item) =>
        item.id === undo.id ? { ...item, ...undo.before, id: undo.id } : item,
      ),
    };
  }
  if (!undo.before) throw Error("缺少恢复快照");
  if (state[kind].some((item) => item.id === undo.id))
    throw Error("原记录已存在，未覆盖现有数据");
  const record = { ...undo.before, id: undo.id } as unknown as
    | ScheduleEvent
    | TodoItem
    | Txn;
  if (kind === "todo") {
    const todo = record as TodoItem;
    const parent = state.todo.some((item) => item.id === todo.parent_id)
      ? todo.parent_id
      : "";
    return {
      ...state,
      todo: [
        { ...todo, parent_id: parent },
        ...state.todo.map((item) =>
          undo.children?.includes(item.id) && !item.parent_id
            ? { ...item, parent_id: undo.id }
            : item,
        ),
      ],
    };
  }
  return { ...state, [kind]: [record, ...state[kind]] };
}
