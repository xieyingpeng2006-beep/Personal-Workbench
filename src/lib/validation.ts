export function normalizeDate(value: string): string {
  const match = value.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (!match) throw Error("日期格式无效：" + value);
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(+year, +month - 1, +day));
  if (
    +year < 1000 ||
    date.getUTCFullYear() !== +year ||
    date.getUTCMonth() + 1 !== +month ||
    date.getUTCDate() !== +day
  )
    throw Error("日期不存在：" + value);
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

export function validTime(value: string): boolean {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function finiteAmount(value: unknown, allowZero = false): number {
  const number = Number(value);
  if (!Number.isFinite(number) || (allowZero ? number < 0 : number <= 0))
    throw Error("金额必须为有限的" + (allowZero ? "非负数" : "正数"));
  return number;
}
