import { ACCOUNTS, type Account } from "./types";

export function transactionAccounts(accounts: readonly Account[], historical?: string) {
  const names = accounts.length ? accounts.filter(account => !account.archived).map(account => account.name) : ACCOUNTS;
  return [...new Set(historical ? [...names, historical] : names)];
}

export function budgetUsage(expense: number, budget: number) {
  const spent = Math.round(expense * 100), limit = Math.round(budget * 100);
  const percent = limit > 0 ? Math.round(spent * 100 / limit) : 0;
  const label = limit <= 0 ? "未设置预算" : spent > limit ? "已超支" : spent === limit ? "已用完" : spent >= limit * .8 ? "接近上限" : "";
  return { percent, width: Math.min(100, percent), label };
}
