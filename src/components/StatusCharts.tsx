"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export interface GapSlice {
  name: string;
  value: number;
  color: string;
}

export interface CourseBar {
  name: string;
  mastery: number;
  attainment: number;
}

export interface TrendDatum {
  label: string;
  value: number;
}

interface StatusChartsProps {
  gaps: GapSlice[];
  courses: CourseBar[];
  trend: TrendDatum[];
}

const AXIS_STYLE = { fontSize: 12, fill: "#64748b" } as const;
const TOOLTIP_STYLE = {
  borderRadius: 12,
  border: "1px solid #e2e8f0",
  fontFamily: "inherit",
  direction: "rtl",
} as const;

function ChartFrame({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section className="card p-5">
      <h3 className="text-base font-bold text-ink-900">{title}</h3>
      <p className="mb-3 text-xs text-ink-500">{hint}</p>
      <div className="h-64 w-full ltr">{children}</div>
    </section>
  );
}

export default function StatusCharts({ gaps, courses, trend }: StatusChartsProps) {
  const totalGaps = gaps.reduce((sum, slice) => sum + slice.value, 0);

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <ChartFrame title="توزيع الفجوات الأربع" hint={`فجوات مفتوحة (غير محلولة): ${totalGaps}`}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={gaps} dataKey="value" nameKey="name" innerRadius={48} outerRadius={84} paddingAngle={2}>
              {gaps.map((slice) => (
                <Cell key={slice.name} fill={slice.color} />
              ))}
            </Pie>
            <Tooltip contentStyle={TOOLTIP_STYLE} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
          </PieChart>
        </ResponsiveContainer>
      </ChartFrame>

      <ChartFrame title="الإتقان وتحقق المخرجات لكل مساق" hint="متوسط الإتقان مقابل نسبة المخرجات المحققة (٪)">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={courses} margin={{ top: 8, right: 8, bottom: 8, left: -16 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="name" tick={AXIS_STYLE} interval={0} />
            <YAxis domain={[0, 100]} tick={AXIS_STYLE} />
            <Tooltip contentStyle={TOOLTIP_STYLE} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar dataKey="mastery" name="متوسط الإتقان" fill="#2563eb" radius={[6, 6, 0, 0]} />
            <Bar dataKey="attainment" name="المخرجات المحققة" fill="#10b981" radius={[6, 6, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </ChartFrame>

      <ChartFrame title="اتجاه الإتقان الأسبوعي" hint="متوسط درجات المحاولات حسب الأسبوع">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={trend} margin={{ top: 8, right: 8, bottom: 8, left: -16 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="label" tick={AXIS_STYLE} />
            <YAxis domain={[0, 100]} tick={AXIS_STYLE} />
            <Tooltip contentStyle={TOOLTIP_STYLE} />
            <Line type="monotone" dataKey="value" name="المتوسط" stroke="#2563eb" strokeWidth={2.5} dot={{ r: 3 }} />
          </LineChart>
        </ResponsiveContainer>
      </ChartFrame>
    </div>
  );
}
