import { ChevronLeft, ChevronRight, Microscope, ShieldAlert } from "lucide-react";
import { useEffect, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useMatchesOfDay } from "@/hooks/useData";
import { useDataSource } from "@/providers/DataSourceProvider";
import { isSetupRequired } from "@/services/data/DataSource";
import type { MatchInsight } from "@/types/domain";
import { ProbabilityBar, ProbabilityLegend } from "@/components/brand/ProbabilityBar";
import { DemoTag, Panel } from "@/components/common/Panel";
import { PageHeader } from "@/components/common/PageHeader";
import { EmptyState, ErrorState, SetupRequiredState } from "@/components/common/states";
import { EngineContextPanel, MarketsTable, ModelComparison, ScoreMatrix, SimulationPanel } from "@/components/engine/AnalysisPanels";
import { EngineStatusBadge, UncertaintyBadge } from "@/components/engine/EngineBits";
import { MatchStatusBadge } from "@/components/match/MatchStatusBadge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { capitalize, formatDateLong, formatDateTime, formatDecimal, formatRelative, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";

const toInputValue = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const fromInputValue = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00`) : new Date());

function MatchList({ insights, selectedId, onSelect }: { insights: MatchInsight[]; selectedId: string | null; onSelect: (id: string) => void }) {
  return (
    <Panel className="overflow-hidden">
      <ul className="divide-y" aria-label="Rencontres du jour">
        {insights.map((i) => (
          <li key={i.match.id}>
            <button
              type="button"
              onClick={() => onSelect(i.match.id)}
              aria-current={selectedId === i.match.id ? "true" : undefined}
              className={cn(
                "w-full px-4 py-3 text-left transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none",
                selectedId === i.match.id && "bg-primary/[0.07] shadow-[inset_3px_0_0_hsl(var(--primary))]",
              )}
            >
              <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="truncate">
                  {formatTime(i.match.kickoff)} · {i.competition.name}
                </span>
                <EngineStatusBadge analysis={i.engine} />
              </span>
              <span className="mt-1 block truncate text-sm font-medium">
                {i.match.home.name} – {i.match.away.name}
              </span>
              {i.stats && <ProbabilityBar p={i.stats.probabilities} size="xs" className="mt-2" />}
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function AnalysisView({ insight, isDemo }: { insight: MatchInsight; isDemo: boolean }) {
  const a = insight.engine;
  const home = insight.match.home.name;
  const away = insight.match.away.name;
  return (
    <div className="min-w-0 space-y-5">
      <Panel className="px-5 py-5">
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
          <span>{insight.competition.name}</span>
          <span aria-hidden>/</span>
          <span className="tabular">{formatDateTime(insight.match.kickoff)}</span>
          <MatchStatusBadge status={insight.match.status} />
          {isDemo && <DemoTag />}
        </div>
        <h2 className="mt-2 text-xl font-semibold tracking-tight sm:text-2xl">
          {home} <span className="font-normal text-muted-foreground">–</span> {away}
        </h2>

        {a?.status === "published" && a.probabilities ? (
          <>
            <div className="mt-5">
              <ProbabilityBar p={a.probabilities} size="lg" showLabels />
              <ProbabilityLegend className="mt-3" />
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
              {a.uncertainty && <UncertaintyBadge level={a.uncertainty.level} />}
              {a.expectedGoals && (
                <span>
                  <span className="text-muted-foreground">Buts attendus</span>{" "}
                  <span className="font-medium tabular">
                    {formatDecimal(a.expectedGoals.home, 2)} – {formatDecimal(a.expectedGoals.away, 2)}
                  </span>
                </span>
              )}
              {a.teams && (
                <span className="text-muted-foreground">
                  Historique : {a.teams.home.matches} matchs pour {home}, {a.teams.away.matches} pour {away}
                </span>
              )}
            </div>
            {a.uncertainty && a.uncertainty.reasons.length > 0 && (
              <ul className="mt-3 space-y-1 text-sm text-muted-foreground">
                {a.uncertainty.reasons.map((r) => (
                  <li key={r} className="flex gap-2">
                    <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-warning" />
                    {r}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-4 text-xs text-muted-foreground">
              {isDemo ? "Calculé dans votre navigateur sur un historique fictif" : `Calculé ${formatRelative(a.generatedAt)}`}, moteur{" "}
              {a.engineVersion}. Ces probabilités sont des estimations : aucun résultat n'est certain.
            </p>
          </>
        ) : (
          <div className="mt-5 rounded-lg border border-dashed p-4">
            <p className="flex items-center gap-2 text-sm font-medium">
              <ShieldAlert className="size-4 text-warning" />
              {a ? "Le moteur n'a pas publié de probabilités pour cette rencontre" : "Rencontre pas encore analysée"}
            </p>
            <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
              {(a?.reasons.length ? a.reasons : [insight.statsNote ?? "Aucune sortie du moteur pour l'instant."]).map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-muted-foreground">
              Plutôt que d'afficher des chiffres non fondés, le moteur indique pourquoi il s'abstient.
            </p>
          </div>
        )}
      </Panel>

      {a?.status === "published" && (
        <>
          <div className="grid gap-5 xl:grid-cols-2 [&>*]:min-w-0">
            <ModelComparison analysis={a} />
            <ScoreMatrix analysis={a} homeName={home} awayName={away} />
          </div>
          <SimulationPanel analysis={a} />
          <MarketsTable analysis={a} />
        </>
      )}
      {a?.context && <EngineContextPanel analysis={a} />}
    </div>
  );
}

export default function DeepAnalysis() {
  const source = useDataSource();
  const isDemo = source.kind === "demo";
  const [params, setParams] = useSearchParams();
  const date = useMemo(() => fromInputValue(params.get("date")), [params]);
  const { data, isLoading, isError, error, refetch } = useMatchesOfDay(date);
  const insights = data && !isSetupRequired(data) ? data : [];
  const selectedId = params.get("match");
  const selected = insights.find((i) => i.match.id === selectedId) ?? null;

  const update = (next: { date?: Date; match?: string | null }) => {
    const p = new URLSearchParams(params);
    if (next.date) p.set("date", toInputValue(next.date));
    if (next.match === null) p.delete("match");
    else if (next.match) p.set("match", next.match);
    setParams(p, { replace: true });
  };

  // Sélection par défaut : première rencontre publiée, sinon la première
  useEffect(() => {
    if (!insights.length || selected) return;
    const first = insights.find((i) => i.engine?.status === "published") ?? insights[0];
    update({ match: first.match.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [insights, selected]);

  const shift = (n: number) => update({ date: new Date(date.getFullYear(), date.getMonth(), date.getDate() + n), match: null });
  const published = insights.filter((i) => i.engine?.status === "published").length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Analyse approfondie"
        demo={isDemo}
        description="Toutes les sorties du moteur statistique pour une rencontre : modèles comparés, matrice des scores, marchés, simulations et niveau d'incertitude."
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="icon" onClick={() => shift(-1)} aria-label="Jour précédent">
          <ChevronLeft />
        </Button>
        <Input
          type="date"
          value={toInputValue(date)}
          onChange={(e) => e.target.value && update({ date: fromInputValue(e.target.value), match: null })}
          className="h-9 w-auto"
          aria-label="Date"
        />
        <Button variant="secondary" size="icon" onClick={() => shift(1)} aria-label="Jour suivant">
          <ChevronRight />
        </Button>
        <p className="ml-1 text-sm text-muted-foreground">
          {capitalize(formatDateLong(date))}
          {insights.length > 0 && ` · ${published} rencontre${published > 1 ? "s" : ""} publiée${published > 1 ? "s" : ""} sur ${insights.length}`}
        </p>
      </div>

      {isLoading && (
        <div className="grid gap-5 lg:grid-cols-[300px_1fr]">
          <Skeleton className="h-96" />
          <Skeleton className="h-96" />
        </div>
      )}
      {isError && <ErrorState error={error} onRetry={() => refetch()} />}
      {data && isSetupRequired(data) && <SetupRequiredState setup={data} />}
      {data && !isSetupRequired(data) && !insights.length && (
        <div className="panel">
          <EmptyState icon={Microscope} title="Aucune rencontre à analyser pour cette date">
            Choisissez une autre date ou attendez la prochaine synchronisation du calendrier.
          </EmptyState>
        </div>
      )}
      {insights.length > 0 && (
        <div className="grid items-start gap-5 lg:grid-cols-[300px_1fr]">
          <label className="block lg:hidden">
            <span className="sr-only">Rencontre</span>
            <Select className="h-10 w-full" value={selected?.match.id ?? ""} onChange={(e) => update({ match: e.target.value })}>
              {insights.map((i) => (
                <option key={i.match.id} value={i.match.id}>
                  {formatTime(i.match.kickoff)} {i.match.home.name} – {i.match.away.name}
                  {i.engine?.status === "published" ? "" : " (non publiée)"}
                </option>
              ))}
            </Select>
          </label>
          <div className="hidden lg:sticky lg:top-20 lg:block">
            <MatchList insights={insights} selectedId={selected?.match.id ?? null} onSelect={(id) => update({ match: id })} />
          </div>
          {selected ? <AnalysisView insight={selected} isDemo={isDemo} /> : <Skeleton className="h-96" />}
        </div>
      )}
    </div>
  );
}
