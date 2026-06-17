"use client";
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

interface Props {
  data: { t: number; prob: number }[];
  height?: number;
}

export default function ProbabilityChart({ data, height = 220 }: Props) {
  const series = data.map((d) => ({
    time: new Date(d.t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit" }),
    prob: Math.round(d.prob * 100),
  }));

  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={series} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
        <defs>
          <linearGradient id="probFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10b981" stopOpacity={0.4} />
            <stop offset="100%" stopColor="#10b981" stopOpacity={0} />
          </linearGradient>
        </defs>
        <XAxis dataKey="time" tick={{ fill: "#8a93a6", fontSize: 11 }} minTickGap={30} />
        <YAxis domain={[0, 100]} tick={{ fill: "#8a93a6", fontSize: 11 }} unit="%" />
        <Tooltip
          contentStyle={{ background: "#121722", border: "1px solid #232b3b", borderRadius: 12 }}
          labelStyle={{ color: "#8a93a6" }}
          formatter={(v: number) => [`${v}%`, "YES probability"]}
        />
        <Area
          type="monotone"
          dataKey="prob"
          stroke="#10b981"
          strokeWidth={2}
          fill="url(#probFill)"
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
