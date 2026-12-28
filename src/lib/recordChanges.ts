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
    if (undo.kind === "todo" && undo.successor) {
      const row = state.todo.find(t => t.id === undo.successor!.id);
      // Database hydration can reorder properties and normalize empty attachment lists.
      const signature = (t: TodoItem) => JSON.stringify([
        t.id, t.标题, t.状态, t.优先级, t.截止日期, t.备注, t.focus, t.parent_id,
        t.timing?.time, t.timing?.start, t.timing?.remindAtStart, t.timing?.advance, t.timing?.repeat, t.timing?.anchor, t.timing?.previous,
        (t.attachments ?? []).map(a => [a.name, a.dataUrl]),
      ]);
      if (row && (signature(row) !== signature(undo.successor) || state.todo.some(t => t.parent_id === row.id)))
        throw Error("下一期待办已更改，未自动撤销");
      state = removeRecordState(state, "todo", undo.successor.id);
    }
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
