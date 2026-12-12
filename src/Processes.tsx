import { computed, List, resource, Scroll, signal, Text, untracked, View } from "nsh";
import type { Accessor, ListRef, TextStyle, ViewStyle } from "nsh";
import { AlertDialog, Button, Input, Tooltip } from "nsh/base";
import { SystemMonitor } from "procscope-native";
import { bytes, errorMessage, percent, visibleProcesses } from "./monitor";
import type { CpuMode, Monitor, ProcessDetails, ProcessInfo, SortKey, SortOrder } from "./monitor";
import { card, color, Icon, IconTile, muted, numbers, row, StatusBadge } from "./ui";

const columns: { key: SortKey; title: string; layout: ViewStyle }[] = [
  { key: "name", title: "Name", layout: { flex: 1.6, minWidth: 92 } },
  { key: "pid", title: "PID", layout: { width: 57 } },
  { key: "cpu", title: "CPU", layout: { width: 67 } },
  { key: "memory", title: "Memory", layout: { width: 79 } },
  { key: "user", title: "User", layout: { flex: 1, minWidth: 59 } },
  { key: "status", title: "Status", layout: { width: 86 } },
];

const rowHeight = 37;
const tableLayout: ViewStyle = { ...row, paddingLeft: 14, paddingRight: 16, gap: 6 };

function processKey(process: ProcessInfo) {
  return `${process.pid}:${process.identity}`;
}

export function createProcessSelection() {
  return {
    query: signal(""),
    sort: signal<SortOrder>({ key: "cpu", descending: true }),
    cpuMode: signal<CpuMode>("avg"),
    selectedKey: signal<string | null>(null),
  };
}

