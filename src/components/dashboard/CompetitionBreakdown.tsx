import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { DashboardData } from "@/types/domain";
import { Panel, PanelHeader } from "@/components/common/Panel";

export function CompetitionBreakdown({ data }: { data: DashboardData["byCompetition"] }) {
  const usePredictions = data.some((d) => d.predictions > 0);
  const unit = usePredictions ? "prédictions" : "matchs";
  const rows = data.map((d) => ({ name: d.competition.name, value: usePredictions ? d.predictions : d.matches }));
  const total = rows.reduce((s, r) => s + r.value, 0);
  return (
    <Panel className="flex flex-col">
      <PanelHeader
        title={usePredictions ? "Prédictions par championnat" : "Matchs par championnat"}
        description={usePredictions ? `${total} prédictions publiées aujourd'hui` : `${total} matchs aujourd'hui, en attente de prédictions`}
      />
      <div className="flex-1 border-t px-2 py-3" style={{ minHeight: rows.length * 38 + 24 }}>
        <ResponsiveContainer width="100%" height={rows.length * 38 + 16}>
          <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 28, bottom: 4, left: 8 }} barCategoryGap={10}>
            <XAxis type="number" hide />
            <YAxis
              type="category"
              dataKey="name"
              width={150}
              tickLine={false}
              axisLine={false}
              tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
            />
            <Tooltip
              cursor={{ fill: "hsl(var(--muted) / 0.6)" }}
              contentStyle={{ background: "hsl(var(--panel-raised))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }}
              labelStyle={{ color: "hsl(var(--foreground))" }}
              itemStyle={{ color: "hsl(var(--foreground))" }}
              formatter={(v) => [`${Number(v)} ${unit}`, ""]}
              separator=""
            />
            <Bar
              dataKey="value"
              fill="hsl(var(--signal))"
              radius={[0, 4, 4, 0]}
              label={{ position: "right", fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Panel>
  );
}
