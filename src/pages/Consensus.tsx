import { ChevronLeft, ChevronRight, Lock, Scale } from "lucide-react";
import { useEffect, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ConsensusDetailView, ConsensusMethodPanel, DisagreementDot, DivergenceHint } from "@/components/consensus/ConsensusPanels";
import { DemoTag, Panel } from "@/components/common/Panel";
import { PageHeader } from "@/components/common/PageHeader";
import { EmptyState, ErrorState, SetupRequiredState } from "@/components/common/states";
import { MatchStatusBadge } from "@/components/match/MatchStatusBadge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useConsensusMethod, useMatchesOfDay } from "@/hooks/useData";
import { capitalize, formatDateLong, formatDateTime, formatPercent, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/AuthProvider";
import { useDataSource } from "@/providers/DataSourceProvider";
import { hasConsensusAccess } from "@/services/data/consensusView";
import { isSetupRequired } from "@/services/data/DataSource";
import { DEFAULT_CONSENSUS_SETTINGS } from "@/types/consensus";
import { type MatchInsight, SELECTION_LABELS } from "@/types/domain";

const toInputValue = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const fromInputValue = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00`) : new Date());

const published = (i: MatchInsight) => i.consensusDetail?.status === "published";

function MatchList({ insights, selectedId, onSelect }: { insights: MatchInsight[]; selectedId: string | null; onSelect: (id: string) => void }) {
  return (
    <Panel className="overflow-hidden">
      <ul className="divide-y" aria-label="Rencontres du jour">
        {insights.map((i) => {
          const d = i.consensusDetail;
          return (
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
                  <DisagreementDot detail={d} />
                </span>
                <span className="mt-1 block truncate text-sm font-medium">
                  {i.match.home.name} – {i.match.away.name}
                </span>
                <span className="mt-0.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="truncate">
                    {d?.status === "published" && d.favorite && d.probabilities
                      ? `${SELECTION_LABELS[d.favorite]} ${formatPercent(d.probabilities[d.favorite], 0)} · ${d.sources.length} sources`
                      : d?.status === "insufficient"
                        ? "Consensus non publié"
                        : "Pas de consensus"}
                  </span>
                  {d?.status === "published" && <DivergenceHint detail={d} />}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function PlanGate() {
  return (
    <Panel className="px-6 py-10">
      <EmptyState icon={Lock} title="Consensus réservé aux offres Premium et Expert">
        La moyenne pondérée des modèles, leur dispersion et l'explication des désaccords sont incluses à partir de l'offre Premium. Les probabilités
        du moteur statistique restent visibles sur toutes les offres.{" "}
        <Link to="/abonnements" className="font-medium text-link underline underline-offset-4 hover:no-underline">
          Voir les offres
        </Link>
      </EmptyState>
    </Panel>
  );
}

export default function Consensus() {
  const source = useDataSource();
  const { session } = useAuth();
  const isDemo = source.kind === "demo";
  const locked = session?.mode === "live" && !hasConsensusAccess(session.user.role);
  const [params, setParams] = useSearchParams();
  const date = useMemo(() => fromInputValue(params.get("date")), [params]);
  const { data, isLoading, isError, error, refetch } = useMatchesOfDay(date);
  const method = useConsensusMethod();
  const insights = useMemo(() => (data && !isSetupRequired(data) ? data : []), [data]);
  const selectedId = params.get("match");
  const selected = insights.find((i) => i.match.id === selectedId) ?? null;
  const settings = method.data?.settings ?? DEFAULT_CONSENSUS_SETTINGS;

  const update = (next: { date?: Date; match?: string | null }) => {
    const p = new URLSearchParams(params);
    if (next.date) p.set("date", toInputValue(next.date));
    if (next.match === null) p.delete("match");
    else if (next.match) p.set("match", next.match);
    setParams(p, { replace: true });
  };

  // Sélection par défaut : le consensus publié le plus disputé, sinon la première rencontre
  useEffect(() => {
    if (!insights.length || selected || locked) return;
    const withConsensus = insights
      .filter(published)
      .sort((a, b) => (b.consensusDetail!.disagreementIndex ?? 0) - (a.consensusDetail!.disagreementIndex ?? 0));
    update({ match: (withConsensus[0] ?? insights[0]).match.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [insights, selected, locked]);

  const shift = (n: number) => update({ date: new Date(date.getFullYear(), date.getMonth(), date.getDate() + n), match: null });
  const count = insights.filter(published).length;
  const divergent = insights.filter((i) => published(i) && i.consensusDetail!.divergences.length > 0).length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Consensus IA"
        demo={isDemo}
        description="Moyenne pondérée du moteur statistique et des IA, avec médiane, écart, indice de désaccord et explication des divergences. Les poids suivent la performance mesurée, jamais une préférence."
      />

      {method.isError && <ErrorState error={method.error} onRetry={() => method.refetch()} />}
      {method.data && <ConsensusMethodPanel method={method.data} isDemo={isDemo} />}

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
          {insights.length > 0 &&
            !locked &&
            ` · ${count} consensus publié${count > 1 ? "s" : ""} sur ${insights.length} rencontre${insights.length > 1 ? "s" : ""}${divergent ? `, ${divergent} avec divergence` : ""}`}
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
          <EmptyState icon={Scale} title="Aucune rencontre pour cette date">
            Choisissez une autre date ou attendez la prochaine synchronisation du calendrier.
          </EmptyState>
        </div>
      )}
      {insights.length > 0 && locked && <PlanGate />}
      {insights.length > 0 && !locked && (
        <div className="grid items-start gap-5 lg:grid-cols-[300px_1fr]">
          <label className="block lg:hidden">
            <span className="sr-only">Rencontre</span>
            <Select className="h-10 w-full" value={selected?.match.id ?? ""} onChange={(e) => update({ match: e.target.value })}>
              {insights.map((i) => (
                <option key={i.match.id} value={i.match.id}>
                  {formatTime(i.match.kickoff)} {i.match.home.name} – {i.match.away.name}
                  {published(i) ? "" : " (sans consensus)"}
                </option>
              ))}
            </Select>
          </label>
          <div className="hidden lg:sticky lg:top-20 lg:block">
            <MatchList insights={insights} selectedId={selected?.match.id ?? null} onSelect={(id) => update({ match: id })} />
          </div>
          {selected ? (
            <div className="min-w-0 space-y-5">
              <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
                <span>{selected.competition.name}</span>
                <span aria-hidden>/</span>
                <span className="tabular">{formatDateTime(selected.match.kickoff)}</span>
                <MatchStatusBadge status={selected.match.status} />
                {isDemo && <DemoTag />}
              </div>
              <h2 className="-mt-3 text-xl font-semibold tracking-tight sm:text-2xl">
                {selected.match.home.name} <span className="font-normal text-muted-foreground">–</span> {selected.match.away.name}
              </h2>
              <ConsensusDetailView insight={selected} detail={selected.consensusDetail} settings={settings} isDemo={isDemo} />
            </div>
          ) : (
            <Skeleton className="h-96" />
          )}
        </div>
      )}
    </div>
  );
}
