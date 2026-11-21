import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { PerformancePoint } from "@/types/domain";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { formatDecimal, formatPercent } from "@/lib/format";

export function PerformanceChart({ data, isDemo }: { data: PerformancePoint[]; isDemo: boolean }) {
  if (!data.length) {
    return (
      <Panel>
        <PanelHeader title="Performance historique" description="Score de Brier hebdomadaire sur les prédictions vérifiées." />
        <p className="border-t px-5 py-10 text-sm text-muted-foreground">
          Aucune prédiction vérifiée pour l'instant. La performance sera mesurée sur les prédictions du moteur enregistrées avant chaque match, une
          fois leurs résultats réglés (phase 9). Les scores de validation du moteur figurent déjà dans l'analyse approfondie.
        </p>
      </Panel>
    );
  }
  const n = data.reduce((s, d) => s + d.sampleSize, 0);
  const avg = (k: keyof PerformancePoint) => data.reduce((s, d) => s + (d[k] as number) * d.sampleSize, 0) / Math.max(1, n);
  const brierModel = avg("brierModel");
  const brierMarket = avg("brierMarket");
  const accuracy = avg("accuracy");

  return (
    <Panel>
      <PanelHeader
        title="Performance historique"
        description={
          isDemo
            ? "Backtest sur 12 semaines de matchs fictifs simulés : les scores sont réellement calculés, mais pas sur des matchs réels."
            : "Score de Brier hebdomadaire sur les prédictions vérifiées."
        }
      />
      <div className="grid gap-px border-y bg-border sm:grid-cols-3">
        <div className="bg-panel px-5 py-3">
          <p className="text-[12px] text-muted-foreground">Brier modèle</p>
          <p className="text-lg font-semibold tabular">{formatDecimal(brierModel, 3)}</p>
        </div>
        <div className="bg-panel px-5 py-3">
          <p className="text-[12px] text-muted-foreground">Brier marché (référence)</p>
          <p className="text-lg font-semibold tabular">{formatDecimal(brierMarket, 3)}</p>
        </div>
        <div className="bg-panel px-5 py-3">
          <p className="text-[12px] text-muted-foreground">Bon favori désigné</p>
          <p className="text-lg font-semibold tabular">
            {formatPercent(accuracy, 1)} <span className="text-[12px] font-normal text-muted-foreground">sur {n} matchs</span>
          </p>
        </div>
      </div>
      <div className="px-2 pb-3 pt-4">
        <ResponsiveContainer width="100%" height={240}>
          <LineChart data={data} margin={{ top: 4, right: 20, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="2 4" vertical={false} />
            <XAxis dataKey="period" tickLine={false} axisLine={false} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} />
            <YAxis
              domain={["auto", "auto"]}
              tickLine={false}
              axisLine={false}
              width={44}
              tickFormatter={(v: number) => formatDecimal(v, 2)}
              tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
            />
            <Tooltip
              contentStyle={{ background: "hsl(var(--panel-raised))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }}
              labelStyle={{ color: "hsl(var(--foreground))", marginBottom: 4 }}
              formatter={(v: number, name: string) => [formatDecimal(v, 3), name]}
              labelFormatter={(l, p) => `Semaine du ${l} (${p?.[0]?.payload?.sampleSize ?? "?"} matchs)`}
            />
            <Legend iconType="plainline" wrapperStyle={{ fontSize: 12, paddingTop: 8 }} />
            <Line
              type="monotone"
              name="Modèle statistique"
              dataKey="brierModel"
              stroke="hsl(var(--cyan))"
              strokeWidth={2.2}
              dot={false}
              activeDot={{ r: 4 }}
            />
            <Line
              type="monotone"
              name="Marché sans marge"
              dataKey="brierMarket"
              stroke="hsl(var(--muted-foreground))"
              strokeWidth={1.6}
              strokeDasharray="4 4"
              dot={false}
            />
          </LineChart>
        </ResponsiveContainer>
        <p className="px-3 text-[12px] text-muted-foreground">
          Score de Brier : plus il est bas, meilleures sont les probabilités. Échantillons hebdomadaires de{" "}
          {Math.min(...data.map((d) => d.sampleSize))} à {Math.max(...data.map((d) => d.sampleSize))} matchs : les variations d'une semaine à l'autre
          restent largement dues au hasard.
        </p>
      </div>
    </Panel>
  );
}
