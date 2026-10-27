import type { AppState } from "./types";
import { normalizeDate } from "./validation";

/** Only normalize unambiguous legacy values; never infer lost time zones or amounts. */
export function previewLegacyRepair(state: AppState) {
  const changes: string[] = [], issues: string[] = [];
  const date = (value: string, label: string, optional = false) => {
    if (!value && optional) return value;
    try {
      const next = normalizeDate(value.trim());
      if (next !== value) changes.push(`${label}：${value} → ${next}`);
      return next;
    } catch { issues.push(`${label}：日期“${value}”需手动核对`); return value; }
  };
  const next: AppState = {
    ...state,
    schedule: state.schedule.map(item => ({ ...item, 日期: date(item.日期, `日程「${item.标题}」`) })),
    todo: state.todo.map(item => ({ ...item, 截止日期: date(item.截止日期, `待办「${item.标题}」`, true) })),
    txn: state.txn.map(item => {
      let amount = item.金额;
      if (Number.isFinite(amount) && amount < 0 && item.账户 === "导入") {
        amount = Math.abs(amount); changes.push(`流水「${item.备注 || item.分类}」：${item.类型} ${item.金额} → ${amount}`);
      } else if (!Number.isFinite(amount) || amount <= 0) issues.push(`流水「${item.备注 || item.分类}」：金额需手动核对`);
      return { ...item, 日期: date(item.日期, `流水「${item.备注 || item.分类}」`), 金额: amount };
    }),
  };
  return { next, changes, issues };
}
