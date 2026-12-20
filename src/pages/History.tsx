import { ChevronLeft, ChevronRight, History as HistoryIcon, Lock, Microscope } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ProbabilityBar } from "@/components/brand/ProbabilityBar";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { PageHeader } from "@/components/common/PageHeader";
import { EmptyState, ErrorState, SetupRequiredState } from "@/components/common/states";
import { AutopsyDialog, StatusBadge } from "@/components/history/AutopsyDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useHistory } from "@/hooks/useData";
import { formatDateTime, formatPercent } from "@/lib/format";
import { SURPRISE_LABELS, surpriseLevel } from "@/lib/stats/autopsy";
import { useAuth } from "@/providers/AuthProvider";
import { useDataSource } from "@/providers/DataSourceProvider";
import { hasConsensusAccess } from "@/services/data/consensusView";
import { isSetupRequired } from "@/services/data/DataSource";
import { SELECTION_LABELS, type OneXTwo } from "@/types/domain";
import type { HistoryEntry, HistoryFilters, HistoryState, PredictionKind } from "@/types/history";

const STATES: { id: HistoryState; label: string }[] = [
  { id: "finished", label: "Terminées" },
  { id: "upcoming", label: "À venir (déjà enregistrées)" },
  { id: "void", label: "Annulées ou interrompues" },
];
const PERIODS = [
  { id: "7", label: "7 jours", days: 7 },
  { id: "30", label: "30 jours", days: 30 },
  { id: "90", label: "90 jours", days: 90 },
  { id: "365", label: "12 mois", days: 365 },
  { id: "all", label: "Tout l'historique", days: null },
] as const;

/** Résumé d'une ligne : 1X2 prédit, issue réglée et probabilité donnée à cette issue. */
export function summarize(e: HistoryEntry) {
  const get = (s: string) => e.predictions.find((p) => p.market === "FT_1X2" && p.selection === s);
  const h = get("home");
  const d = get("draw");
  const a = get("away");
  const p1x2: OneXTwo | null = h && d && a ? { home: h.probability, draw: d.probability, away: a.probability } : null;
  const won = [h, d, a].find((x) => x?.status === "won");
  const outcome = (won?.selection ?? null) as keyof OneXTwo | null;
  const favorite = p1x2 ? (["home", "draw", "away"] as const).reduce((b, k) => (p1x2[k] > p1x2[b] ? k : b), "home" as keyof OneXTwo) : null;
  // Par marché réglé : l'issue jugée la plus probable s'est-elle réalisée ?
  const byMarket = new Map<string, typeof e.predictions>();
  for (const p of e.predictions) if (p.status === "won" || p.status === "lost") byMarket.set(p.market, [...(byMarket.get(p.market) ?? []), p]);
  const favorites = [...byMarket.values()].map((list) => list.reduce((b, x) => (x.probability > b.probability ? x : b), list[0]));
  return {
    p1x2,
    outcome,
    favorite,
    pOutcome: p1x2 && outcome ? p1x2[outcome] : null,
    status1x2: h?.status ?? "pending",
    settledCount: favorites.length,
    wonCount: favorites.filter((p) => p.status === "won").length,
  };
}

function Score({ e }: { e: HistoryEntry }) {
  const m = e.match;
  if (m.status === "cancelled" || m.status === "abandoned")
    return <span className="text-muted-foreground">{m.status === "cancelled" ? "Annulée" : "Interrompue"}</span>;
  if (m.status !== "finished" || m.homeScore == null || m.awayScore == null)
    return <span className="text-muted-foreground">{m.status === "live" ? "En cours" : m.status === "postponed" ? "Reportée" : "À venir"}</span>;
  const extra = m.decidedIn === "extra_time" || m.decidedIn === "penalties";
  return (
    <span className="tabular">
      <span className="font-semibold">
        {m.regularHome ?? m.homeScore} - {m.regularAway ?? m.awayScore}
      </span>
      {extra && (
        <span className="block text-[11px] text-muted-foreground">
          à 90 min · {m.homeScore}-{m.awayScore} {m.decidedIn === "penalties" ? "t.a.b." : "a.p."}
        </span>
      )}
    </span>
  );
}

function OutcomeCell({ e }: { e: HistoryEntry }) {
  const s = summarize(e);
  if (s.pOutcome == null || !s.outcome) return <StatusBadge status={s.status1x2} />;
  const level = surpriseLevel(s.pOutcome);
  return (
    <div className="space-y-1">
      <p className="text-[13px]">
        {SELECTION_LABELS[s.outcome]} <span className="font-semibold tabular">{formatPercent(s.pOutcome, 0)}</span>
      </p>
      <Badge variant={level === "expected" ? "success" : level === "plausible" ? "primary" : level === "surprise" ? "warning" : "danger"}>
        {SURPRISE_LABELS[level]}
      </Badge>
    </div>
  );
}