export function Processes(props: {
  monitor: Monitor;
  selection: ReturnType<typeof createProcessSelection>;
}) {
  const { query, sort, cpuMode, selectedKey } = props.selection;
  const processes = props.monitor.processes;
  const visible = computed(() => visibleProcesses(processes(), query(), sort(), cpuMode()));
  const selected = computed(() => processes().find((entry) => processKey(entry) === selectedKey()));
  const selectedTarget = computed(() => selected() ? selectedKey() : null);
  const busy = signal(false);
  const feedback = signal<{ text: string; error: boolean } | null>(null);
  let list: ListRef | undefined;

  const details = resource(selectedTarget, async () => {
    const process = untracked(selected);
    if (!process) return null;
    const details: ProcessDetails = JSON.parse(await SystemMonitor.details(process.pid, process.identity));
    return details;
  });

  function select(process: ProcessInfo) {
    selectedKey.set(processKey(process));
  }

  function sortBy(key: SortKey) {
    const current = sort();
    sort.set({
      key,
      descending: current.key === key ? !current.descending : key === "cpu" || key === "memory",
    });
    list?.scrollToOffset({ offset: 0, animated: false });
  }

  function toggleCpuMode() {
    cpuMode.set(cpuMode() === "avg" ? "now" : "avg");
    sort.set({ key: "cpu", descending: true });
    list?.scrollToOffset({ offset: 0, animated: false });
  }

  async function endTask() {
    // Capture the exact process before opening the dialog. The table keeps updating while it is open.
    const process = selected();
    if (busy() || !process) return;
    busy.set(true);
    feedback.set(null);
    try {
      const { action } = await AlertDialog.show({
        title: "End task?",
        description: `End ${process.name} (PID ${process.pid})? Unsaved work may be lost.`,
        actions: [
          { role: "cancel", id: "cancel", label: "Cancel" },
          { role: "destructive", id: "end", label: "End task" },
        ],
      });
      if (action !== "end") return;
      await SystemMonitor.endTask(process.pid, process.identity);
      feedback.set({ text: `End requested for ${process.name} (PID ${process.pid}).`, error: false });
      if (selectedKey() === processKey(process)) selectedKey.set(null);
    } catch (cause) {
      feedback.set({ text: errorMessage(cause), error: true });
    } finally {
      busy.set(false);
    }
  }

  return (
    <View style={{ ...row, alignItems: "stretch", flex: 1, minHeight: 0, gap: 14 }}>
      <View style={{ ...card, overflow: "hidden", flex: 1, minWidth: 0 }}>
        <View style={{
          ...row, justifyContent: "space-between", paddingHorizontal: 15, height: 59, gap: 10,
        }}>
          <Text style={{ color: color.text, fontSize: 15, fontWeight: 700 }}>Process list</Text>
          <ModeButton
            testID="cpu-mode"
            label={`CPU (${cpuMode()})`}
            hint={`Rank by ${cpuMode() === "avg" ? "current" : "average"} CPU`}
            onPress={toggleCpuMode}
          />
          <View style={{
            ...row, flex: 1, maxWidth: 242, height: 34, paddingLeft: 10, gap: 5, marginLeft: "auto",
            backgroundColor: color.subtle, borderWidth: 1, borderRadius: 7, borderColor: color.border,
          }}>
            <Icon name="search" color={color.muted} size={16} />
            <Input
              testID="process-search"
              accessibilityLabel="Search processes by name, PID, or user"
              value={query()}
              onChange={({ value }) => {
                query.set(value);
                list?.scrollToOffset({ offset: 0, animated: false });
              }}
              placeholder="Search name, PID, or user"
              autoCorrect={false}
              autoCapitalize="none"
              style={{ flex: 1, minWidth: 0, height: 32, color: color.text, fontSize: 12 }}
            />
          </View>
        </View>

        <View style={{
          ...tableLayout, height: 34, backgroundColor: color.subtle,
          borderTopWidth: 1, borderBottomWidth: 1, borderColor: color.hairline,
        }}>
          {columns.map(({ key, title, layout }) => (
            <Button
              testID={`sort-${key}`}
              accessibilityLabel={sort().key === key
                ? `Sort by ${title}, ${sort().descending ? "descending" : "ascending"}`
                : `Sort by ${title}`}
              onPress={() => sortBy(key)}
              style={{ ...row, ...layout, height: 32, gap: 4, cursor: "pointer" }}
            >
              <Text style={{
                color: sort().key === key ? color.blue : color.secondary,
                fontWeight: 700, fontSize: 11,
              }}>{key === "cpu" ? `CPU ${cpuMode()}` : title}</Text>
              <If when={sort().key === key}>
                <Text style={{ color: color.blue, fontSize: 11 }}>{sort().descending ? "↓" : "↑"}</Text>
              </If>
            </Button>
          ))}
        </View>

        <List
          testID="process-list"
          ref={(node) => { list = node; }}
          each={visible()}
          keyExtractor={processKey}
          estimatedItemSize={rowHeight}
          style={{ flex: 1, minHeight: 0 }}
          empty={<Text style={{ ...muted, padding: 16 }}>{
            props.monitor.latest() ? "No matching processes." : "Waiting for process data…"
          }</Text>}
        >
          {(process) => <ProcessRow process={process} cpuMode={cpuMode()} selectedKey={selectedKey} onSelect={select} />}
        </List>

        <View style={{
          ...row, justifyContent: "space-between", height: 32, paddingHorizontal: 14,
          borderTopWidth: 1, borderColor: color.hairline,
        }}>
          <Text style={muted}>{visible().length} of {processes().length} processes</Text>
          <If when={feedback()}>
            {(message) => (
              <Text
                testID="task-feedback"
                class="truncate"
                style={{ ...muted, flexShrink: 1, marginLeft: 12, color: message().error ? color.red : color.green }}
              >{message().text}</Text>
            )}
          </If>
        </View>
      </View>

      <View style={{ ...card, width: 252, overflow: "hidden" }}>
        <View style={{
          ...row, height: 59, paddingHorizontal: 15, borderBottomWidth: 1, borderColor: color.hairline,
        }}>
          <Text style={{ color: color.text, fontSize: 15, fontWeight: 700 }}>Process details</Text>
        </View>
        <If when={selected()} else={
          <Text style={{ ...muted, padding: 15 }}>Select a process to inspect it.</Text>
        }>
          {(process) => (
            <>
              <Scroll style={{ flex: 1, minHeight: 0 }}>
                <View style={{ padding: 15, gap: 14 }}>
                  <View style={{ ...row, gap: 10 }}>
                    <IconTile name="process" ink={color.blue} background={color.blueLight} size={40} />
                    <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                      <Text testID="selected-name" class="truncate" style={{
                        color: color.text, fontWeight: 700, fontSize: 16,
                      }}>{process().name}</Text>
                      <Text style={muted}>PID {process().pid}</Text>
                    </View>
                  </View>

                  <View style={{ ...row, gap: 7 }}>
                    <StatusBadge status={process().status} />
                    <Text class="truncate" style={{ ...muted, flex: 1 }}>{process().user}</Text>
                  </View>

                  <View style={{ ...row, gap: 8 }}>
                    <DetailStat label="CPU now" value={percent(process().cpu)} />
                    <DetailStat label="CPU avg" value={percent(process().cpuAvg)} />
                  </View>
                  <DetailStat label="Memory" value={bytes(process().memory)} />

                  <If when={details.loading()}><Text style={muted}>Loading details…</Text></If>
                  <If when={details.error()}>
                    <Text style={{ ...muted, color: color.red }}>{errorMessage(details.error())}</Text>
                  </If>
                  <If when={details.loading() || details.error() ? undefined : details()}>
                    {(entry) => <ExtraDetails details={entry} />}
                  </If>
                </View>
              </Scroll>
              <View style={{ padding: 14, borderTopWidth: 1, borderColor: color.hairline }}>
                <Button
                  testID="end-task"
                  onPress={endTask}
                  disabled={busy()}
                  busy={busy()}
                  style={{
                    ...row, justifyContent: "center", gap: 6, height: 34, borderWidth: 1,
                    borderColor: "#f3ccd1", borderRadius: 7, backgroundColor: color.redLight, cursor: "pointer",
                  }}
                  hoverStyle={{ backgroundColor: "#fce1e4" }}
                  disabledStyle={{ opacity: 0.55 }}
                >
                  <Icon name="stop" color={color.red} size={15} />
                  <Text style={{ color: color.red, fontSize: 12, fontWeight: 700 }}>End task</Text>
                </Button>
              </View>
            </>
          )}
        </If>
      </View>
    </View>
  );
}

