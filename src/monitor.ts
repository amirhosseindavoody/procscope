import { batch, cleanup, computed, signal } from "nsh";
import { SystemMonitor } from "procscope-native";

export interface ProcessInfo {
  name: string;
  pid: number;
  identity: string;
  cpu: number;
  cpuAvg: number;
  memory: number;
  user: string;
  status: string;
}

export interface ProcessDetails {
  path: string | null;
  command: string[] | null;
  startedAt: number | null;
  parentPid: number | null;
  threads: number | null;
}

interface Metrics {
  cpu: number;
  cores: number[];
  memoryUsed: number;
  memoryTotal: number;
  diskRead: number | null;
  diskWrite: number | null;
  netRx: number;
  netTx: number;
}

interface Sample extends Metrics {
  processes: ProcessInfo[];
}

export const historyLength = 60;
const sampleInterval = 1_000;

export function createMonitor() {
  const processes = signal<ProcessInfo[]>([]);
  const history = signal<Metrics[]>([]);
  const latest = computed(() => history().at(-1));
  const error = signal("");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  async function poll() {
    const started = Date.now();
    try {
      const sample: Sample = JSON.parse(await SystemMonitor.sample());
      if (stopped) return;
      const { processes: rows, ...metrics } = sample;
      batch(() => {
        processes.set(rows);
        history.update((previous) => [...previous.slice(1 - historyLength), metrics]);
        error.set("");
      });
    } catch (cause) {
      if (!stopped) error.set(errorMessage(cause));
    } finally {
      // Schedule after each reply so a slow sample cannot queue additional work.
      if (!stopped) timer = setTimeout(poll, Math.max(0, sampleInterval - (Date.now() - started)));
    }
  }

  void poll();
  cleanup(() => {
    stopped = true;
    clearTimeout(timer);
  });

  return { processes, history, latest, error };
}

export type Monitor = ReturnType<typeof createMonitor>;
export type SortKey = "name" | "pid" | "cpu" | "memory" | "user" | "status";
export type CpuMode = "avg" | "now";

export interface SortOrder {
  key: SortKey;
  descending: boolean;
}

export function visibleProcesses(rows: ProcessInfo[], query: string, sort: SortOrder, cpuMode: CpuMode) {
  const term = query.trim().toLowerCase();
  const visible = rows.filter((row) =>
    row.name.toLowerCase().includes(term) ||
    String(row.pid).includes(term) ||
    row.user.toLowerCase().includes(term),
  );
  const key = sort.key === "cpu" && cpuMode === "avg" ? "cpuAvg" : sort.key;
  const direction = sort.descending ? -1 : 1;

  return visible.sort((a, b) => {
    const left = a[key];
    const right = b[key];
    const order = typeof left === "number" && typeof right === "number"
      ? left - right
      : String(left).localeCompare(String(right));
    return direction * order || a.pid - b.pid;
  });
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function percent(value: number) {
  return `${value.toFixed(1)}%`;
}

export function bytes(value: number) {
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const precision = unit === 0 || value >= 100 ? 0 : 1;
  return `${value.toFixed(precision)} ${units[unit]}`;
}

export function memoryPercent(sample: Metrics) {
  return sample.memoryTotal > 0 ? 100 * sample.memoryUsed / sample.memoryTotal : 0;
}

export function rate(value: number | null) {
  return value == null ? "Unavailable" : `${bytes(value)}/s`;
}