export default function History() {
  const source = useDataSource();
  const { session } = useAuth();
  const isDemo = source.kind === "demo";
  const consensusAllowed = isDemo || (session?.mode === "live" && hasConsensusAccess(session.user.role));
  const [state, setState] = useState<HistoryState>("finished");
  const [period, setPeriod] = useState<(typeof PERIODS)[number]["id"]>("90");
  const [competitionId, setCompetitionId] = useState<string>("");
  const [kind, setKind] = useState<PredictionKind>("engine");
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);

  const filters: HistoryFilters = {
    days: PERIODS.find((p) => p.id === period)!.days,
    competitionId: competitionId || null,
    kind,
    state,
    page,
  };
  const { data, isLoading, isError, error, refetch, isFetching } = useHistory(filters);
  const pageData = data && !isSetupRequired(data) ? data : null;
  const pages = pageData ? Math.max(1, Math.ceil(pageData.total / pageData.pageSize)) : 1;
  const reset =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setPage(0);
    };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Historique"
        demo={isDemo}
        description="Prédictions enregistrées avant le coup d'envoi, jamais modifiées, puis réglées sur le résultat officiel (score du temps réglementaire). Ouvrez une rencontre pour son autopsie."
      />

      <div className="flex flex-wrap items-end gap-3">
        <label className="block">
          <span className="mb-1 block text-[12px] text-muted-foreground">Rencontres</span>
          <Select value={state} onChange={(e) => reset(setState)(e.target.value as HistoryState)} aria-label="Rencontres">
            {STATES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </Select>
        </label>
        {state !== "upcoming" && (
          <label className="block">
            <span className="mb-1 block text-[12px] text-muted-foreground">Période</span>
            <Select value={period} onChange={(e) => reset(setPeriod)(e.target.value as typeof period)} aria-label="Période">
              {PERIODS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </Select>
          </label>
        )}
        <label className="block">
          <span className="mb-1 block text-[12px] text-muted-foreground">Compétition</span>
          <Select value={competitionId} onChange={(e) => reset(setCompetitionId)(e.target.value)} aria-label="Compétition">
            <option value="">Toutes les compétitions</option>
            {(pageData?.competitions ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="block">
          <span className="mb-1 block text-[12px] text-muted-foreground">Source</span>
          <Select value={kind} onChange={(e) => reset(setKind)(e.target.value as PredictionKind)} aria-label="Source">
            <option value="engine">Moteur statistique</option>
            {consensusAllowed && <option value="consensus">Consensus</option>}
          </Select>
        </label>
        {!consensusAllowed && (
          <p className="flex h-9 items-center gap-1.5 text-[12px] text-muted-foreground">
            <Lock className="size-3.5" aria-hidden /> Historique du consensus :{" "}
            <Link to="/abonnements" className="text-link underline underline-offset-4 hover:no-underline">
              offres Premium et Expert
            </Link>
          </p>
        )}
      </div>

      {isLoading && (
        <div className="space-y-2">
          {isDemo && <p className="text-[13px] text-muted-foreground">Le moteur calcule l'historique fictif de démonstration (quelques secondes)…</p>}
          <Skeleton className="h-96" />
        </div>
      )}
      {isError && <ErrorState error={error} onRetry={() => refetch()} />}
      {data && isSetupRequired(data) && <SetupRequiredState setup={data} />}
      {pageData && (
        <Panel className={isFetching ? "overflow-hidden opacity-70 transition-opacity" : "overflow-hidden"}>
          <PanelHeader
            title={`${pageData.total} rencontre${pageData.total > 1 ? "s" : ""}`}
            description={
              pageData.demo
                ? "Historique fictif : six semaines de rencontres inventées, prédites par le vrai moteur statistique et réglées avec les mêmes règles que le serveur."
                : state === "upcoming"
                  ? "Prédictions déjà enregistrées pour des rencontres à venir : elles seront réglées automatiquement au résultat officiel."
                  : "Une prédiction se règle sur le score du temps réglementaire ; sans ce score, elle reste « non réglée » plutôt que d'être devinée."
            }
          />
          {pageData.entries.length === 0 ? (
            <div className="border-t">
              <EmptyState icon={HistoryIcon} title="Aucune prédiction pour ces critères">
                {pageData.demo
                  ? "L'historique fictif de démonstration ne contient que des rencontres terminées, prédites par le moteur statistique."
                  : "Les prédictions apparaissent ici dès que le moteur a publié une estimation avant le coup d'envoi. Élargissez la période ou changez de compétition."}
              </EmptyState>
            </div>
          ) : (
            <>
              <div tabIndex={0} className="hidden overflow-x-auto border-t lg:block">
                <table className="w-full min-w-[900px] text-sm">
                  <thead>
                    <tr className="text-xs text-muted-foreground">
                      <th className="px-5 py-2.5 text-left font-medium">Coup d'envoi</th>
                      <th className="py-2.5 pr-3 text-left font-medium">Rencontre</th>
                      <th className="w-52 py-2.5 pr-3 text-left font-medium">Prédiction 1X2</th>
                      <th className="py-2.5 pr-3 text-left font-medium">Score</th>
                      <th className="py-2.5 pr-3 text-left font-medium">Issue et probabilité donnée</th>
                      <th className="py-2.5 pr-3 text-left font-medium">Issue favorite juste</th>
                      <th className="py-2.5 pr-5 text-right font-medium">
                        <span className="sr-only">Autopsie</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {pageData.entries.map((e) => {
                      const s = summarize(e);
                      return (
                        <tr key={`${e.match.id}-${e.kind}`} className="align-top">
                          <td className="whitespace-nowrap px-5 py-3 tabular text-muted-foreground">{formatDateTime(e.match.kickoffAt)}</td>
                          <td className="py-3 pr-3">
                            <p className="font-medium">
                              {e.match.homeTeam} – {e.match.awayTeam}
                            </p>
                            <p className="text-[12px] text-muted-foreground">
                              {e.match.competition.name} · enregistrée {formatDateTime(e.recordedAt)}
                              {e.versions > 1 ? ` · ${e.versions} versions` : ""}
                            </p>
                          </td>
                          <td className="py-3 pr-3">
                            {s.p1x2 ? (
                              <>
                                <ProbabilityBar p={s.p1x2} size="sm" />
                                <p className="mt-1 text-[12px] text-muted-foreground">
                                  Favori : {SELECTION_LABELS[s.favorite!].toLowerCase()} {formatPercent(s.p1x2[s.favorite!], 0)}
                                </p>
                              </>
                            ) : (
                              <span className="text-muted-foreground">–</span>
                            )}
                          </td>
                          <td className="py-3 pr-3">
                            <Score e={e} />
                          </td>
                          <td className="py-3 pr-3">
                            <OutcomeCell e={e} />
                          </td>
                          <td className="py-3 pr-3 tabular text-[13px]">
                            {s.settledCount ? (
                              <>
                                {s.wonCount} / {s.settledCount} <span className="text-muted-foreground">marchés</span>
                              </>
                            ) : (
                              <span className="text-muted-foreground">–</span>
                            )}
                          </td>
                          <td className="py-3 pr-5 text-right">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setOpen(e.match.id)}
                              aria-label={`Autopsie ${e.match.homeTeam} – ${e.match.awayTeam}`}
                            >
                              <Microscope className="size-3.5" aria-hidden /> Autopsie
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <ul className="divide-y border-t lg:hidden" aria-label="Historique">
                {pageData.entries.map((e) => {
                  const s = summarize(e);
                  return (
                    <li key={`${e.match.id}-${e.kind}`} className="space-y-2 px-4 py-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-medium">
                            {e.match.homeTeam} – {e.match.awayTeam}
                          </p>
                          <p className="text-[12px] text-muted-foreground">
                            {e.match.competition.name} · {formatDateTime(e.match.kickoffAt)}
                          </p>
                        </div>
                        <Score e={e} />
                      </div>
                      {s.p1x2 && <ProbabilityBar p={s.p1x2} size="sm" showLabels />}
                      <div className="flex items-end justify-between gap-3">
                        <OutcomeCell e={e} />
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setOpen(e.match.id)}
                          aria-label={`Autopsie ${e.match.homeTeam} – ${e.match.awayTeam}`}
                        >
                          <Microscope className="size-3.5" aria-hidden /> Autopsie
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div className="flex items-center justify-between gap-3 border-t px-5 py-3 text-[13px]">
                <span className="text-muted-foreground">
                  Page {page + 1} sur {pages}
                </span>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                    <ChevronLeft className="size-3.5" aria-hidden /> Précédente
                  </Button>
                  <Button variant="outline" size="sm" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>
                    Suivante <ChevronRight className="size-3.5" aria-hidden />
                  </Button>
                </div>
              </div>
            </>
          )}
        </Panel>
      )}
      <p className="text-[12px] text-muted-foreground">
        Mesures agrégées, calibration et backtests du moteur :{" "}
        <Link to="/performance" className="text-link underline underline-offset-4 hover:no-underline">
          Performance Lab
        </Link>
        . Les résultats passés ne préjugent pas des résultats futurs.
      </p>
      <AutopsyDialog matchId={open} kind={kind} onClose={() => setOpen(null)} />
    </div>
  );
}
