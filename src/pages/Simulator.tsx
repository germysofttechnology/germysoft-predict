import { Dices, FlaskConical, LoaderCircle, Plus, RotateCcw, TriangleAlert, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import {
  CombinationMetrics,
  ComboDisclaimer,
  ComboWarnings,
  CorrelationBadges,
  DayNav,
  fromDayValue,
  LegRows,
  pctSmart,
  SaveCombinationDialog,
  toDayValue,
} from "@/components/combos/ComboPanels";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { PageHeader } from "@/components/common/PageHeader";
import { EmptyState, ErrorState, SetupRequiredState } from "@/components/common/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useComboModels, useMatchesOfDay, useSavedCombinations } from "@/hooks/useData";
import { formatDecimal, formatPercent, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/AuthProvider";
import { useDataSource } from "@/providers/DataSourceProvider";
import { isSelfExcluded } from "@/services/account";
import { legsFromParam, maxIterations, quotaSentence, quotaView, type SimulateResponse } from "@/services/data/combosView";
import { isSetupRequired } from "@/services/data/DataSource";
import {
  encodeLegs,
  evaluate,
  FAMILY_LABELS,
  jointProbability,
  legKey,
  legLabel,
  type LegSpec,
  type MarketFamily,
  type MatchModel,
  predicateFor,
  type ScenarioAdjustment,
  selectionsOf,
  SIMULATION_ITERATIONS,
} from "@combos/index.ts";

const FAMILIES = Object.keys(FAMILY_LABELS) as MarketFamily[];
const SCENARIO_MIN = 0.7;
const SCENARIO_MAX = 1.3;

function Composer({ models, legs, onAdd }: { models: Map<string, MatchModel>; legs: LegSpec[]; onAdd: (l: LegSpec) => void }) {
  const list = [...models.values()];
  const [matchId, setMatchId] = useState(list[0]?.matchId ?? "");
  const [family, setFamily] = useState<MarketFamily>("1X2");
  const model = models.get(matchId) ?? list[0];
  const options = useMemo(
    () =>
      model
        ? selectionsOf(family).map((s) => ({
            ...s,
            p: jointProbability(model.cells, [predicateFor(s.market, s.selection)!]),
            quote: model.quotes[`${s.market}|${s.selection}`],
          }))
        : [],
    [model, family],
  );
  const taken = new Set(legs.map(legKey));
  const [choice, setChoice] = useState("");
  const current =
    options.find((o) => `${o.market}|${o.selection}` === choice) ?? options.find((o) => !taken.has(legKey({ matchId: model?.matchId ?? "", ...o })));

  useEffect(() => {
    if (!models.has(matchId) && list[0]) setMatchId(list[0].matchId);
  }, [models]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!model) return null;
  const leg = current ? { matchId: model.matchId, market: current.market, selection: current.selection } : null;
  const duplicate = leg ? taken.has(legKey(leg)) : true;

  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.3fr)_auto] xl:items-end">
      <label className="block min-w-0">
        <span className="mb-1.5 block text-[13px] font-medium">Rencontre</span>
        <Select className="w-full" value={model.matchId} onChange={(e) => (setMatchId(e.target.value), setChoice(""))}>
          {list.map((m) => (
            <option key={m.matchId} value={m.matchId}>
              {formatTime(m.kickoff)} {m.home} – {m.away}
            </option>
          ))}
        </Select>
      </label>
      <label className="block min-w-0">
        <span className="mb-1.5 block text-[13px] font-medium">Marché</span>
        <Select className="w-full" value={family} onChange={(e) => (setFamily(e.target.value as MarketFamily), setChoice(""))}>
          {FAMILIES.map((f) => (
            <option key={f} value={f}>
              {FAMILY_LABELS[f]}
            </option>
          ))}
        </Select>
      </label>
      <label className="block min-w-0">
        <span className="mb-1.5 block text-[13px] font-medium">Sélection</span>
        <Select className="w-full" value={current ? `${current.market}|${current.selection}` : ""} onChange={(e) => setChoice(e.target.value)}>
          {options.map((o) => (
            <option key={`${o.market}|${o.selection}`} value={`${o.market}|${o.selection}`}>
              {legLabel(o.market, o.selection)} ({pctSmart(o.p)})
            </option>
          ))}
        </Select>
      </label>
      <Button
        type="button"
        variant="secondary"
        disabled={!leg || duplicate || legs.length >= 12}
        onClick={() => {
          if (!leg) return;
          onAdd(leg);
          setChoice("");
        }}
      >
        <Plus /> Ajouter
      </Button>
    </div>
  );
}