function ProcessRow(props: {
  process: Accessor<ProcessInfo>;
  cpuMode: CpuMode;
  selectedKey: Accessor<string | null>;
  onSelect: (process: ProcessInfo) => void;
}) {
  const selected = () => props.selectedKey() === processKey(props.process());
  return (
    <Button
      testID={`process-${props.process().pid}`}
      selected={selected()}
      onPress={() => props.onSelect(props.process())}
      style={{
        ...tableLayout, height: rowHeight, cursor: "pointer", borderBottomWidth: 1,
        borderColor: color.hairline, backgroundColor: selected() ? color.blueLight : color.surface,
      }}
      hoverStyle={{ backgroundColor: selected() ? color.blueLight : color.subtle }}
    >
      <View style={{ ...row, ...columns[0].layout, gap: 7 }}>
        <Icon name="process" color={selected() ? color.blue : color.muted} size={14} />
        <Text class="truncate" style={{
          color: selected() ? color.blue : color.text, fontSize: 12, fontWeight: 600, flex: 1,
        }}>{props.process().name}</Text>
      </View>
      <Cell index={1} value={String(props.process().pid)} numeric />
      <CpuCell cpu={props.process().cpu} cpuAvg={props.process().cpuAvg} mode={props.cpuMode} />
      <Cell index={3} value={bytes(props.process().memory)} numeric />
      <Cell index={4} value={props.process().user} />
      <View style={columns[5].layout}><StatusBadge status={props.process().status} /></View>
    </Button>
  );
}

function ModeButton(props: { testID: string; label: string; hint: string; onPress: () => void }) {
  return (
    <Button
      testID={props.testID}
      accessibilityHint={props.hint}
      onPress={props.onPress}
      style={{
        ...row, height: 30, paddingHorizontal: 9, borderWidth: 1, borderRadius: 6,
        borderColor: color.border, backgroundColor: color.subtle, cursor: "pointer",
      }}
      hoverStyle={{ backgroundColor: color.blueLight }}
    >
      <Text style={{ color: color.blue, fontSize: 12, fontWeight: 700 }}>{props.label}</Text>
    </Button>
  );
}

function CpuCell(props: { cpu: number; cpuAvg: number; mode: CpuMode }) {
  const description = () => `CPU (now) ${percent(props.cpu)} · CPU (avg) ${percent(props.cpuAvg)}`;
  return (
    <View style={columns[2].layout} accessibilityLabel={description()} tooltip={
      <Tooltip style={{ ...card, padding: 8 }}><Text style={muted}>{description()}</Text></Tooltip>
    }>
      <Text style={{ ...numbers, color: color.secondary, fontSize: 12 }}>
        {percent(props.mode === "avg" ? props.cpuAvg : props.cpu)}
      </Text>
    </View>
  );
}

function Cell(props: { index: number; value: string; numeric?: boolean }) {
  const text: TextStyle = props.numeric ? numbers : {};
  return (
    <View style={columns[props.index].layout}>
      <Text class="truncate" style={{ ...text, color: color.secondary, fontSize: 12 }}>{props.value}</Text>
    </View>
  );
}

function DetailStat(props: { label: string; value: string }) {
  return (
    <View style={{
      flex: 1, gap: 3, borderRadius: 7, padding: 9, backgroundColor: color.subtle,
      borderWidth: 1, borderColor: color.hairline,
    }}>
      <Text style={muted}>{props.label}</Text>
      <Text style={{ ...numbers, color: color.text, fontSize: 14, fontWeight: 700 }}>{props.value}</Text>
    </View>
  );
}

function ExtraDetails(props: { details: Accessor<ProcessDetails> }) {
  const entry = props.details;
  const command = () => entry().command?.map((arg) => /\s|"/.test(arg) || arg === ""
    ? JSON.stringify(arg) : arg).join(" ");
  return (
    <View style={{ gap: 10 }}>
      <View style={{ ...row, justifyContent: "space-between", gap: 8 }}>
        <DetailField label="Parent PID" value={entry().parentPid?.toString()} />
        <DetailField label="Threads" value={entry().threads?.toString()} />
      </View>
      <DetailField
        label="Started"
        value={entry().startedAt == null ? null : new Date(entry().startedAt! * 1000).toLocaleString()}
      />
      <DetailField label="Executable path" value={entry().path} />
      <DetailField label="Command line" value={command()} />
    </View>
  );
}

function DetailField(props: { label: string; value?: string | null }) {
  return (
    <View style={{ gap: 4, minWidth: 0 }}>
      <Text style={{ ...muted, fontWeight: 600 }}>{props.label}</Text>
      <Text style={{ userSelect: "text", color: color.text, fontSize: 12 }}>{props.value || "Unavailable"}</Text>
    </View>
  );
}
