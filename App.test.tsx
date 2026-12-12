import { expect, open, test } from "nsh/test";
import type { AlertDialogOptions } from "nsh/base";
import type { ProcessInfo } from "./src/monitor";
import { processTable } from "./src/processTable";

const rows: ProcessInfo[] = [
  { name: "Browser", pid: 101, identity: "browser-start", cpu: 7, cpuAvg: 7, memory: 8_388_608, user: "ada", status: "Sleeping", programKey: "path:/bin/browser", category: "background" },
  { name: "Editor", pid: 202, identity: "editor-start", cpu: 22, cpuAvg: 22, memory: 4_194_304, user: "grace", status: "Running", programKey: "path:/bin/editor", category: "background" },
  { name: "Worker", pid: 303, identity: "worker-start", cpu: 40, cpuAvg: 40, memory: 2_097_152, user: "service", status: "Running", programKey: "path:/bin/worker", category: "background" },
];

const snapshot = {
  processes: rows,
  cpu: 32.5,
  cores: [40, 25],
  memoryUsed: 1_073_741_824,
  memoryTotal: 4_294_967_296,
  diskRead: 4096,
  diskWrite: 8192,
  netRx: 2048,
  netTx: 1024,
};

const browser: ProcessInfo = { ...rows[0], category: "app" };
const browserHelper: ProcessInfo = { ...rows[0], pid: 102, identity: "helper-start", cpu: 10, cpuAvg: 18 };
const groupedOptions = {
  query: "",
  sort: { key: "cpu", descending: true },
  cpuMode: "avg",
  groupBy: "program",
  expandedPrograms: new Set<string>(),
  collapsedCategories: new Set<ProcessInfo["category"]>(),
} as const;

function fixtures() {
  return {
    "SystemMonitor.sample": () => JSON.stringify(snapshot),
    "SystemMonitor.details": (pid: number) => {
      const process = rows.find((item) => item.pid === pid)!;
      return JSON.stringify({
        path: `/bin/${process.name.toLowerCase()}`,
        command: [process.name.toLowerCase(), "--ready"],
        startedAt: 1_700_000_000,
        parentPid: 1,
        threads: 3,
      });
    },
  };
}

test("groups by executable, sums metrics, and keeps matching helpers in Apps", () => {
  const separateBrowser = { ...rows[0], pid: 103, programKey: "path:/opt/browser" };
  const editor: ProcessInfo = { ...rows[1], category: "app" };
  const processes = [browser, browserHelper, separateBrowser, editor, rows[2]];
  const table = processTable(processes, groupedOptions);
  expect(table.count).toBe(5);
  expect(table.entries.map((row) => row.id)).toEqual([
    "category:app", "program:path:/bin/browser", "202:editor-start",
    "category:background", "303:worker-start", "103:browser-start",
  ]);
  const program = table.entries.find((row) => row.kind === "program");
  expect(program?.values.cpu).toBe(17);
  expect(program?.values.cpuAvg).toBe(25);
  expect(program?.values.memory).toBe(16_777_216);
  const rankedByCurrentCpu = processTable(processes, { ...groupedOptions, cpuMode: "now" });
  expect(rankedByCurrentCpu.entries[1].id).toBe("202:editor-start");

  const filtered = processTable(processes, { ...groupedOptions, query: "102" });
  expect(filtered.count).toBe(1);
  expect(filtered.entries.map((row) => row.id)).toEqual(["category:app", "102:helper-start"]);
});

test("uses friendly service names and keeps host PIDs separate", () => {
  const host: ProcessInfo = {
    ...rows[2], name: "svchost.exe", programKey: "path:svchost.exe", category: "system",
    services: [
      { name: "wuauserv", displayName: "Windows Update" },
      { name: "DoSvc", displayName: "Delivery Optimization" },
    ],
  };
  const secondHost: ProcessInfo = {
    ...host, pid: 304, services: [{ name: "Dnscache", displayName: "DNS Client" }],
  };
  const unidentifiedHost: ProcessInfo = { ...host, pid: 305, services: undefined };
  const processes = [host, secondHost, unidentifiedHost];
  const table = processTable(processes, groupedOptions);
  const entries = table.entries.filter((row) => row.kind === "process");
  expect(entries.map((row) => row.values.name)).toEqual([
    "Windows Update, Delivery Optimization", "DNS Client", "svchost.exe",
  ]);
  expect(entries[0].values.memory).toBe(host.memory);
  expect(entries[0].values.cpuAvg).toBe(host.cpuAvg);

  const byServiceName = processTable(processes, { ...groupedOptions, groupBy: "none", query: "dosvc" });
  expect(byServiceName.entries.map((row) => row.id)).toEqual(["303:worker-start"]);
  const byDisplayName = processTable(processes, { ...groupedOptions, query: "dns client" });
  expect(byDisplayName.entries.map((row) => row.id)).toEqual(["category:system", "304:worker-start"]);
});

