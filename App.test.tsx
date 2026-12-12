import { expect, open, test } from "nsh/test";
import type { AlertDialogOptions } from "nsh/base";
import type { ProcessInfo } from "./src/monitor";

const rows: ProcessInfo[] = [
  { name: "Browser", pid: 101, identity: "browser-start", cpu: 7, cpuAvg: 7, memory: 8_388_608, user: "ada", status: "Sleeping" },
  { name: "Editor", pid: 202, identity: "editor-start", cpu: 22, cpuAvg: 22, memory: 4_194_304, user: "grace", status: "Running" },
  { name: "Worker", pid: 303, identity: "worker-start", cpu: 40, cpuAvg: 40, memory: 2_097_152, user: "service", status: "Running" },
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
