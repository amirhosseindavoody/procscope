import type { CpuMode, ProcessCategory, ProcessInfo, SortKey, SortOrder } from "./monitor";

type Values = Pick<ProcessInfo, SortKey | "cpuAvg">;
type ProcessEntry = {
  kind: "process";
  id: string;
  values: Values;
  process: ProcessInfo;
  child: boolean;
};
type ProgramEntry = {
  kind: "program";
  id: string;
  values: Values;
  count: number;
  expanded: boolean;
};
export type DataEntry = ProcessEntry | ProgramEntry;
export type CategoryEntry = {
  kind: "category";
  id: string;
  category: ProcessCategory;
  count: number;
  expanded: boolean;
};
export type TableEntry = DataEntry | CategoryEntry;

interface TableOptions {
  query: string;
  sort: SortOrder;
  cpuMode: CpuMode;
  groupBy: "program" | "none";
  collapsedCategories: ReadonlySet<ProcessCategory>;
  expandedPrograms: ReadonlySet<string>;
}

// An app's visible window promotes other processes with the same executable.
const categories: ProcessCategory[] = ["app", "background", "system"];
const categoryPriority: Record<ProcessCategory, number> = { app: 2, system: 1, background: 0 };

export function processKey(process: ProcessInfo) {
  return `${process.pid}:${process.identity}`;
}

export function processLabel(process: ProcessInfo) {
  const services = process.services?.map(({ name, displayName }) => displayName || name).filter(Boolean);
  return services?.join(", ") || process.name;
}

export function processTable(processes: ProcessInfo[], options: TableOptions) {
  const term = options.query.trim().toLowerCase();
  const matches = (process: ProcessInfo) => process.name.toLowerCase().includes(term)
    || String(process.pid).includes(term)
    || process.user.toLowerCase().includes(term)
    || process.services?.some(({ name, displayName }) =>
      name.toLowerCase().includes(term) || displayName.toLowerCase().includes(term),
    );
  const compare = (left: DataEntry, right: DataEntry) => compareValues(left.values, right.values, options);
  if (options.groupBy === "none") {
    const entries = processes.filter(matches).map((process) => processEntry(process)).sort(compare);
    return { entries, count: entries.length };
  }

  let count = 0;
  const programs = new Map<string, { category: ProcessCategory; members: ProcessInfo[] }>();
  for (const process of processes) {
    const id = programId(process);
    const program = programs.get(id) ?? { category: process.category, members: [] };
    // Consider every member's category so a helper stays with its app during a search.
    if (categoryPriority[process.category] > categoryPriority[program.category]) {
      program.category = process.category;
    }
    if (matches(process)) {
      program.members.push(process);
      count++;
    }
    programs.set(id, program);
  }

  const byCategory: Record<ProcessCategory, { entry: DataEntry; children: ProcessEntry[] }[]> = {
    app: [], background: [], system: [],
  };
  for (const [id, { category, members }] of programs) {
    if (members.length === 0) continue;
    if (members.length === 1) {
      byCategory[category].push({ entry: processEntry(members[0]), children: [] });
      continue;
    }
    const expanded = options.expandedPrograms.has(id);
    byCategory[category].push({
      entry: { kind: "program", id, values: programTotals(members), count: members.length, expanded },
      children: expanded ? members.map((process) => processEntry(process, true)).sort(compare) : [],
    });
  }

  const entries: TableEntry[] = [];
  for (const category of categories) {
    const rows = byCategory[category];
    if (rows.length === 0) continue;
    const expanded = !options.collapsedCategories.has(category);
    const processCount = rows.reduce((sum, { entry }) => sum + (entry.kind === "program" ? entry.count : 1), 0);
    entries.push({ kind: "category", id: `category:${category}`, category, count: processCount, expanded });
    if (!expanded) continue;
    rows.sort((left, right) => compare(left.entry, right.entry));
    for (const { entry, children } of rows) entries.push(entry, ...children);
  }
  return { entries, count };
}

function programId(process: ProcessInfo) {
  // Multiple services share one PID's counters. Keep each host separate, even
  // when SCM cannot expose the services of an individual svchost instance.
  if (process.services?.length || (process.category === "system" && process.name.toLowerCase() === "svchost.exe")) {
    return `host:${processKey(process)}`;
  }
  return `program:${process.programKey}`;
}

function processEntry(process: ProcessInfo, child = false): ProcessEntry {
  return {
    kind: "process", id: processKey(process), process, child,
    values: { ...process, name: processLabel(process) },
  };
}

function programTotals(members: ProcessInfo[]): Values {
  const first = members[0];
  const totals = { name: first.name, pid: first.pid, cpu: 0, cpuAvg: 0, memory: 0, user: first.user, status: "" };
  for (const process of members) {
    totals.cpu += process.cpu;
    totals.cpuAvg += process.cpuAvg;
    totals.memory += process.memory;
    if (process.pid < totals.pid) {
      totals.pid = process.pid;
      totals.name = process.name;
    }
    if (process.user !== first.user) totals.user = "Multiple users";
  }
  return totals;
}

function compareValues(a: Values, b: Values, { sort, cpuMode }: TableOptions) {
  const key = sort.key === "cpu" && cpuMode === "avg" ? "cpuAvg" : sort.key;
  const left = a[key];
  const right = b[key];
  const order = typeof left === "number" && typeof right === "number"
    ? left - right
    : String(left).localeCompare(String(right));
  return (sort.descending ? -order : order) || a.pid - b.pid;
}
