import { mount, platform, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Window } from "nsh/desktop";
import { bytes, createMonitor, memoryPercent, percent } from "./src/monitor";
import { Performance } from "./src/Performance";
import { createProcessSelection, Processes } from "./src/Processes";
import { card, color, Icon, IconTile, muted, numbers, row } from "./src/ui";

type Page = "processes" | "performance";

function App() {
  const page = signal<Page>("processes");
  const monitor = createMonitor();
  const selection = createProcessSelection();
  const { latest, processes, error } = monitor;
  const platformLabel = platform.os === "windows" ? "Windows" : platform.os === "linux" ? "Linux" : platform.os;

  return (
    <View style={{ ...row, alignItems: "stretch", flex: 1, backgroundColor: color.background }}>
      <View style={{
        width: 169, padding: 13, paddingTop: 23, gap: 22, backgroundColor: color.sidebar,
        borderRightWidth: 1, borderColor: color.border,
      }}>
        <View style={{ ...row, gap: 9, paddingLeft: 3 }}>
          <IconTile name="pulse" ink="#ffffff" background={color.blue} size={33} />
          <Text style={{ color: color.text, fontSize: 17, fontWeight: 800 }}>procscope</Text>
        </View>
        <View style={{ gap: 5 }}>
          <NavButton page="processes" title="Processes" selected={page() === "processes"} navigate={page.set} />
          <NavButton page="performance" title="Performance" selected={page() === "performance"} navigate={page.set} />
        </View>
        <View style={{ flex: 1 }} />
        <View style={{ ...row, paddingHorizontal: 8, paddingVertical: 5, gap: 7 }}>
          <Icon name="process" color={color.muted} size={15} />
          <Text style={muted}>{platformLabel}</Text>
        </View>
      </View>

      <View style={{ flex: 1, minWidth: 0, paddingHorizontal: 22, paddingVertical: 19, gap: 15 }}>
        <View style={{ ...row, justifyContent: "space-between" }}>
          <Text style={{ color: color.text, fontSize: 29, fontWeight: 800 }}>
            {page() === "processes" ? "Processes" : "Performance"}
          </Text>
          <View style={{
            ...row, gap: 6, paddingHorizontal: 9, height: 25, borderRadius: 6,
            backgroundColor: error() ? color.redLight : color.greenLight,
          }}>
            <View style={{
              width: 6, height: 6, borderRadius: 3, backgroundColor: error() ? color.red : color.green,
            }} />
            <Text style={{ color: error() ? color.red : color.green, fontSize: 11, fontWeight: 700 }}>
              {error() ? "Sampling error" : latest() ? "Live · 1 s" : "Starting…"}
            </Text>
          </View>
        </View>
        <If when={error()}>
          <Text style={{ ...muted, color: color.red }}>{error()}</Text>
        </If>
        <If when={page() === "processes"} else={<Performance monitor={monitor} />}>
          <View style={{ ...row, alignItems: "stretch", gap: 12 }}>
            <Summary
              title="CPU usage"
              icon="pulse"
              value={latest() ? percent(latest()!.cpu) : "—"}
              note={latest() ? `${latest()!.cores.length} logical processors` : ""}
              ink={color.blue}
              tint={color.blueLight}
            />
            <Summary
              title="Memory usage"
              icon="memory"
              value={latest() ? percent(memoryPercent(latest()!)) : "—"}
              note={latest() ? `${bytes(latest()!.memoryUsed)} of ${bytes(latest()!.memoryTotal)}` : ""}
              ink={color.violet}
              tint={color.violetLight}
            />
            <Summary
              title="Processes"
              icon="processes"
              value={latest() ? String(processes().length) : "—"}
              ink={color.green}
              tint={color.greenLight}
            />
          </View>
          <Processes monitor={monitor} selection={selection} />
        </If>
      </View>
    </View>
  );
}

function NavButton(props: { page: Page; title: string; selected: boolean; navigate: (page: Page) => void }) {
  return (
    <Button
      testID={`nav-${props.page}`}
      selected={props.selected}
      onPress={() => props.navigate(props.page)}
      style={{ ...row, height: 40, gap: 9, paddingHorizontal: 9, borderRadius: 7, cursor: "pointer" }}
      selectedStyle={{ backgroundColor: color.blueLight }}
      hoverStyle={{ backgroundColor: color.blueLight }}
    >
      <Icon name={props.page} color={props.selected ? color.blue : color.secondary} />
      <Text style={{
        color: props.selected ? color.blue : color.secondary, fontWeight: props.selected ? 700 : 600, fontSize: 13,
      }}>{props.title}</Text>
    </Button>
  );
}

function Summary(props: {
  title: string;
  icon: "pulse" | "memory" | "processes";
  value: string;
  note?: string;
  ink: string;
  tint: string;
}) {
  return (
    <View style={{ ...card, ...row, flex: 1, gap: 11, padding: 13, minWidth: 0 }}>
      <IconTile name={props.icon} ink={props.ink} background={props.tint} size={39} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ color: color.secondary, fontWeight: 600, fontSize: 12 }}>{props.title}</Text>
        <Text style={{ ...numbers, color: color.text, fontSize: 23, fontWeight: 800 }}>{props.value}</Text>
        <If when={props.note}><Text class="truncate" style={muted}>{props.note}</Text></If>
      </View>
    </View>
  );
}

mount(() => <Window id="main"><App /></Window>);
