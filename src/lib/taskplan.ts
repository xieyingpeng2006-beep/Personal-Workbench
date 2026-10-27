export interface PlanTask {
  lineNo: number;
  checked: boolean;
  text: string;
  section: string;
}
export interface PlanGroup {
  title: string;
  tasks: PlanTask[];
}
export interface TaskPlan {
  path: string;
  lines: string[];
  tasks: PlanTask[];
  groups: PlanGroup[];
}

export function parseTasks(md: string): { lines: string[]; tasks: PlanTask[]; groups: PlanGroup[] } {
  const lines = md.split("\n");
  const tasks: PlanTask[] = [];
  let curSection = "";
  lines.forEach((line, i) => {
    // Keep the raw CRLF in lines for compare-and-write, but parse visible text.
    line = line.replace(/\r$/, "");
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      curSection = h[2].trim();
      return;
    }
    const c = line.match(/^(\s*)[-*]\s+\[([ xX])\]\s*(.*)$/);
    if (c) {
      tasks.push({
        lineNo: i,
        checked: c[2].toLowerCase() === "x",
        text: c[3].trim(),
        section: curSection,
      });
    }
  });
  const groups: PlanGroup[] = [];
  tasks.forEach((t) => {
    let last = groups[groups.length - 1];
    if (!last || last.title !== t.section) {
      groups.push({ title: t.section, tasks: [] });
      last = groups[groups.length - 1];
    }
    last.tasks.push(t);
  });
  return { lines, tasks, groups };
}

export function toggleLine(lines: string[], lineNo: number): string[] | null {
  const line = lines[lineNo];
  if (line == null) return null;
  let next: string;
  if (/\[ \]/.test(line)) next = line.replace(/\[ \]/, "[x]");
  else if (/\[[xX]\]/.test(line)) next = line.replace(/\[[xX]\]/, "[ ]");
  else return null;
  const copy = lines.slice();
  copy[lineNo] = next;
  return copy;
}

export function findBreakpoint(tasks: PlanTask[]): PlanTask | null {
  for (const t of tasks) if (!t.checked) return t;
  return null;
}