function ScenarioSliders({
  models,
  matchIds,
  scenario,
  onChange,
}: {
  models: Map<string, MatchModel>;
  matchIds: string[];
  scenario: Record<string, { home: number; away: number }>;
  onChange: (id: string, side: "home" | "away", v: number) => void;
}) {
  return (
    <div className="space-y-4">
      {matchIds.map((id) => {
        const m = models.get(id);
        if (!m) return null;
        const s = scenario[id] ?? { home: 1, away: 1 };
        return (
          <div key={id}>
            <p className="truncate text-sm font-medium">
              {m.home} – {m.away}
            </p>
            <div className="mt-1.5 grid gap-x-5 gap-y-2 sm:grid-cols-2">
              {(["home", "away"] as const).map((side) => {
                const inputId = `sc-${id}-${side}`;
                return (
                  <div key={side}>
                    <label htmlFor={inputId} className="flex justify-between text-[12px] text-muted-foreground">
                      <span>Intensité offensive {side === "home" ? m.home : m.away}</span>
                      <span className={cn("tabular", s[side] !== 1 && "font-medium text-foreground")}>×{formatDecimal(s[side], 2)}</span>
                    </label>
                    <input
                      id={inputId}
                      type="range"
                      min={SCENARIO_MIN}
                      max={SCENARIO_MAX}
                      step={0.05}
                      value={s[side]}
                      onChange={(e) => onChange(id, side, Number(e.target.value))}
                      className="mt-1 w-full accent-[hsl(var(--primary))]"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Results({ r, stale }: { r: SimulateResponse; stale: boolean }) {
  const s = r.result;
  const dist = s.winningLegs.map((n, k) => ({ k: String(k), v: n / s.iterations }));
  return (
    <Panel className={cn(stale && "opacity-60")}>
      <PanelHeader
        title="Résultat de la simulation"
        description={`${s.iterations.toLocaleString("fr-FR")} tirages, graine ${s.seed}${r.local ? ", calcul local" : ""}. Relancer avec les mêmes sélections et la même graine reproduit le tirage.`}
        action={s.isScenario ? <Badge variant="warning">Scénario hypothétique</Badge> : undefined}
      />
      {stale && (
        <p className="mx-5 mb-3 flex gap-2 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-[13px]">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" />
          Les sélections ou le scénario ont changé depuis cette simulation.
        </p>
      )}
      <div className="grid gap-px border-y bg-border sm:grid-cols-3">
        <div className="bg-panel px-5 py-4">
          <p className="text-[12px] text-muted-foreground">Fréquence simulée</p>
          <p className="mt-1 text-2xl font-semibold tabular">{pctSmart(s.frequency)}</p>
          <p className="mt-0.5 text-[12px] text-muted-foreground tabular">
            {s.hits.toLocaleString("fr-FR")} tirages gagnants sur {s.iterations.toLocaleString("fr-FR")}
          </p>
        </div>
        <div className="bg-panel px-5 py-4">
          <p className="text-[12px] text-muted-foreground">Intervalle de confiance à 95 %</p>
          <p className="mt-1 text-2xl font-semibold tabular">
            {pctSmart(s.ci95[0])} – {pctSmart(s.ci95[1])}
          </p>
          <p className="mt-0.5 text-[12px] text-muted-foreground">Erreur due au nombre de tirages (Wilson)</p>
        </div>
        <div className="bg-panel px-5 py-4">
          <p className="text-[12px] text-muted-foreground">{s.isScenario ? "Probabilité du scénario" : "Probabilité du modèle"}</p>
          <p className="mt-1 text-2xl font-semibold tabular">{pctSmart(s.exactProbability)}</p>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            {s.isScenario ? `Modèle publié : ${pctSmart(s.baselineProbability)}. ` : ""}
            {s.withinCi ? "Comprise dans l'intervalle." : "Hors de l'intervalle : écart aléatoire possible (1 fois sur 20)."}
          </p>
        </div>
      </div>

      {s.scenario.length > 0 && (
        <div tabIndex={0} className="overflow-x-auto border-b">
          <table className="w-full min-w-[460px] text-sm">
            <caption className="px-5 pt-3 text-left text-[12px] text-muted-foreground">
              Buts attendus : modèle publié puis scénario hypothétique (jamais enregistré)
            </caption>
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th className="px-5 py-2 text-left font-normal">Rencontre</th>
                <th className="py-2 text-right font-normal">Domicile</th>
                <th className="px-5 py-2 text-right font-normal">Extérieur</th>
              </tr>
            </thead>
            <tbody>
              {s.scenario.map((x) => (
                <tr key={x.matchId} className="border-t">
                  <td className="max-w-[16rem] truncate px-5 py-2">{x.matchLabel}</td>
                  <td className="whitespace-nowrap py-2 text-right tabular">
                    {formatDecimal(x.baseline.home, 2)} → <span className="font-medium">{formatDecimal(x.expectedGoals.home, 2)}</span>
                  </td>
                  <td className="whitespace-nowrap px-5 py-2 text-right tabular">
                    {formatDecimal(x.baseline.away, 2)} → <span className="font-medium">{formatDecimal(x.expectedGoals.away, 2)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="grid gap-0 xl:grid-cols-2">
        <div tabIndex={0} className="overflow-x-auto xl:border-r">
          <table className="w-full min-w-[380px] text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th className="px-5 py-2 text-left font-normal">Sélection</th>
                <th className="py-2 text-right font-normal">Simulée</th>
                <th className="px-5 py-2 text-right font-normal">{s.isScenario ? "Scénario" : "Modèle"}</th>
              </tr>
            </thead>
            <tbody>
              {s.legs.map((l, i) => (
                <tr key={l.key} className="border-t">
                  <td className="max-w-[15rem] px-5 py-2">
                    <span className="block truncate">
                      {i + 1}. {l.label}
                    </span>
                    <span className="block truncate text-[12px] text-muted-foreground">{l.matchLabel}</span>
                  </td>
                  <td className="py-2 text-right tabular">{formatPercent(l.frequency, 1)}</td>
                  <td className="px-5 py-2 text-right tabular text-muted-foreground">{formatPercent(l.exact, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="border-t px-3 pb-3 pt-3 xl:border-t-0">
          <p className="px-2 text-[12px] text-muted-foreground">Nombre de sélections gagnantes par tirage</p>
          <div className="mt-2 h-44">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dist} margin={{ top: 4, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="2 4" vertical={false} />
                <XAxis dataKey="k" tickLine={false} axisLine={false} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} />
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
                  formatter={(v: number) => [formatPercent(v, 1), "Part des tirages"]}
                  labelFormatter={(l) => `${l} sélection${Number(l) > 1 ? "s" : ""} gagnante${Number(l) > 1 ? "s" : ""}`}
                />
                <Bar dataKey="v" fill="hsl(var(--primary))" radius={[3, 3, 0, 0]} maxBarSize={44} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
      <p className="border-t px-5 py-3 text-[12px] text-muted-foreground">
        Une fréquence simulée n'est pas une probabilité garantie : elle estime la probabilité du modèle, avec la marge d'erreur indiquée, et le modèle
        lui-même peut se tromper. Ces tirages sont fictifs et distincts des résultats réels.
      </p>
    </Panel>
  );
}

export default function Simulator() {
  const source = useDataSource();
  const { session, account, refreshAccount } = useAuth();
  const isDemo = source.kind === "demo";
  const live = session?.mode === "live";
  const [params, setParams] = useSearchParams();
  const date = useMemo(() => fromDayValue(params.get("date")), [params]);
  const legs = useMemo(() => legsFromParam(params.get("legs")), [params]);
  const savedId = params.get("saved");
  const saved = useSavedCombinations(live && Boolean(savedId));
  const day = useMatchesOfDay(date);
  const insights = useMemo(() => (day.data && !isSetupRequired(day.data) ? day.data : []), [day.data]);
  const models = useComboModels(day.data ? insights : undefined);
  const [iterations, setIterations] = useState<number>(10_000);
  const [scenario, setScenario] = useState<Record<string, { home: number; away: number }>>({});
  const [running, setRunning] = useState(false);
  const [response, setResponse] = useState<{ key: string; r: SimulateResponse } | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);

  const update = (next: { date?: Date; legs?: LegSpec[] }) => {
    const p = new URLSearchParams(params);
    p.delete("saved");
    if (next.date) p.set("date", toDayValue(next.date));
    if (next.legs) {
      if (next.legs.length) p.set("legs", encodeLegs(next.legs));
      else p.delete("legs");
    }
    setParams(p, { replace: true });
  };

  // Ouverture d'une combinaison enregistrée (lien depuis les favoris ou le générateur)
  useEffect(() => {
    if (!savedId) return;
    if (!live) return update({});
    const s = saved.data?.find((x) => x.id === savedId);
    if (saved.data && !s) {
      toast.error("Combinaison introuvable", { description: "Elle a peut-être été supprimée." });
      update({});
    } else if (s) update({ date: s.snapshot.date ? fromDayValue(s.snapshot.date) : date, legs: s.legs });
  }, [savedId, saved.data, live]); // eslint-disable-line react-hooks/exhaustive-deps

  const max = maxIterations(account, session?.user.role);
  useEffect(() => {
    if (iterations > max) setIterations(10_000);
  }, [max, iterations]);

  const evaluation = models.data && legs.length ? evaluate(models.data, legs) : null;
  const matchIds = [...new Set(legs.map((l) => l.matchId))];
  const scenarioList: ScenarioAdjustment[] = matchIds
    .map((id) => ({ matchId: id, ...(scenario[id] ?? { home: 1, away: 1 }) }))
    .filter((s) => s.home !== 1 || s.away !== 1);
  const key = `${legs.map(legKey).join(",")}#${JSON.stringify(scenarioList)}`;

  const quota = quotaView(account, session?.user.role, "simulations_per_day");
  const blocked = isSelfExcluded(account)
    ? "Auto-exclusion active : le simulateur est suspendu."
    : quota && !quota.unlimited && quota.remaining <= 0
      ? "Quota journalier atteint : il se renouvelle à minuit UTC."
      : null;

  const run = async () => {
    if (!models.data || !evaluation?.ok) return;
    setRunning(true);
    try {
      const r = await source.simulateCombination({ legs, iterations, scenario: scenarioList.length ? scenarioList : null }, models.data);
      setResponse({ key, r });
    } catch (e) {
      toast.error("Simulation impossible", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setRunning(false);
      if (!isDemo) await refreshAccount();
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Simulateur"
        demo={isDemo}
        description="Composez une combinaison, obtenez sa probabilité exacte selon le moteur, puis rejouez-la par tirages Monte-Carlo. Les scénarios hypothétiques modifient les buts attendus sans jamais toucher aux données réelles."
      />
      <DayNav date={date} onChange={(d) => update({ date: d, legs: [] })} />

      {day.isLoading && <Skeleton className="h-64" />}
      {day.isError && <ErrorState error={day.error} onRetry={() => day.refetch()} />}
      {models.isError && <ErrorState error={models.error} onRetry={() => models.refetch()} />}
      {day.data && isSetupRequired(day.data) && <SetupRequiredState setup={day.data} />}

      {models.data && models.data.size === 0 && (
        <Panel>
          <EmptyState icon={FlaskConical} title="Aucune rencontre simulable pour cette date">
            Il faut une rencontre à venir avec une estimation publiée par le moteur statistique. Choisissez une autre date.
          </EmptyState>
        </Panel>
      )}

      {models.data && models.data.size > 0 && (
        <>
          <Panel className="px-5 py-5">
            <h2 className="text-[15px] font-semibold tracking-tight">Composer la combinaison</h2>
            <p className="mt-0.5 text-[13px] text-muted-foreground">
              Jusqu'à 12 sélections. L'évaluation exacte est gratuite et ne consomme aucun quota.
            </p>
            <div className="mt-4">
              <Composer models={models.data} legs={legs} onAdd={(l) => update({ legs: [...legs, l] })} />
            </div>
          </Panel>

          {legs.length > 0 && (
            <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px] [&>*]:min-w-0">
              <Panel className="px-5 py-4">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-[15px] font-semibold tracking-tight">
                    Évaluation exacte{" "}
                    <span className="font-normal text-muted-foreground">
                      ({legs.length} sélection{legs.length > 1 ? "s" : ""})
                    </span>
                  </h2>
                  <Button variant="ghost" size="sm" onClick={() => (update({ legs: [] }), setScenario({}))}>
                    <RotateCcw /> Vider
                  </Button>
                </div>
                {evaluation && !evaluation.ok ? (
                  <div className="mt-3 space-y-3">
                    <p role="alert" className="flex gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
                      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
                      {evaluation.error}
                    </p>
                    <ul className="divide-y rounded-md border">
                      {legs.map((l) => {
                        const m = models.data!.get(l.matchId);
                        return (
                          <li key={legKey(l)} className="flex items-center gap-3 px-3 py-2 text-sm">
                            <span className="min-w-0 flex-1 truncate">
                              {legLabel(l.market, l.selection)}{" "}
                              <span className="text-muted-foreground">
                                {m ? `${m.home} – ${m.away}` : "rencontre absente de cette date ou non analysée"}
                              </span>
                            </span>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label="Retirer la sélection"
                              onClick={() => update({ legs: legs.filter((x) => legKey(x) !== legKey(l)) })}
                            >
                              <X />
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : evaluation?.ok ? (
                  <>
                    <div className="mt-2">
                      <LegRows
                        combination={evaluation.combination}
                        trailing={(i) => (
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Retirer ${evaluation.combination.legs[i].label}`}
                            onClick={() => update({ legs: legs.filter((_, j) => j !== i) })}
                          >
                            <X />
                          </Button>
                        )}
                      />
                    </div>
                    <div className="mt-3 border-t pt-3">
                      <CombinationMetrics combination={evaluation.combination} />
                    </div>
                    <div className="mt-3 space-y-2">
                      <CorrelationBadges combination={evaluation.combination} />
                      <ComboWarnings combination={evaluation.combination} />
                    </div>
                    {live && (
                      <Button variant="ghost" size="sm" className="mt-3" onClick={() => setSaveOpen(true)}>
                        Enregistrer cette combinaison
                      </Button>
                    )}
                  </>
                ) : null}
              </Panel>

              <Panel className="px-5 py-4">
                <h2 className="text-[15px] font-semibold tracking-tight">Simulation Monte-Carlo</h2>
                <fieldset className="mt-3">
                  <legend className="mb-1.5 text-[13px] font-medium">Nombre de tirages</legend>
                  <div className="grid grid-cols-3 gap-1.5">
                    {SIMULATION_ITERATIONS.map((n) => (
                      <label
                        key={n}
                        className={cn(
                          "flex cursor-pointer items-center justify-center rounded-md border px-2 py-2 text-sm tabular has-[:checked]:border-primary/50 has-[:checked]:bg-primary/10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                          n > max && "cursor-not-allowed opacity-50",
                        )}
                        title={n > max ? "Non inclus dans votre offre" : undefined}
                      >
                        <input
                          type="radio"
                          name="iterations"
                          className="sr-only"
                          checked={iterations === n}
                          disabled={n > max}
                          onChange={() => setIterations(n)}
                        />
                        {n.toLocaleString("fr-FR")}
                      </label>
                    ))}
                  </div>
                  <p className="mt-1 text-[12px] text-muted-foreground">
                    Votre offre : jusqu'à {max.toLocaleString("fr-FR")} tirages par simulation.
                  </p>
                </fieldset>

                <details className="mt-4 rounded-md border px-3 py-2 [&[open]]:pb-3">
                  <summary className="cursor-pointer text-[13px] font-medium">
                    Scénario hypothétique{scenarioList.length > 0 && <span className="ml-1 text-warning">(actif)</span>}
                  </summary>
                  <p className="mb-3 mt-1 text-[12px] text-muted-foreground">
                    Ajustez l'intensité offensive de chaque équipe (de ×0,70 à ×1,30) pour tester une hypothèse : blessure, météo, rotation. La
                    matrice des scores est inclinée en conséquence ; les buts attendus obtenus sont affichés avec le résultat, marqué comme scénario
                    et jamais enregistré.
                  </p>
                  <ScenarioSliders
                    models={models.data}
                    matchIds={matchIds}
                    scenario={scenario}
                    onChange={(id, side, v) => setScenario((s) => ({ ...s, [id]: { ...(s[id] ?? { home: 1, away: 1 }), [side]: v } }))}
                  />
                  {scenarioList.length > 0 && (
                    <Button variant="ghost" size="sm" className="mt-3" onClick={() => setScenario({})}>
                      <RotateCcw /> Revenir au modèle publié
                    </Button>
                  )}
                </details>

                <div className="mt-4 border-t pt-4">
                  <Button className="w-full" onClick={run} disabled={running || !evaluation?.ok || Boolean(blocked)}>
                    {running ? <LoaderCircle className="animate-spin" /> : <Dices />}
                    {running ? "Tirages en cours…" : "Lancer la simulation"}
                  </Button>
                  <p className="mt-2 text-[12px] text-muted-foreground">
                    {blocked ??
                      (isDemo ? "Démonstration : tirages effectués dans votre navigateur." : quotaSentence(quota, ["simulation", "simulations"]))}
                  </p>
                </div>
              </Panel>
            </div>
          )}

          {legs.length === 0 && (
            <Panel>
              <EmptyState icon={FlaskConical} title="Ajoutez une première sélection">
                Ou ouvrez une combinaison depuis le générateur avec le bouton « Simuler ».
              </EmptyState>
            </Panel>
          )}

          {running && <Skeleton className="h-80" />}
          {response && !running && <Results r={response.r} stale={response.key !== key} />}
          <ComboDisclaimer />
        </>
      )}

      <SaveCombinationDialog combination={saveOpen && evaluation?.ok ? evaluation.combination : null} date={date} onOpenChange={setSaveOpen} />
    </div>
  );
}
