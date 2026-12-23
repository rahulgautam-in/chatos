// Home's charts. Recharts is large, so it lives in its own chunk: Home shows its numbers first and the
// charts fill in as soon as this file arrives.
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtNum } from "../lib/format";

export const COLORS = [1, 2, 3, 4, 5, 6].map((n) => `var(--chart-${n})`);
type Point = { day: number; in: number; out: number; automation: number; ai: number };

const dayTick = (v: number) => new Date(v).toLocaleDateString(undefined, { day: "numeric", month: "short" });

export function VolumeChart({ series }: { series: Point[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={series} margin={{ left: 0, right: 12, top: 8 }}>
        <defs>
          {[
            ["gIn", "var(--chart-1)"],
            ["gAuto", "var(--chart-2)"],
            ["gAi", "var(--chart-3)"],
          ].map(([id, c]) => (
            <linearGradient key={id} id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={c} stopOpacity={0.35} />
              <stop offset="100%" stopColor={c} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid stroke="var(--color-line)" vertical={false} />
        <XAxis dataKey="day" tickFormatter={dayTick} tick={{ fill: "var(--color-faint)", fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={24} />
        <YAxis tick={{ fill: "var(--color-faint)", fontSize: 11 }} axisLine={false} tickLine={false} width={36} allowDecimals={false} />
        <Tooltip content={<ChartTip />} />
        <Area type="monotone" dataKey="in" name="Received" stroke="var(--chart-1)" strokeWidth={2} fill="url(#gIn)" />
        <Area type="monotone" dataKey="automation" name="Automation" stroke="var(--chart-2)" strokeWidth={2} fill="url(#gAuto)" />
        <Area type="monotone" dataKey="ai" name="AI" stroke="var(--chart-3)" strokeWidth={2} fill="url(#gAi)" />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function OutVsInChart({ series }: { series: Point[] }) {
  return (
    <ResponsiveContainer>
      <BarChart data={series} margin={{ left: 0, right: 12 }}>
        <CartesianGrid stroke="var(--color-line)" vertical={false} />
        <XAxis dataKey="day" tickFormatter={dayTick} tick={{ fill: "var(--color-faint)", fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={24} />
        <YAxis tick={{ fill: "var(--color-faint)", fontSize: 11 }} axisLine={false} tickLine={false} width={36} allowDecimals={false} />
        <Tooltip content={<ChartTip />} cursor={{ fill: "var(--color-line)" }} />
        <Bar dataKey="in" name="Received" fill="var(--chart-1)" radius={[4, 4, 0, 0]} />
        <Bar dataKey="out" name="Sent" fill="var(--chart-3)" radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function TriggerPie({ data }: { data: { t: string; n: number }[] }) {
  return (
    <ResponsiveContainer>
      <PieChart>
        <Pie data={data} dataKey="n" nameKey="t" innerRadius={44} outerRadius={66} paddingAngle={2} stroke="none">
          {data.map((_, i) => (
            <Cell key={i} fill={COLORS[i % COLORS.length]} />
          ))}
        </Pie>
        <Tooltip content={<ChartTip />} />
      </PieChart>
    </ResponsiveContainer>
  );
}

function ChartTip({ active, payload, label }: { active?: boolean; payload?: { name: string; value: number; color?: string; payload?: { fill?: string } }[]; label?: number }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-line-2 bg-panel-3/95 px-3 py-2 text-[12px] shadow-xl backdrop-blur">
      {label ? <div className="mb-1 text-faint">{new Date(label).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</div> : null}
      {payload.map((p) => (
        <div key={p.name} className="flex items-center gap-2">
          <span className="size-2 rounded-full" style={{ background: p.color ?? p.payload?.fill }} />
          <span className="text-muted">{p.name}</span>
          <span className="ml-auto pl-4 font-medium tabular-nums">{fmtNum(p.value)}</span>
        </div>
      ))}
    </div>
  );
}