test("expands a program, collapses its section, and switches to a flat process list", async () => {
  const app = await open("./App.tsx", {
    width: 1240,
    height: 760,
    modules: {
      "procscope-native": {
        ...fixtures(),
        "SystemMonitor.sample": () => JSON.stringify({
          ...snapshot, processes: [browser, browserHelper, rows[1], rows[2]],
        }),
      },
    },
  });
  const program = "id:program:path:/bin/browser";
  await app.waitFor(program);
  expect(app.texts()).toContain("Group by: Program");
  expect(app.texts()).toContain("Browser (2)");
  expect(app.texts()).toContain("25.0%");
  expect(app.texts()).toContain("16.0 MiB");
  expect(app.shows("id:process-101")).toBe(false);

  await app.press(program);
  await app.waitFor("id:process-101");
  expect(app.layout("id:process-102")!.y).toBeLessThan(app.layout("id:process-101")!.y);
  await app.press("id:process-101");
  await app.waitUntil(() => app.texts().includes("/bin/browser"));

  await app.press("id:category-app");
  expect(app.shows(program)).toBe(false);
  expect(app.shows("id:process-101")).toBe(false);
  await app.press("id:category-app");
  await app.waitFor("id:process-101");

  await app.press("id:group-mode");
  expect(app.texts()).toContain("Group by: None");
  expect(app.shows("id:category-app")).toBe(false);
  expect(app.shows(program)).toBe(false);
  expect(app.shows("id:process-101")).toBe(true);
  expect(app.layout("id:process-303")!.y).toBeLessThan(app.layout("id:process-101")!.y);
});

test("CPU ranking defaults to the average and can switch to the current sample", async () => {
  const app = await open("./App.tsx", {
    width: 1240,
    height: 760,
    modules: {
      "procscope-native": {
        ...fixtures(),
        "SystemMonitor.sample": () => JSON.stringify({
          ...snapshot,
          processes: rows.map((row) => ({ ...row, cpuAvg: row.pid === 303 ? 2 : row.cpuAvg })),
        }),
      },
    },
  });
  await app.waitFor("id:process-303");
  expect(app.texts()).toContain("CPU (avg)");
  expect(app.layout("id:process-202")!.y).toBeLessThan(app.layout("id:process-303")!.y);

  await app.press("id:cpu-mode");
  expect(app.texts()).toContain("CPU (now)");
  expect(app.layout("id:process-303")!.y).toBeLessThan(app.layout("id:process-202")!.y);

  await app.press("id:process-303");
  expect(app.texts()).toContain("CPU avg");
  expect(app.texts()).toContain("2.0%");
});

test("filters by PID and sorts by the chosen column", async () => {
  const app = await open("./App.tsx", {
    width: 1240,
    height: 760,
    modules: { "procscope-native": fixtures() },
  });
  await app.waitFor("id:process-303");
  expect(app.layout("id:process-303")!.y).toBeLessThan(app.layout("id:process-101")!.y);

  await app.press("id:sort-memory");
  expect(app.layout("id:process-101")!.y).toBeLessThan(app.layout("id:process-303")!.y);

  await app.type("id:process-search", "202");
  await app.waitFor("id:process-202");
  expect(app.shows("id:process-101")).toBe(false);
  expect(app.shows("id:process-303")).toBe(false);
  await app.press("id:process-202");
  await app.waitUntil(() => app.texts().includes("/bin/editor"));
  expect(app.texts()).toContain("editor --ready");
});

test("end task requires confirmation and uses the selected identity", async () => {
  const requests: unknown[][] = [];
  const dialogs: AlertDialogOptions[] = [];
  let action = "cancel";
  const app = await open("./App.tsx", {
    width: 1240,
    height: 760,
    modules: {
      "procscope-native": {
        ...fixtures(),
        "SystemMonitor.endTask": (...args: unknown[]) => { requests.push(args); return null; },
      },
      "nsh/base": {
        "AlertDialog.show": (options: AlertDialogOptions) => {
          dialogs.push(options);
          return { action };
        },
      },
    },
  });

  await app.waitFor("id:process-202");
  await app.press("id:process-202");
  await app.press("id:end-task");
  expect(dialogs[0].description).toContain("Editor (PID 202)");
  expect(dialogs[0].actions.map((entry) => entry.role)).toEqual(["cancel", "destructive"]);
  expect(requests).toEqual([]);

  action = "end";
  await app.press("id:end-task");
  await app.waitFor("id:task-feedback");
  expect(requests).toEqual([[202, "editor-start"]]);
});

test("performance shows live samples and preserves the process filter", async () => {
  let samples = 0;
  const app = await open("./App.tsx", {
    width: 1240,
    height: 760,
    modules: {
      "procscope-native": {
        ...fixtures(),
        "SystemMonitor.sample": () => {
          samples++;
          return JSON.stringify({ ...snapshot, cpu: samples >= 2 ? 38.5 : 32.5 });
        },
      },
    },
  });
  await app.waitFor("id:process-303");
  await app.type("id:process-search", "grace");
  await app.press("id:nav-performance");
  await app.waitFor("text:38.5%");
  expect(app.texts()).toContain("Per-core CPU");
  expect(app.texts()).toContain("4.0 KiB/s");
  expect(app.texts()).toContain("2.0 KiB/s");
  await app.press("id:nav-processes");
  expect(app.value("id:process-search")).toBe("grace");
  expect(app.shows("id:process-202")).toBe(true);
  expect(app.shows("id:process-303")).toBe(false);
});

test("loads actual processes through the native extension", async () => {
  const app = await open("./App.tsx", { width: 1240, height: 760 });
  await app.waitUntil(() => app.texts().some((line) => /^[1-9]\d* of [1-9]\d* processes$/.test(line)), {
    timeout: 10_000,
  });
  expect(app.shows("id:process-list")).toBe(true);
});
