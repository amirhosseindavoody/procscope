import { Canvas, computed, List, Scroll, Text, View } from "nsh";
import type { Accessor } from "nsh";
import { bytes, historyLength, memoryPercent, percent, rate } from "./monitor";
import type { Monitor } from "./monitor";
import { card, color, IconTile, muted, numbers, row } from "./ui";

type History = ReturnType<Monitor["history"]>;
type ChartIcon = "pulse" | "memory" | "disk" | "network";
type Series = {
  label: string;
  color: string;
  value: (sample: History[number]) => number | null;
};

const cpu: Series[] = [{ label: "Usage", color: color.blue, value: (sample) => sample.cpu }];
const memory: Series[] = [{ label: "Used", color: color.violet, value: memoryPercent }];
const disk: Series[] = [
  { label: "Read", color: color.amber, value: (sample) => sample.diskRead },
  { label: "Write", color: color.violet, value: (sample) => sample.diskWrite },
];
const network: Series[] = [
  { label: "Receive", color: color.green, value: (sample) => sample.netRx },
  { label: "Send", color: color.blue, value: (sample) => sample.netTx },
];

export function Performance(props: { monitor: Monitor }) {
  const history = props.monitor.history;
  const latest = props.monitor.latest;
  const coreCount = computed(() => latest()?.cores.length ?? 0);
  const cores = computed(() => Array.from({ length: coreCount() }, (_, index) => index));

  return (
    <Scroll
      testID="performance-view"
      style={{ flex: 1, minHeight: 0 }}
      contentStyle={{ gap: 12, paddingBottom: 3 }}
    >
      <View style={{ ...row, justifyContent: "space-between", paddingHorizontal: 2 }}>
        <Text style={{ color: color.text, fontWeight: 700, fontSize: 15 }}>System activity</Text>
        <Text style={muted}>Last 60 seconds</Text>
      </View>
      <View style={{ ...row, alignItems: "stretch", gap: 12 }}>
        <Chart
          title="CPU"
          icon="pulse"
          tint={color.blueLight}
          metrics={latest() ? percent(latest()!.cpu) : "—"}
          subtitle={`${coreCount()} logical processors`}
          history={history}
          series={cpu}
          percentScale
        />
        <Chart
          title="Memory"
          icon="memory"
          tint={color.violetLight}
          metrics={latest() ? percent(memoryPercent(latest()!)) : "—"}
          subtitle={latest() ? `${bytes(latest()!.memoryUsed)} / ${bytes(latest()!.memoryTotal)}` : ""}
          history={history}
          series={memory}
          percentScale
        />
      </View>
      <View style={{ ...row, alignItems: "stretch", gap: 12 }}>
        <Chart title="Disk" icon="disk" tint={color.amberLight} history={history} series={disk} />
        <Chart title="Network" icon="network" tint={color.greenLight} history={history} series={network} />
      </View>
      <View style={{ ...card, padding: 14, gap: 12 }}>
        <View style={{ ...row, justifyContent: "space-between" }}>
          <Text style={{ color: color.text, fontSize: 15, fontWeight: 700 }}>Per-core CPU</Text>
          <Text style={muted}>{coreCount()} logical processors</Text>
        </View>
        <List
          each={cores()}
          viewport="parent"
          numColumns={6}
          estimatedItemSize={61}
          keyExtractor={(index) => String(index)}
          contentStyle={{ rowGap: 7, columnGap: 7 }}
        >
          {(index) => <CoreMeter index={index()} history={history} />}
        </List>
      </View>
    </Scroll>
  );
}

function Chart(props: {
  title: string;
  icon: ChartIcon;
  tint: string;
  history: Accessor<History>;
  series: Series[];
  metrics?: string;
  subtitle?: string;
  percentScale?: boolean;
}) {
  return (
    <View style={{ ...card, flex: 1, minWidth: 0, padding: 14, gap: 10 }}>
      <View style={{ ...row, gap: 9 }}>
        <IconTile name={props.icon} ink={props.series[0].color} background={props.tint} size={29} />
        <Text style={{ color: color.text, fontSize: 14, fontWeight: 700 }}>{props.title}</Text>
        <View style={{ flex: 1 }} />
        <If when={props.metrics}>
          <Text style={{ ...numbers, color: color.text, fontSize: 19, fontWeight: 700 }}>
            {props.metrics}
          </Text>
        </If>
        <If when={props.subtitle}>
          <Text style={muted}>{props.subtitle}</Text>
        </If>
      </View>
      <If when={!props.percentScale}>
        <View style={{ ...row, height: 17, gap: 14 }}>
          {props.series.map((line) => (
            <View style={{ ...row, gap: 5 }}>
              <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: line.color }} />
              <Text style={muted}>{line.label}</Text>
              <Text style={{ ...numbers, color: color.secondary, fontSize: 12, fontWeight: 700 }}>
                {rateFromHistory(props.history(), line)}
              </Text>
            </View>
          ))}
        </View>
      </If>
      <HistoryChart history={props.history} series={props.series} percentScale={props.percentScale ?? false} />
    </View>
  );
}

