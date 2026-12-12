import { Canvas, Text, View } from "nsh";
import type { TextStyle, ViewStyle } from "nsh";

export const color = {
  background: "#f3f6fb",
  sidebar: "#eef2f8",
  surface: "#ffffff",
  subtle: "#f7f9fc",
  border: "#dce4ef",
  hairline: "#e8edf4",
  text: "#14233d",
  secondary: "#50627c",
  muted: "#62748d",
  blue: "#255cce",
  blueLight: "#e6efff",
  green: "#137555",
  greenLight: "#e6f5ed",
  violet: "#7650c4",
  violetLight: "#f0eafa",
  amber: "#995c13",
  amberLight: "#fdf0df",
  red: "#a42736",
  redLight: "#fff0f1",
};

export const row: ViewStyle = { flexDirection: "row", alignItems: "center" };
export const card: ViewStyle = {
  backgroundColor: color.surface, borderWidth: 1, borderColor: color.border, borderRadius: 12,
};
export const numbers: TextStyle = { fontVariant: ["tabular-nums"] };
export const muted: TextStyle = { color: color.muted, fontSize: 12 };

type IconName = "pulse" | "processes" | "performance" | "search" | "process" | "memory" | "disk" | "network" | "stop";

// These simple strokes scale with the native views and use the same colors as their labels.
export function Icon(props: { name: IconName; color: string; size?: number }) {
  return (
    <Canvas
      style={{ pointerEvents: "none", width: props.size ?? 18, height: props.size ?? 18, flexShrink: 0 }}
      draw={(cx, { width, height }) => {
        cx.scale(width / 24, height / 24);
        cx.strokeStyle = props.color;
        cx.lineWidth = 1.65;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        cx.beginPath();
        switch (props.name) {
          case "pulse":
            cx.moveTo(2, 12); cx.lineTo(7, 12); cx.lineTo(10, 5);
            cx.lineTo(14, 19); cx.lineTo(17, 12); cx.lineTo(22, 12);
            break;
          case "processes":
            for (const y of [6, 12, 18]) {
              cx.moveTo(4, y); cx.lineTo(5, y);
              cx.moveTo(9, y); cx.lineTo(20, y);
            }
            break;
          case "performance":
            cx.moveTo(4, 5); cx.lineTo(4, 19); cx.lineTo(21, 19);
            cx.moveTo(8, 14); cx.lineTo(12, 10); cx.lineTo(16, 13); cx.lineTo(21, 6);
            break;
          case "search":
            cx.arc(10.5, 10.5, 5.5, 0, 2 * Math.PI);
            cx.moveTo(14.5, 14.5); cx.lineTo(19, 19);
            break;
          case "process":
            cx.roundRect(4, 5, 16, 14, 2);
            cx.moveTo(4, 9); cx.lineTo(20, 9);
            break;
          case "memory":
            cx.roundRect(4, 7, 16, 10, 2);
            for (const x of [8, 12, 16]) {
              cx.moveTo(x, 10); cx.lineTo(x, 14);
            }
            break;
          case "disk":
            cx.roundRect(4, 5, 16, 14, 2);
            cx.moveTo(4, 14); cx.lineTo(20, 14);
            cx.moveTo(16, 16.5); cx.lineTo(17, 16.5);
            break;
          case "network":
            cx.moveTo(8, 19); cx.lineTo(8, 5);
            cx.moveTo(4, 9); cx.lineTo(8, 5); cx.lineTo(12, 9);
            cx.moveTo(16, 5); cx.lineTo(16, 19);
            cx.moveTo(12, 15); cx.lineTo(16, 19); cx.lineTo(20, 15);
            break;
          case "stop":
            cx.roundRect(6, 6, 12, 12, 2);
            break;
        }
        cx.stroke();
      }}
    />
  );
}

export function IconTile(props: { name: IconName; ink: string; background: string; size?: number }) {
  const size = props.size ?? 34;
  return (
    <View style={{
      width: size, height: size, flexShrink: 0, borderRadius: 9,
      alignItems: "center", justifyContent: "center", backgroundColor: props.background,
    }}>
      <Icon name={props.name} color={props.ink} size={Math.round(size * 0.58)} />
    </View>
  );
}

export function StatusBadge(props: { status: string }) {
  const running = () => props.status === "Running" || props.status === "Runnable";
  return (
    <View style={{
      ...row, alignSelf: "flex-start", gap: 5, borderRadius: 5, paddingHorizontal: 7,
      height: 22, backgroundColor: running() ? color.greenLight : color.sidebar,
    }}>
      <Text
        class="truncate"
        style={{ color: running() ? color.green : color.secondary, fontSize: 11, fontWeight: 600 }}
      >{props.status}</Text>
    </View>
  );
}
