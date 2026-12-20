import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { formatDecimal, formatOdds, formatPercent, formatSigned } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { EngineAnalysis, MarketProbability, ValueQuote } from "@/types/engine";
import { heat } from "./EngineBits";

const pct = (p: number | null | undefined, d = 1) => (p == null || !Number.isFinite(p) ? "–" : formatPercent(p, d));

// ─── Comparaison des modèles ────────────────────────────────────────

export function ModelComparison({ analysis }: { analysis: EngineAnalysis }) {
  const v = analysis.context?.validation;
  return (
    <Panel>
      <PanelHeader
        title="Comparaison des modèles"
        description="Chaque modèle est entraîné sur l'historique, puis pondéré selon sa justesse hors échantillon."
      />
      <div tabIndex={0} className="overflow-x-auto border-t">
        <table className="w-full min-w-[460px] text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th className="px-5 py-2 text-left font-normal">Modèle</th>
              <th className="py-2 text-right font-normal">Dom.</th>
              <th className="py-2 text-right font-normal">Nul</th>
              <th className="py-2 text-right font-normal">Ext.</th>
              <th className="px-5 py-2 text-right font-normal">Poids</th>
            </tr>
          </thead>
          <tbody>
            {analysis.models.map((m) => (
              <tr key={m.id} className={cn("border-t", m.weight === 0 && "text-muted-foreground")}>
                <td className="px-5 py-2.5">
                  <span className="font-medium">{m.label}</span>
                  {m.note && <span className="block text-xs text-muted-foreground">{m.note}</span>}
                </td>
                {[0, 1, 2].map((k) => (
                  <td key={k} className="whitespace-nowrap py-2.5 pl-3 text-right tabular">
                    {m.probabilities ? pct(m.probabilities[k]) : "–"}
                  </td>
                ))}
                <td className="whitespace-nowrap px-5 py-2.5 text-right tabular">{m.weight > 0 ? pct(m.weight, 0) : "–"}</td>
              </tr>
            ))}
            {analysis.probabilities && (
              <tr className="border-t bg-panel-raised font-semibold">
                <td className="px-5 py-2.5">
                  Ensemble calibré
                  {v && <span className="block text-xs font-normal text-muted-foreground">Température {formatDecimal(v.temperature, 2)}</span>}
                </td>
                <td className="whitespace-nowrap py-2.5 pl-3 text-right tabular">{pct(analysis.probabilities.home)}</td>
                <td className="whitespace-nowrap py-2.5 pl-3 text-right tabular">{pct(analysis.probabilities.draw)}</td>
                <td className="whitespace-nowrap py-2.5 pl-3 text-right tabular">{pct(analysis.probabilities.away)}</td>
                <td className="whitespace-nowrap px-5 py-2.5 text-right tabular">100 %</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

// ─── Matrice des scores ─────────────────────────────────────────────

export function ScoreMatrix({ analysis, homeName, awayName }: { analysis: EngineAnalysis; homeName: string; awayName: string }) {
  const m = analysis.scoreMatrix;
  if (!m) return null;
  const max = Math.max(...m.cells.flat());
  const goals = Array.from({ length: m.goals + 1 }, (_, i) => i);
  return (
    <Panel>
      <PanelHeader
        title="Matrice des scores"
        description={`Probabilité de chaque score, buts de ${homeName} en ligne et de ${awayName} en colonne.`}
      />
      <div tabIndex={0} className="overflow-x-auto border-t px-5 py-4">
        <table className="mx-auto border-separate border-spacing-[3px] text-[11px] tabular">
          <thead>
            <tr>
              <th className="px-1 text-left font-normal text-muted-foreground" scope="col">
                <span className="sr-only">Buts domicile / extérieur</span>
              </th>
              {goals.map((j) => (
                <th key={j} scope="col" className="w-11 pb-1 text-center font-normal text-muted-foreground">
                  {j}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {goals.map((i) => (
              <tr key={i}>
                <th scope="row" className="pr-2 text-right font-normal text-muted-foreground">
                  {i}
                </th>
                {goals.map((j) => {
                  const p = m.cells[i][j];
                  return (
                    <td
                      key={j}
                      className={cn("h-9 w-11 rounded text-center", p / max > 0.55 ? "text-white" : "text-foreground")}
                      style={{ background: heat(p, max) }}
                      title={`${homeName} ${i} – ${j} ${awayName} : ${formatPercent(p, 2)}`}
                    >
                      {p >= 0.005 ? formatDecimal(p * 100, 1) : ""}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-center text-xs text-muted-foreground">
          Valeurs en %. Scores au-delà de {m.goals} buts : {formatPercent(m.other, 1)} au total.
        </p>
      </div>
    </Panel>
  );
}

// ─── Marchés ────────────────────────────────────────────────────────

const MARKET_GROUPS: { title: string; match: (m: MarketProbability) => boolean }[] = [
  { title: "Résultat", match: (m) => ["FT_1X2", "DC", "DNB"].includes(m.market) },
  { title: "Total de buts", match: (m) => m.market.startsWith("OU_") },
  { title: "Les deux équipes marquent", match: (m) => m.market === "BTTS" },
  { title: "Buts par équipe", match: (m) => m.market.startsWith("TEAM_GOALS") },
  { title: "Score exact (10 plus probables)", match: (m) => m.market === "CS" },
];

function MarketGroupTable({ groups, analysis, quotes }: { groups: typeof MARKET_GROUPS; analysis: EngineAnalysis; quotes: Map<string, ValueQuote> }) {
  return (
    <table className="w-full min-w-[480px] text-sm">
      <thead>
        <tr className="text-xs text-muted-foreground">
          <th className="px-5 py-2 text-left font-normal">Sélection</th>
          <th className="py-2 pl-3 text-right font-normal">Probabilité</th>
          <th className="py-2 pl-3 text-right font-normal">Cote juste</th>
          <th className="py-2 pl-3 text-right font-normal">Meilleure cote</th>
          <th className="px-5 py-2 text-right font-normal">Espérance</th>
        </tr>
      </thead>
      {groups.map((g) => {
        const rows = analysis.markets.filter(g.match);
        if (!rows.length) return null;
        return (
          <tbody key={g.title}>
            <tr className="border-t bg-muted/40">
              <th colSpan={5} scope="colgroup" className="px-5 py-1.5 text-left text-xs font-medium text-muted-foreground">
                {g.title}
              </th>
            </tr>
            {rows.map((m) => {
              const q = quotes.get(`${m.market}|${m.selection}`);
              return (
                <tr key={`${m.market}-${m.selection}`} className="border-t">
                  <td className="px-5 py-2">{m.label}</td>
                  <td className="whitespace-nowrap py-2 pl-3 text-right font-medium tabular">{pct(m.probability)}</td>
                  <td className="whitespace-nowrap py-2 pl-3 text-right tabular text-muted-foreground">
                    {m.fairOdds ? formatOdds(m.fairOdds) : "–"}
                  </td>
                  <td className="whitespace-nowrap py-2 pl-3 text-right tabular">
                    {q ? <span title={q.bookmaker}>{formatOdds(q.odds)}</span> : <span className="text-muted-foreground">–</span>}
                  </td>
                  <td
                    className={cn(
                      "whitespace-nowrap px-5 py-2 text-right tabular",
                      q && q.expectedValue > 0 ? "text-success" : "text-muted-foreground",
                    )}
                  >
                    {q ? formatSigned(q.expectedValue * 100, 1, " %") : "–"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        );
      })}
    </table>
  );
}

export function MarketsTable({ analysis }: { analysis: EngineAnalysis }) {
  const quotes = new Map<string, ValueQuote>(analysis.value.map((v) => [`${v.market}|${v.selection}`, v]));
  return (
    <Panel>
      <PanelHeader
        title="Marchés"
        description="Probabilités dérivées de la matrice des scores. La cote juste est 1 / probabilité, sans marge. Corners, cartons et mi-temps ne sont pas estimés : le modèle n'utilise pas ces données."
      />
      <div className="grid border-t 2xl:grid-cols-2 2xl:divide-x [&>*]:min-w-0">
        <div tabIndex={0} className="overflow-x-auto">
          <MarketGroupTable groups={MARKET_GROUPS.slice(0, 3)} analysis={analysis} quotes={quotes} />
        </div>
        <div tabIndex={0} className="overflow-x-auto border-t 2xl:border-t-0">
          <MarketGroupTable groups={MARKET_GROUPS.slice(3)} analysis={analysis} quotes={quotes} />
        </div>
      </div>
      <p className="border-t px-5 py-3 text-xs text-muted-foreground">
        Espérance = probabilité × cote − 1. Une espérance positive reste une estimation : elle dépend de la justesse du modèle et le pari peut perdre.
      </p>
    </Panel>
  );
}

// ─── Simulation Monte-Carlo ─────────────────────────────────────────

function IntervalRow({ label, point, range }: { label: string; point: number | null; range: [number, number] }) {
  return (
    <div className="grid grid-cols-[120px_1fr_96px] items-center gap-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <div className="relative h-2 rounded-full bg-muted" aria-hidden>
        <div
          className="absolute inset-y-0 rounded-full bg-primary/35"
          style={{ left: `${range[0] * 100}%`, width: `${Math.max(0.6, (range[1] - range[0]) * 100)}%` }}
        />
        {point != null && <div className="absolute -top-1 h-4 w-0.5 rounded bg-foreground" style={{ left: `${point * 100}%` }} />}
      </div>
      <span className="text-right text-xs tabular text-muted-foreground">
        {formatPercent(range[0], 0)} – {formatPercent(range[1], 0)}
      </span>
    </div>
  );
}

export function SimulationPanel({ analysis }: { analysis: EngineAnalysis }) {
  const s = analysis.simulation;
  if (!s) return null;
  const market = (mk: string, sel: string) => analysis.markets.find((m) => m.market === mk && m.selection === sel)?.probability ?? null;
  const rows = [
    { label: "Victoire domicile", p: analysis.probabilities?.home ?? null, f: s.outcomes.home, se: s.standardError.home },
    { label: "Match nul", p: analysis.probabilities?.draw ?? null, f: s.outcomes.draw, se: s.standardError.draw },
    { label: "Victoire extérieur", p: analysis.probabilities?.away ?? null, f: s.outcomes.away, se: s.standardError.away },
    { label: "Plus de 2,5 buts", p: market("OU_2.5", "over"), f: s.over["2.5"], se: Math.sqrt((s.over["2.5"] * (1 - s.over["2.5"])) / s.iterations) },
    { label: "Les deux marquent", p: market("BTTS", "yes"), f: s.btts, se: Math.sqrt((s.btts * (1 - s.btts)) / s.iterations) },
  ];
  const goals = s.totalGoals.map((v, i) => ({ total: i === s.totalGoals.length - 1 ? `${i}+` : String(i), v }));
  return (
    <Panel>
      <PanelHeader
        title="Simulation Monte-Carlo"
        description={`${s.iterations.toLocaleString("fr-FR")} tirages du modèle Dixon-Coles, forces des équipes tirées dans leur loi a posteriori à chaque tirage.`}
      />
      <div className="grid gap-6 border-t px-5 py-4 lg:grid-cols-2">
        <div>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th className="pb-2 text-left font-normal">Événement</th>
                <th className="pb-2 text-right font-normal">Probabilité publiée</th>
                <th className="pb-2 text-right font-normal">Fréquence simulée</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label} className="border-t">
                  <td className="py-2">{r.label}</td>
                  <td className="py-2 text-right tabular font-medium">{pct(r.p)}</td>
                  <td className="py-2 text-right tabular">
                    {pct(r.f)} <span className="text-xs text-muted-foreground">± {formatDecimal(1.96 * r.se * 100, 1)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-muted-foreground">
            Une fréquence simulée décrit ce que le modèle juge plausible ; ce n'est ni une certitude ni une probabilité garantie. L'écart avec la
            probabilité publiée vient de la calibration de l'ensemble et de l'incertitude sur les forces.
          </p>
        </div>
        <div>
          <h3 className="text-sm font-medium">Intervalles à 90 % (incertitude sur les forces)</h3>
          <div className="mt-3 space-y-3">
            <IntervalRow label="Domicile" point={analysis.probabilities?.home ?? null} range={s.credible.home} />
            <IntervalRow label="Nul" point={analysis.probabilities?.draw ?? null} range={s.credible.draw} />
            <IntervalRow label="Extérieur" point={analysis.probabilities?.away ?? null} range={s.credible.away} />
            <IntervalRow label="Plus de 2,5" point={market("OU_2.5", "over")} range={s.credible.over25} />
            <IntervalRow label="Les deux marquent" point={market("BTTS", "yes")} range={s.credible.btts} />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Bande : 90 % des {s.parameterDraws} jeux de paramètres plausibles. Trait : probabilité publiée. Buts attendus entre{" "}
            {formatDecimal(s.expectedGoals.home[0], 2)} et {formatDecimal(s.expectedGoals.home[1], 2)} (domicile),{" "}
            {formatDecimal(s.expectedGoals.away[0], 2)} et {formatDecimal(s.expectedGoals.away[1], 2)} (extérieur).
          </p>
        </div>
      </div>
      <div className="border-t px-2 pb-3 pt-4">
        <p className="px-3 pb-2 text-sm font-medium">Total de buts simulé</p>
        <ResponsiveContainer width="100%" height={180}>
          <BarChart data={goals} margin={{ top: 4, right: 16, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="2 4" vertical={false} />
            <XAxis dataKey="total" tickLine={false} axisLine={false} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} />
            <YAxis
              tickLine={false}
              axisLine={false}
              width={44}
              tickFormatter={(v: number) => formatPercent(v, 0)}
              tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
            />
            <Tooltip
              cursor={{ fill: "hsl(var(--muted))" }}
              contentStyle={{ background: "hsl(var(--panel-raised))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }}
              formatter={(v: number) => [formatPercent(v, 1), "Fréquence"]}
              labelFormatter={(l) => `${l} but${l === "0" || l === "1" ? "" : "s"}`}
            />
            <Bar dataKey="v" fill="hsl(var(--primary))" radius={[3, 3, 0, 0]} maxBarSize={44} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Panel>
  );
}

// ─── Validation et paramètres ───────────────────────────────────────

export function EngineContextPanel({ analysis }: { analysis: EngineAnalysis }) {
  const c = analysis.context;
  if (!c) return null;
  const v = c.validation;
  const gain = v.logLoss != null && v.baselineLogLoss != null ? (1 - v.logLoss / v.baselineLogLoss) * 100 : null;
  const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" }) : "–");
  const items: [string, string][] = [
    ["Historique utilisé", `${c.historyMatches} matchs, du ${date(c.historyFrom)} au ${date(c.historyTo)}`],
    ["Validation", `${v.scoredMatches} matchs évalués, du ${date(v.from)} au ${date(v.to)}`],
    [
      "Log loss : ensemble / référence",
      `${v.logLoss != null ? formatDecimal(v.logLoss, 3) : "–"} / ${v.baselineLogLoss != null ? formatDecimal(v.baselineLogLoss, 3) : "–"}`,
    ],
    [
      "Score de Brier : ensemble / référence",
      `${v.brier != null ? formatDecimal(v.brier, 3) : "–"} / ${v.baselineBrier != null ? formatDecimal(v.baselineBrier, 3) : "–"}`,
    ],
    ["Amélioration sur la référence", gain != null ? `${formatSigned(gain, 1, " %")} de log loss` : "–"],
  ];
  if (c.parameters) {
    items.push(
      ["Avantage du terrain", `× ${formatDecimal(c.parameters.homeAdvantage, 2)} sur les buts attendus`],
      [
        "Buts moyens par équipe",
        `${formatDecimal(c.parameters.baseGoals.home, 2)} à domicile, ${formatDecimal(c.parameters.baseGoals.away, 2)} à l'extérieur`,
      ],
      ["Correction Dixon-Coles (ρ)", formatDecimal(c.parameters.rho, 3)],
    );
  }
  items.push(["Pondération temporelle", `demi-vie de ${c.settings.halfLifeDays} jours`]);
  return (
    <Panel>
      <PanelHeader
        title="Validation et paramètres"
        description={`${v.method}. La référence est la répartition historique des résultats : un modèle qui ne fait pas mieux n'est pas publié.`}
      />
      <dl className="grid gap-x-6 border-t px-5 py-4 text-sm sm:grid-cols-2">
        {items.map(([k, val]) => (
          <div key={k} className="flex justify-between gap-4 border-b border-dashed py-2 last:border-0 sm:[&:nth-last-child(2)]:border-0">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="text-right tabular">{val}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}
