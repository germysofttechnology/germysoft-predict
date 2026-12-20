import { Gauge, Lock, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { PageHeader } from "@/components/common/PageHeader";
import { EmptyState, ErrorState, SetupRequiredState } from "@/components/common/states";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { usePerformance } from "@/hooks/useData";
import { formatDateTime, formatDecimal, formatPercent, formatSigned } from "@/lib/format";
import {
  EVALUATED_MARKETS,
  MIN_PAIRED_FOR_VERDICT,
  SOURCE_LABELS,
  VERDICT_LABELS,
  type Estimate,
  type MetricSummary,
  type Proportion,
  type SourcePerformance,
  type ValuePerformance,
  type Verdict,
} from "@/lib/stats/performance";
import { marketLabel } from "@/lib/stats/settlement";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/AuthProvider";
import { useDataSource } from "@/providers/DataSourceProvider";
import { hasConsensusAccess } from "@/services/data/consensusView";
import { isSetupRequired, type PerformanceView } from "@/services/data/DataSource";

const PERIODS = [
  { id: "30", label: "30 jours", days: 30 },
  { id: "90", label: "90 jours", days: 90 },
  { id: "365", label: "12 mois", days: 365 },
  { id: "all", label: "Tout l'historique", days: null },
] as const;

const d3 = (x: number) => formatDecimal(x, 3);
const est = (e: Estimate | null, f: (x: number) => string = d3) => (e ? `${f(e.mean)}` : "–");
const ci = (e: Estimate | null, f: (x: number) => string = d3) => (e && e.n > 1 ? `IC 95 % : ${f(e.low)} à ${f(e.high)}` : undefined);
const pct = (p: Proportion | null, digits = 1) => (p ? formatPercent(p.value, digits) : "–");
const pctCi = (p: Proportion | null) => (p ? `IC 95 % : ${formatPercent(p.low, 1)} à ${formatPercent(p.high, 1)} · n = ${p.n}` : undefined);
const signedPct = (x: number) => formatSigned(x * 100, 1, " %");

const VERDICT_VARIANT: Record<Verdict, "success" | "danger" | "neutral" | "warning"> = {
  better: "success",
  worse: "danger",
  similar: "neutral",
  insufficient: "warning",
  no_market: "neutral",
};
const VERDICT_SHORT: Record<Verdict, string> = {
  better: "Meilleur",
  worse: "Moins bon",
  similar: "Équivalent",
  insufficient: "Trop peu",
  no_market: "Sans cote",
};

function Kpi({ label, value, hint, className }: { label: string; value: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <div className={cn("bg-panel px-5 py-3", className)}>
      <p className="text-[12px] text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-lg font-semibold tabular">{value}</p>
      {hint && <p className="mt-0.5 text-[12px] tabular text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Summary({ s, market, demo }: { s: MetricSummary; market: string; demo: boolean }) {
  return (
    <Panel>
      <PanelHeader
        title={`Synthèse · ${marketLabel(market)}`}
        description={
          demo
            ? "Démonstration : historique fictif. Les métriques sont réellement calculées, mais sur des rencontres inventées."
            : "Dernière prédiction enregistrée avant le coup d'envoi pour chaque rencontre réglée."
        }
      />
      <div className="border-t px-5 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={VERDICT_VARIANT[s.verdict]}>{VERDICT_SHORT[s.verdict]}</Badge>
          <p className="text-sm font-medium">{VERDICT_LABELS[s.verdict]}</p>
        </div>
        {s.deltaLogLoss && (
          <p className="mt-1.5 text-[13px] text-muted-foreground">
            Écart moyen de log loss avec le marché à la clôture :{" "}
            <span className="tabular text-foreground">{formatSigned(s.deltaLogLoss.mean, 3)}</span>
            {s.deltaLogLoss.n > 1 && (
              <>
                {" "}
                (IC 95 % : {formatSigned(s.deltaLogLoss.low, 3)} à {formatSigned(s.deltaLogLoss.high, 3)})
              </>
            )}{" "}
            sur {s.nPaired} rencontres appariées. Négatif = plus proche des résultats que le marché.
          </p>
        )}
      </div>
      <div className="grid gap-px border-t bg-border sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Prédictions évaluées" value={s.n} hint={`dont ${s.nPaired} avec cote de clôture`} />
        <Kpi label="Log loss" value={est(s.logLoss)} hint={ci(s.logLoss)} />
        <Kpi label="Score de Brier" value={est(s.brier)} hint={ci(s.brier)} />
        <Kpi label="Issue favorite juste" value={pct(s.favoriteHit)} hint={pctCi(s.favoriteHit)} />
        <Kpi label="Marché à la clôture (log loss)" value={s.marketLogLoss != null ? d3(s.marketLogLoss) : "–"} hint={`n = ${s.nPaired}`} />
        <Kpi label="Marché à la clôture (Brier)" value={s.marketBrier != null ? d3(s.marketBrier) : "–"} />
        <Kpi
          label="Référence naïve (log loss)"
          value={s.naive ? d3(s.naive.logLoss) : "–"}
          hint="Fréquences observées sur cet échantillon (référence avantagée)"
        />
        <Kpi label="Référence naïve (Brier)" value={s.naive ? d3(s.naive.brier) : "–"} />
      </div>
    </Panel>
  );
}

function Calibration({ src }: { src: SourcePerformance }) {
  const data = src.calibration.map((c) => ({ ...c, x: c.predicted, y: c.observed }));
  return (
    <Panel>
      <PanelHeader
        title="Calibration"
        description={`Pour chaque tranche de probabilité annoncée, fréquence réellement observée. Écart moyen pondéré : ${src.ece != null ? formatSigned(src.ece * 100, 1, " pts").replace("+", "") : "–"}.`}
      />
      <div className="grid gap-4 border-t px-2 py-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="h-80" role="img" aria-label="Diagramme de calibration : probabilité annoncée contre fréquence observée">
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 8, right: 16, bottom: 18, left: 0 }}>
              <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="2 4" />
              <XAxis
                type="number"
                dataKey="x"
                domain={[0, 1]}
                ticks={[0, 0.2, 0.4, 0.6, 0.8, 1]}
                tickFormatter={(v: number) => formatPercent(v)}
                tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
                label={{ value: "Probabilité annoncée", position: "insideBottom", offset: -10, fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
              />
              <YAxis
                type="number"
                dataKey="y"
                domain={[0, 1]}
                ticks={[0, 0.2, 0.4, 0.6, 0.8, 1]}
                tickFormatter={(v: number) => formatPercent(v)}
                width={44}
                tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
              />
              <ZAxis dataKey="n" range={[40, 260]} />
              <ReferenceLine
                segment={[
                  { x: 0, y: 0 },
                  { x: 1, y: 1 },
                ]}
                stroke="hsl(var(--muted-foreground))"
                strokeDasharray="4 4"
              />
              <Tooltip
                contentStyle={{ background: "hsl(var(--panel-raised))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }}
                formatter={(v, name) =>
                  name === "n" ? [Number(v), "Effectif"] : [formatPercent(Number(v), 1), name === "x" ? "Annoncée" : "Observée"]
                }
              />
              <Scatter data={data} fill="hsl(var(--cyan))" />
            </ScatterChart>
          </ResponsiveContainer>
        </div>
        <div tabIndex={0} className="overflow-x-auto px-3">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th className="py-1.5 text-left font-medium">Tranche</th>
                <th className="py-1.5 text-right font-medium">n</th>
                <th className="py-1.5 text-right font-medium">Annoncée</th>
                <th className="py-1.5 text-right font-medium">Observée</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {src.calibration.map((c) => (
                <tr key={c.bin}>
                  <td className="py-1.5">{c.label}</td>
                  <td className="py-1.5 text-right tabular">{c.n}</td>
                  <td className="py-1.5 text-right tabular">{formatPercent(c.predicted, 1)}</td>
                  <td className="py-1.5 text-right tabular" title={`IC 95 % : ${formatPercent(c.low, 1)} à ${formatPercent(c.high, 1)}`}>
                    {formatPercent(c.observed, 1)}
                    {c.n < 20 && <span className="text-muted-foreground"> *</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[12px] text-muted-foreground">
            Chaque issue de chaque prédiction compte une fois. * Moins de 20 issues : très imprécis.
          </p>
        </div>
      </div>
    </Panel>
  );
}

function Weekly({ src }: { src: SourcePerformance }) {
  if (src.weekly.length < 2) return null;
  const data = src.weekly.map((w) => ({
    ...w,
    label: new Date(`${w.week}T00:00:00Z`).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", timeZone: "UTC" }),
  }));
  return (
    <Panel>
      <PanelHeader title="Évolution hebdomadaire" description="Score de Brier moyen par semaine de coup d'envoi (plus bas = meilleur)." />
      <div className="border-t px-2 pb-3 pt-4">
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={data} margin={{ top: 4, right: 20, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="2 4" vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} />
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
              formatter={(v, name) => [formatDecimal(Number(v), 3), String(name)]}
              labelFormatter={(l, p) => `Semaine du ${l} (${p?.[0]?.payload?.n ?? "?"} rencontres)`}
            />
            <Legend iconType="plainline" wrapperStyle={{ fontSize: 12, paddingTop: 8 }} />
            <Line
              type="monotone"
              name={SOURCE_LABELS[src.source] ?? src.source}
              dataKey="brier"
              stroke="hsl(var(--cyan))"
              strokeWidth={2.2}
              dot={false}
            />
            <Line
              type="monotone"
              name="Marché à la clôture"
              dataKey="brierMarket"
              stroke="hsl(var(--muted-foreground))"
              strokeWidth={1.6}
              strokeDasharray="4 4"
              dot={false}
              connectNulls
            />
          </LineChart>
        </ResponsiveContainer>
        <p className="px-3 text-[12px] text-muted-foreground">
          Échantillons hebdomadaires réduits : les variations d'une semaine à l'autre sont surtout dues au hasard.
        </p>
      </div>
    </Panel>
  );
}

function BreakdownTable({
  title,
  description,
  rows,
  firstLabel,
}: {
  title: string;
  description: string;
  firstLabel: string;
  rows: ({ key: string; label: string } & MetricSummary)[];
}) {
  if (!rows.length) return null;
  return (
    <Panel className="overflow-hidden">
      <PanelHeader title={title} description={description} />
      <div tabIndex={0} className="overflow-x-auto border-t">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th className="px-5 py-2 text-left font-medium">{firstLabel}</th>
              <th className="py-2 pr-3 text-right font-medium">Rencontres</th>
              <th className="py-2 pr-3 text-right font-medium">Log loss</th>
              <th className="py-2 pr-3 text-right font-medium">Brier</th>
              <th className="py-2 pr-3 text-right font-medium">Écart au marché</th>
              <th className="py-2 pr-5 text-right font-medium">Verdict</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="px-5 py-2">{r.label}</td>
                <td className="py-2 pr-3 text-right tabular">{r.n}</td>
                <td className="py-2 pr-3 text-right tabular" title={ci(r.logLoss)}>
                  {est(r.logLoss)}
                </td>
                <td className="py-2 pr-3 text-right tabular" title={ci(r.brier)}>
                  {est(r.brier)}
                </td>
                <td className="py-2 pr-3 text-right tabular" title={r.deltaLogLoss ? ci(r.deltaLogLoss, (x) => formatSigned(x, 3)) : undefined}>
                  {r.deltaLogLoss ? formatSigned(r.deltaLogLoss.mean, 3) : "–"}
                </td>
                <td className="py-2 pr-5 text-right">
                  <Badge variant={VERDICT_VARIANT[r.verdict]}>{VERDICT_SHORT[r.verdict]}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function ValueSection({ v, locked, demo }: { v: ValuePerformance; locked: boolean; demo: boolean }) {
  return (
    <Panel>
      <PanelHeader
        title="Value bets signalés"
        description="Première détection de chaque sélection, réglée sur le résultat. Rendement d'une mise fixe hypothétique d'une unité à la cote de première détection : une mesure, pas une recommandation."
      />
      {locked ? (
        <div className="border-t">
          <EmptyState icon={Lock} title="Mesure des value bets réservée aux offres Premium et Expert">
            <Link to="/abonnements" className="font-medium text-link underline underline-offset-4 hover:no-underline">
              Voir les offres
            </Link>
          </EmptyState>
        </div>
      ) : v.n === 0 ? (
        <p className="border-t px-5 py-6 text-sm text-muted-foreground">
          Aucun value bet réglé sur la période{v.pending ? ` (${v.pending} en attente du résultat)` : ""}.
        </p>
      ) : (
        <>
          <div className="grid gap-px border-y bg-border sm:grid-cols-2 xl:grid-cols-4">
            <Kpi label="Signaux réglés" value={v.n} hint={v.pending ? `${v.pending} en attente du résultat` : undefined} />
            <Kpi label="Sélections gagnantes" value={pct(v.hitRate)} hint={pctCi(v.hitRate)} />
            <Kpi label="Rendement réalisé (mise fixe)" value={v.roi ? signedPct(v.roi.mean) : "–"} hint={ci(v.roi, signedPct)} />
            <Kpi
              label="Espérance annoncée en moyenne"
              value={v.averageExpectedValue != null ? signedPct(v.averageExpectedValue) : "–"}
              hint={v.averageOdds != null ? `Cote moyenne ${formatDecimal(v.averageOdds, 2)}` : undefined}
            />
            <Kpi
              label="Valeur à la clôture (CLV)"
              value={v.clv ? signedPct(v.clv.mean) : "–"}
              hint={ci(v.clv, signedPct) ?? "Sans cote de clôture"}
            />
            <Kpi label="Cote de détection > cote de clôture" value={pct(v.beatClosing)} hint={pctCi(v.beatClosing)} />
            <Kpi
              label="Sans avertissement"
              value={v.clean.roi ? signedPct(v.clean.roi.mean) : "–"}
              hint={`${v.clean.n} signaux · ${pct(v.clean.hitRate)} gagnants`}
            />
            <Kpi
              label="Avec avertissement"
              value={v.flagged.roi ? signedPct(v.flagged.roi.mean) : "–"}
              hint={`${v.flagged.n} signaux · ${pct(v.flagged.hitRate)} gagnants`}
            />
          </div>
          <p className="flex items-start gap-2 px-5 py-3 text-[12px] text-muted-foreground">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
            {v.n < MIN_PAIRED_FOR_VERDICT * 3 ? `Seulement ${v.n} signaux : l'intervalle de confiance du rendement reste très large. ` : ""}
            La valeur à la clôture compare la cote de détection à la probabilité sans marge du marché juste avant le coup d'envoi ; elle mesure la
            qualité de la détection mieux que le rendement, très bruité. {demo ? "Démonstration : cotes 1X2 fictives uniquement." : ""}
          </p>
        </>
      )}
    </Panel>
  );
}

function Backtests({ report }: { report: PerformanceView }) {
  return (
    <Panel className="overflow-hidden">
      <PanelHeader
        title="Backtests du moteur statistique"
        description="Validation chronologique hors échantillon de la dernière exécution par compétition : chaque rencontre passée est prédite sans connaître son résultat. Ce n'est pas un historique de prédictions enregistrées à l'avance."
      />
      {report.backtests.length === 0 ? (
        <p className="border-t px-5 py-6 text-sm text-muted-foreground">Aucune exécution du moteur avec validation pour l'instant.</p>
      ) : (
        <div tabIndex={0} className="overflow-x-auto border-t">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th className="px-5 py-2 text-left font-medium">Compétition</th>
                <th className="py-2 pr-3 text-left font-medium">Période validée</th>
                <th className="py-2 pr-3 text-right font-medium">Rencontres</th>
                <th className="py-2 pr-3 text-right font-medium">Log loss moteur</th>
                <th className="py-2 pr-3 text-right font-medium">Référence</th>
                <th className="py-2 pr-5 text-right font-medium">Publication</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {report.backtests.map((b) => (
                <tr key={b.competitionId}>
                  <td className="px-5 py-2">
                    <p>{b.name}</p>
                    <p className="text-[12px] text-muted-foreground">
                      Exécution du {formatDateTime(b.runAt)} · {b.engineVersion}
                    </p>
                  </td>
                  <td className="py-2 pr-3 text-[13px] text-muted-foreground">
                    {b.from && b.to ? `${new Date(b.from).toLocaleDateString("fr-FR")} → ${new Date(b.to).toLocaleDateString("fr-FR")}` : "–"}
                  </td>
                  <td className="py-2 pr-3 text-right tabular">{b.scoredMatches}</td>
                  <td className="py-2 pr-3 text-right tabular">{b.logLoss != null ? d3(b.logLoss) : "–"}</td>
                  <td className="py-2 pr-3 text-right tabular">{b.baselineLogLoss != null ? d3(b.baselineLogLoss) : "–"}</td>
                  <td className="py-2 pr-5 text-right">
                    <Badge variant={b.passed ? "success" : "warning"}>{b.passed ? "Bat la référence" : "Probabilités non publiées"}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t px-5 py-3 text-[12px] text-muted-foreground">
            Référence : fréquences de base du championnat. Le moteur ne publie de probabilités que pour les compétitions où il bat cette référence.
          </p>
        </div>
      )}
    </Panel>
  );
}

function AiSources({ report }: { report: PerformanceView }) {
  const rows = report.ai.filter((a) => a.n > 0);
  return (
    <Panel className="overflow-hidden">
      <PanelHeader
        title="Sources IA et consensus (1X2)"
        description="Dernière estimation de chaque source avant le coup d'envoi, recalculée chaque nuit. Écart de log loss avec le moteur sur les mêmes rencontres."
      />
      {rows.length === 0 ? (
        <p className="border-t px-5 py-6 text-sm text-muted-foreground">
          {report.demo
            ? "Démonstration : aucune IA n'est appelée, aucune mesure des sources IA."
            : "Aucune rencontre réglée analysée par les IA sur la période de mesure."}
        </p>
      ) : (
        <div tabIndex={0} className="overflow-x-auto border-t">
          <table className="w-full min-w-[600px] text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th className="px-5 py-2 text-left font-medium">Source</th>
                <th className="py-2 pr-3 text-right font-medium">Rencontres</th>
                <th className="py-2 pr-3 text-right font-medium">Log loss</th>
                <th className="py-2 pr-3 text-right font-medium">Brier</th>
                <th className="py-2 pr-5 text-right font-medium">Écart au moteur</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((a) => (
                <tr key={a.source}>
                  <td className="px-5 py-2">{SOURCE_LABELS[a.source] ?? a.source}</td>
                  <td className="py-2 pr-3 text-right tabular">{a.n}</td>
                  <td className="py-2 pr-3 text-right tabular">{a.log_loss != null ? d3(a.log_loss) : "–"}</td>
                  <td className="py-2 pr-3 text-right tabular">{a.brier != null ? d3(a.brier) : "–"}</td>
                  <td className="py-2 pr-5 text-right tabular">
                    {a.source === "germysoft-stats"
                      ? "référence"
                      : a.delta_log_loss != null
                        ? `${formatSigned(a.delta_log_loss, 3)} (n = ${a.n_paired})`
                        : "–"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function Method() {
  return (
    <Panel>
      <PanelHeader title="Comment lire ces mesures" />
      <div className="grid gap-4 border-t px-5 py-4 text-[13px] text-muted-foreground md:grid-cols-3">
        <p>
          <span className="font-medium text-foreground">Log loss et Brier</span> : pénalisent une probabilité éloignée du résultat. Plus bas =
          meilleur. Le Brier « multi-classes » additionne les écarts de chaque issue (de 0 à 2 pour le 1X2).
        </p>
        <p>
          <span className="font-medium text-foreground">Intervalles de confiance à 95 %</span> : la plage où se situe vraisemblablement la vraie
          valeur. Tant qu'elle contient zéro, l'écart avec le marché n'est pas démontré. Il faut au moins {MIN_PAIRED_FOR_VERDICT} rencontres pour
          conclure.
        </p>
        <p>
          <span className="font-medium text-foreground">Calibration</span> : une prédiction à 40 % doit se réaliser environ 4 fois sur 10. Les
          résultats passés ne préjugent pas des résultats futurs ; aucun chiffre n'est une promesse de gain et GermySoft-Predict ne place aucun pari.
        </p>
      </div>
    </Panel>
  );
}

export default function Performance() {
  const source = useDataSource();
  const { session } = useAuth();
  const isDemo = source.kind === "demo";
  const premium = isDemo || (session?.mode === "live" && hasConsensusAccess(session.user.role));
  const [market, setMarket] = useState("FT_1X2");
  const [period, setPeriod] = useState<(typeof PERIODS)[number]["id"]>("90");
  const [competitionId, setCompetitionId] = useState("");
  const [sourceId, setSourceId] = useState("engine");
  const { data, isLoading, isError, error, refetch, isFetching } = usePerformance({
    market,
    days: PERIODS.find((p) => p.id === period)!.days,
    competitionId: competitionId || null,
  });
  const report = data && !isSetupRequired(data) ? data : null;
  const src = report?.sources.find((s) => s.source === sourceId) ?? report?.sources[0] ?? null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Performance Lab"
        demo={isDemo}
        description="Qualité mesurée des probabilités sur les prédictions réglées : log loss, Brier, calibration, comparaison au marché, value bets et backtests du moteur, avec intervalles de confiance."
      />
      <div className="flex flex-wrap items-end gap-3">
        <label className="block">
          <span className="mb-1 block text-[12px] text-muted-foreground">Marché</span>
          <Select value={market} onChange={(e) => setMarket(e.target.value)} aria-label="Marché">
            {EVALUATED_MARKETS.map((m) => (
              <option key={m.code} value={m.code}>
                {m.label}
              </option>
            ))}
          </Select>
        </label>
        <label className="block">
          <span className="mb-1 block text-[12px] text-muted-foreground">Période (coup d'envoi)</span>
          <Select value={period} onChange={(e) => setPeriod(e.target.value as typeof period)} aria-label="Période">
            {PERIODS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </Select>
        </label>
        <label className="block">
          <span className="mb-1 block text-[12px] text-muted-foreground">Compétition</span>
          <Select value={competitionId} onChange={(e) => setCompetitionId(e.target.value)} aria-label="Compétition">
            <option value="">Toutes les compétitions</option>
            {(report?.competitions ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </label>
        {report && report.sources.length > 1 && (
          <div role="group" aria-label="Source évaluée" className="flex h-9 items-center rounded-md border p-0.5">
            {report.sources.map((s) => (
              <button
                key={s.source}
                type="button"
                aria-pressed={src?.source === s.source}
                onClick={() => setSourceId(s.source)}
                className={cn(
                  "h-full rounded px-3 text-[13px]",
                  src?.source === s.source ? "bg-primary/10 font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {SOURCE_LABELS[s.source] ?? s.source}
              </button>
            ))}
          </div>
        )}
        {!premium && (
          <p className="flex h-9 items-center gap-1.5 text-[12px] text-muted-foreground">
            <Lock className="size-3.5" aria-hidden /> Consensus et value bets : offres Premium et Expert
          </p>
        )}
      </div>

      {isLoading && (
        <div className="space-y-2">
          {isDemo && <p className="text-[13px] text-muted-foreground">Le moteur calcule l'historique fictif de démonstration (quelques secondes)…</p>}
          <Skeleton className="h-64" />
        </div>
      )}
      {isError && <ErrorState error={error} onRetry={() => refetch()} />}
      {data && isSetupRequired(data) && <SetupRequiredState setup={data} />}
      {report && (
        <div className={cn("space-y-5", isFetching && "opacity-70 transition-opacity")}>
          {src?.summary ? (
            <>
              <Summary s={src.summary} market={market} demo={report.demo} />
              <Calibration src={src} />
              <Weekly src={src} />
              <BreakdownTable
                title="Par marché"
                description="Chaque marché est évalué séparément (les scores d'un marché à 3 issues et d'un marché à 2 issues ne se comparent pas)."
                firstLabel="Marché"
                rows={src.byMarket.map((m) => ({ ...m, key: m.market, label: marketLabel(m.market) }))}
              />
              <BreakdownTable
                title={`Par compétition · ${marketLabel(market)}`}
                description="Un échantillon réduit par compétition rend les écarts peu concluants."
                firstLabel="Compétition"
                rows={src.byCompetition.map((c) => ({ ...c, key: c.competitionId, label: c.name }))}
              />
            </>
          ) : (
            <Panel>
              <EmptyState icon={Gauge} title="Aucune prédiction réglée pour ces critères">
                La performance se mesure sur les prédictions enregistrées avant le coup d'envoi, dès que le résultat officiel est importé. Élargissez
                la période ou changez de marché.
              </EmptyState>
            </Panel>
          )}
          <ValueSection v={report.value} locked={!premium} demo={report.demo} />
          <Backtests report={report} />
          <AiSources report={report} />
          <Method />
          <p className="text-[12px] text-muted-foreground">Calculé le {formatDateTime(report.generatedAt)}.</p>
        </div>
      )}
    </div>
  );
}