function rateFromHistory(history: History, line: Series) {
  const latest = history.at(-1);
  return latest ? rate(line.value(latest)) : "—";
}

function HistoryChart(props: { history: Accessor<History>; series: Series[]; percentScale: boolean }) {
  const graph = computed(() => {
    const values = props.series.map((line) => props.history().map(line.value));
    const maximum = props.percentScale ? 100 : Math.max(1024, ...values.flat().map((value) => value ?? 0));
    return { values, maximum };
  });

  return (
    <View style={{ ...row, alignItems: "stretch", gap: 8 }}>
      <Canvas
        style={{ flex: 1, minWidth: 0, height: 91, borderRadius: 6, backgroundColor: color.subtle }}
        draw={(cx, { width, height }) => {
          const { values, maximum } = graph();
          const padding = 5;
          const plotHeight = height - padding * 2;
          const step = (width - padding * 2) / (historyLength - 1);
          cx.lineWidth = 1;
          cx.strokeStyle = color.border;
          cx.beginPath();
          for (let guide = 0; guide <= 4; guide++) {
            const y = padding + plotHeight * guide / 4;
            cx.moveTo(padding, y);
            cx.lineTo(width - padding, y);
          }
          for (let guide = 1; guide < 6; guide++) {
            const x = padding + (width - padding * 2) * guide / 6;
            cx.moveTo(x, padding);
            cx.lineTo(x, height - padding);
          }
          cx.stroke();

          // Recent samples enter at the right. Missing counters leave a gap in the line.
          values.forEach((points, seriesIndex) => {
            const ink = props.series[seriesIndex].color;
            cx.beginPath();
            cx.strokeStyle = ink;
            cx.fillStyle = ink;
            cx.lineWidth = 1.8;
            let previous = false;
            points.forEach((value, index) => {
              if (value == null) {
                previous = false;
                return;
              }
              const x = padding + (historyLength - points.length + index) * step;
              const y = height - padding - Math.min(1, value / maximum) * plotHeight;
              if (previous) cx.lineTo(x, y);
              else cx.moveTo(x, y);
              if (index === points.length - 1) cx.fillRect(x - 1.5, y - 1.5, 3, 3);
              previous = true;
            });
            cx.stroke();
          });
        }}
      />
      <View style={{ width: 70, justifyContent: "space-between", paddingVertical: 2 }}>
        <Text class="truncate" style={{ ...muted, textAlign: "right" }}>{
          props.percentScale ? "100%" : rate(graph().maximum)
        }</Text>
        <Text style={{ ...muted, textAlign: "right" }}>{props.percentScale ? "0%" : "0 B/s"}</Text>
      </View>
    </View>
  );
}

function CoreMeter(props: { index: number; history: Accessor<History> }) {
  const usage = () => props.history().at(-1)?.cores[props.index] ?? 0;
  return (
    <View style={{
      height: 61, paddingHorizontal: 8, justifyContent: "center", gap: 5,
      backgroundColor: color.subtle, borderWidth: 1, borderColor: color.hairline, borderRadius: 6,
    }}>
      <View style={{ ...row, justifyContent: "space-between", gap: 3 }}>
        <Text style={{ color: color.secondary, fontSize: 11 }}>CPU {props.index + 1}</Text>
        <Text style={{ ...numbers, color: color.text, fontSize: 11, fontWeight: 700 }}>{percent(usage())}</Text>
      </View>
      <Canvas
        style={{ height: 22 }}
        draw={(cx, { width, height }) => {
          const samples = props.history();
          const step = (width - 2) / (historyLength - 1);
          cx.fillStyle = color.border;
          cx.fillRect(0, height - 1, width, 1);
          cx.strokeStyle = color.blue;
          cx.lineWidth = 1.4;
          cx.beginPath();
          for (let i = 0; i < samples.length; i++) {
            const value = samples[i].cores[props.index] ?? 0;
            const x = 1 + (historyLength - samples.length + i) * step;
            const y = height - 1 - Math.min(100, value) * (height - 2) / 100;
            if (i === 0) cx.moveTo(x, y);
            else cx.lineTo(x, y);
          }
          cx.stroke();
        }}
      />
    </View>
  );
}
