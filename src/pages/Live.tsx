import { Info, Radio } from "lucide-react";
import { ProbabilityBar } from "@/components/brand/ProbabilityBar";
import { FollowButton } from "@/components/common/FollowButton";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { PageHeader } from "@/components/common/PageHeader";
import { EmptyState, ErrorState, SetupRequiredState } from "@/components/common/states";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import { useLiveBoard } from "@/hooks/useData";
import { formatPercent, formatRelative, formatTime } from "@/lib/format";
import { inPlayEstimate } from "@/lib/stats/inplay";
import { cn } from "@/lib/utils";
import { useDataSource } from "@/providers/DataSourceProvider";
import { isSetupRequired } from "@/services/data/DataSource";
import { LIVE_PHASE_LABELS, type LiveMatch } from "@/types/live";

function Clock({ m }: { m: LiveMatch }) {
  const phase = m.phase ? (LIVE_PHASE_LABELS[m.phase.toUpperCase()] ?? m.phase) : null;
  return (
    <span className="flex items-center gap-2 text-[13px]">
      <span className="relative flex size-2" aria-hidden>
        <span className="absolute inline-flex h-full w-full rounded-full bg-destructive opacity-60 motion-safe:animate-ping" />
        <span className="relative inline-flex size-2 rounded-full bg-destructive" />
      </span>
      <span className="font-semibold tabular text-destructive">
        {m.phase?.toUpperCase() === "HT" ? "Mi-temps" : m.minute != null ? `${m.minute}'` : "En cours"}
      </span>
      {phase && m.phase?.toUpperCase() !== "HT" && <span className="text-muted-foreground">{phase}</span>}
    </span>
  );
}

function InPlay({ m }: { m: LiveMatch }) {
  const xg = m.insight.engine?.status === "published" ? m.insight.engine.expectedGoals : null;
  if (!xg || !m.score) {
    return (
      <p className="text-[12px] text-muted-foreground">
        Pas d'estimation en direct : il faut les buts attendus publiés par le moteur avant le match.
      </p>
    );
  }
  const e = inPlayEstimate({ expectedGoals: xg, score: m.score, minute: m.minute, phase: m.phase });
  if (!e) {
    return (
      <p className="text-[12px] text-muted-foreground">
        {m.phase && ["ET", "BT", "P"].includes(m.phase.toUpperCase())
          ? "Prolongations et tirs au but ne sont pas modélisés : pas d'estimation en direct."
          : "Minute de jeu non transmise par le fournisseur : pas d'estimation en direct."}
      </p>
    );
  }
  return (
    <div>
      <div className="flex items-center justify-between gap-2 text-[12px] text-muted-foreground">
        <span className="flex items-center gap-1">
          Estimation en direct
          <Tooltip content="Buts restants selon une loi de Poisson proportionnelle au temps restant, à partir des buts attendus d'avant-match du moteur. Ni expulsions, ni données de jeu en direct : indicatif, jamais enregistré.">
            <button
              type="button"
              className="rounded-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="Méthode de l'estimation en direct"
            >
              <Info className="size-3.5" />
            </button>
          </Tooltip>
        </span>
        <span className="tabular">
          1 {formatPercent(e.probabilities.home)} · N {formatPercent(e.probabilities.draw)} · 2 {formatPercent(e.probabilities.away)}
        </span>
      </div>
      <ProbabilityBar p={e.probabilities} size="xs" className="mt-1.5" />
    </div>
  );
}

function LiveCard({ m }: { m: LiveMatch }) {
  const i = m.insight;
  return (
    <li className="panel flex flex-col gap-3 px-4 py-4">
      <div className="flex items-center justify-between gap-2">
        <Clock m={m} />
        <span className="truncate text-[12px] text-muted-foreground">{i.competition.name}</span>
      </div>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <p className="truncate text-right text-[15px] font-medium">{i.match.home.name}</p>
        <p
          className="text-3xl font-semibold tabular tracking-tight"
          aria-label={m.score ? `Score ${m.score.home} à ${m.score.away}` : "Score inconnu"}
        >
          {m.score ? (
            <>
              {m.score.home}
              <span className="px-1.5 text-muted-foreground">-</span>
              {m.score.away}
            </>
          ) : (
            <span className="text-xl text-muted-foreground">– -</span>
          )}
        </p>
        <p className="truncate text-[15px] font-medium">{i.match.away.name}</p>
      </div>
      <InPlay m={m} />
      {i.stats && (
        <div>
          <p className="flex justify-between text-[12px] text-muted-foreground">
            <span>Avant le match (moteur)</span>
            <span className="tabular">
              1 {formatPercent(i.stats.probabilities.home)} · N {formatPercent(i.stats.probabilities.draw)} · 2{" "}
              {formatPercent(i.stats.probabilities.away)}
            </span>
          </p>
        </div>
      )}
      <div className="flex items-center justify-between gap-2 border-t pt-3 text-[12px] text-muted-foreground">
        <span>{m.updatedAt ? `Mis à jour ${formatRelative(m.updatedAt)}` : "Pas encore de mise à jour en direct"}</span>
        <FollowButton type="match" id={i.match.id} label={`${i.match.home.name} – ${i.match.away.name}`} size="icon" />
      </div>
    </li>
  );
}

function Row({ m, kind }: { m: LiveMatch; kind: "upcoming" | "finished" }) {
  const i = m.insight;
  const p = i.stats?.probabilities;
  return (
    <li className="flex items-center gap-3 px-5 py-3">
      <span className="w-12 shrink-0 text-sm font-medium tabular">{kind === "upcoming" ? formatTime(i.match.kickoff) : "Fin"}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">
          {i.match.home.name} – {i.match.away.name}
        </p>
        <p className="truncate text-[12px] text-muted-foreground">
          {i.competition.name}
          {kind === "upcoming" && p && (
            <span className="tabular">
              {" "}
              · 1 {formatPercent(p.home)} · N {formatPercent(p.draw)} · 2 {formatPercent(p.away)}
            </span>
          )}
          {kind === "upcoming" && !p && " · pas d'estimation publiée"}
        </p>
      </div>
      {kind === "finished" && (
        <span className="text-base font-semibold tabular">{m.score ? `${m.score.home} - ${m.score.away}` : "score non transmis"}</span>
      )}
      <FollowButton type="match" id={i.match.id} label={`${i.match.home.name} – ${i.match.away.name}`} size="icon" />
    </li>
  );
}

export default function Live() {
  const source = useDataSource();
  const isDemo = source.kind === "demo";
  const { data, isLoading, isError, error, refetch, dataUpdatedAt } = useLiveBoard();
  const board = data && !isSetupRequired(data) ? data : null;
  const live = board?.matches.filter((m) => m.status === "live") ?? [];
  const upcoming = (board?.matches.filter((m) => m.status === "scheduled") ?? []).sort((a, b) =>
    a.insight.match.kickoff.localeCompare(b.insight.match.kickoff),
  );
  const finished = (board?.matches.filter((m) => m.status === "finished") ?? []).sort((a, b) =>
    b.insight.match.kickoff.localeCompare(a.insight.match.kickoff),
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Matchs en direct"
        demo={isDemo}
        description="Scores et minute de jeu des rencontres suivies par la plateforme, avec l'estimation d'avant-match du moteur et une estimation indicative en direct."
      />
      {board && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
          <Badge variant={board.fictional ? "warning" : board.liveEnabled ? "success" : "neutral"}>
            {board.fictional ? "Déroulé fictif" : board.liveEnabled ? "Synchronisation active" : "Synchronisation en pause"}
          </Badge>
          <span>
            {board.fictional
              ? "Démonstration : scores tirés au hasard à partir des buts attendus du moteur de démonstration."
              : board.liveEnabled
                ? `Scores relevés auprès du fournisseur toutes les ${board.cadenceMinutes ?? 10} minutes pendant les matchs (quota de l'offre) ; cette page se rafraîchit toutes les 30 secondes.`
                : "Les scores ne sont relevés qu'avec les résultats horaires : l'administrateur a suspendu la synchronisation en direct."}
          </span>
          {dataUpdatedAt > 0 && (
            <span>Affiché à {new Date(dataUpdatedAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}.</span>
          )}
        </p>
      )}

      {isLoading && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <Skeleton className="h-56" />
          <Skeleton className="h-56" />
          <Skeleton className="h-56" />
        </div>
      )}
      {isError && <ErrorState error={error} onRetry={() => refetch()} />}
      {data && isSetupRequired(data) && <SetupRequiredState setup={data} />}

      {board && (
        <>
          <section aria-labelledby="live-now">
            <h2 id="live-now" className="mb-3 text-[15px] font-semibold tracking-tight">
              En cours <span className="font-normal text-muted-foreground">({live.length})</span>
            </h2>
            {live.length ? (
              <ul className={cn("grid gap-4", live.length > 1 && "md:grid-cols-2", live.length > 2 && "xl:grid-cols-3")}>
                {live.map((m) => (
                  <LiveCard key={m.insight.match.id} m={m} />
                ))}
              </ul>
            ) : (
              <Panel>
                <EmptyState icon={Radio} title="Aucune rencontre en cours">
                  {upcoming.length
                    ? `Prochain coup d'envoi à ${formatTime(upcoming[0].insight.match.kickoff)}.`
                    : "Aucun coup d'envoi prévu dans les trois prochaines heures."}
                </EmptyState>
              </Panel>
            )}
          </section>

          <div className="grid items-start gap-5 lg:grid-cols-2 [&>*]:min-w-0">
            <Panel>
              <PanelHeader
                title="Dans les trois prochaines heures"
                description="Suivez une rencontre pour être notifié du coup d'envoi, des buts et du score final."
              />
              {upcoming.length ? (
                <ul className="divide-y border-t">
                  {upcoming.map((m) => (
                    <Row key={m.insight.match.id} m={m} kind="upcoming" />
                  ))}
                </ul>
              ) : (
                <p className="border-t px-5 py-6 text-sm text-muted-foreground">Aucune rencontre programmée.</p>
              )}
            </Panel>
            <Panel>
              <PanelHeader title="Terminés récemment" description="Rencontres achevées depuis moins de quatre heures." />
              {finished.length ? (
                <ul className="divide-y border-t">
                  {finished.map((m) => (
                    <Row key={m.insight.match.id} m={m} kind="finished" />
                  ))}
                </ul>
              ) : (
                <p className="border-t px-5 py-6 text-sm text-muted-foreground">Aucune rencontre terminée récemment.</p>
              )}
            </Panel>
          </div>
          <p className="flex gap-2 text-xs text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0" />
            Aucune probabilité n'est une certitude, et GermySoft-Predict ne propose pas de paris en direct. Un score peut être corrigé par le
            fournisseur.
          </p>
        </>
      )}
    </div>
  );
}
