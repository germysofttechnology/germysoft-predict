import { BadgePercent, Info, Lock, Microscope, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { PageHeader } from "@/components/common/PageHeader";
import { EmptyState, ErrorState, SetupRequiredState } from "@/components/common/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import { useValueBets } from "@/hooks/useData";
import { formatDateTime, formatOdds, formatPercent, formatRelative, formatSigned, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/AuthProvider";
import { useDataSource } from "@/providers/DataSourceProvider";
import { VALUE_FLAG_LABELS } from "@/lib/stats/valueBets";
import { hasConsensusAccess } from "@/services/data/consensusView";
import { isSetupRequired } from "@/services/data/DataSource";
import type { ValueBet } from "@/types/value";

const HORIZONS = [
  { id: "24", label: "24 heures", hours: 24 },
  { id: "48", label: "48 heures", hours: 48 },
  { id: "168", label: "7 jours", hours: 168 },
] as const;
const MARKETS = [
  { id: "all", label: "Tous les marchés" },
  { id: "1x2", label: "Résultat (1X2)" },
  { id: "ou", label: "Plus / moins de buts" },
  { id: "btts", label: "Les deux équipes marquent" },
] as const;
const MIN_EV = [0.03, 0.05, 0.1] as const;

const pts = (x: number) => formatSigned(x * 100, 1, " pts");
const dayOf = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const matchesMarket = (b: ValueBet, m: (typeof MARKETS)[number]["id"]) =>
  m === "all" || (m === "1x2" && b.market === "FT_1X2") || (m === "ou" && b.market.startsWith("OU_")) || (m === "btts" && b.market === "BTTS");

function Flags({ bet }: { bet: ValueBet }) {
  if (!bet.flags.length) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {bet.flags.map((f) => (
        <Tooltip key={f} content={VALUE_FLAG_LABELS[f].long}>
          <Badge variant="warning" className="cursor-help whitespace-nowrap" tabIndex={0}>
            <TriangleAlert /> {VALUE_FLAG_LABELS[f].short}
          </Badge>
        </Tooltip>
      ))}
    </span>
  );
}

function Movement({ bet }: { bet: ValueBet }) {
  if (bet.firstOdds === bet.odds) return <span className="text-muted-foreground">depuis {formatRelative(bet.firstDetectedAt)}</span>;
  return (
    <span className={cn(bet.odds > bet.firstOdds ? "text-success" : "text-destructive")}>
      {formatOdds(bet.firstOdds)} → {formatOdds(bet.odds)}
    </span>
  );
}

function BetRow({ bet }: { bet: ValueBet }) {
  return (
    <tr className={cn("border-t align-top", bet.flags.length > 0 && "bg-warning/[0.03]")}>
      <td className="px-5 py-3">
        <p className="text-[12px] text-muted-foreground">
          <span className="tabular">{formatDateTime(bet.kickoff)}</span> · {bet.competition}
        </p>
        <p className="mt-0.5 font-medium">
          {bet.home} – {bet.away}
        </p>
        <div className="mt-1.5">
          <Flags bet={bet} />
        </div>
      </td>
      <td className="py-3 pr-3 font-medium">{bet.label}</td>
      <td className="py-3 pr-3 text-right">
        <p className="font-semibold tabular">{formatOdds(bet.odds)}</p>
        <p className="whitespace-nowrap text-[12px] text-muted-foreground">{bet.bookmaker}</p>
      </td>
      <td className="py-3 pr-3 text-right tabular">{formatPercent(bet.modelProbability, 1)}</td>
      <td className="py-3 pr-3 text-right tabular text-muted-foreground">
        {bet.marketProbability != null ? formatPercent(bet.marketProbability, 1) : "–"}
      </td>
      <td className="whitespace-nowrap py-3 pr-3 text-right tabular">{bet.edge != null ? pts(bet.edge) : "–"}</td>
      <td className="whitespace-nowrap py-3 pr-3 text-right font-semibold tabular text-success">{formatSigned(bet.expectedValue * 100, 1, " %")}</td>
      <td className="whitespace-nowrap py-3 pr-3 text-right text-[13px] tabular">
        <Movement bet={bet} />
      </td>
      <td className="py-3 pr-5 text-right">
        <Button asChild variant="ghost" size="icon" aria-label={`Analyse de ${bet.home} – ${bet.away}`} title="Analyse approfondie">
          <Link to={`/analyse?date=${dayOf(bet.kickoff)}&match=${encodeURIComponent(bet.matchId)}`}>
            <Microscope />
          </Link>
        </Button>
      </td>
    </tr>
  );
}

function BetCard({ bet }: { bet: ValueBet }) {
  return (
    <li className={cn("px-4 py-4", bet.flags.length > 0 && "bg-warning/[0.03]")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-[12px] text-muted-foreground">
            <span className="tabular">{formatDateTime(bet.kickoff)}</span> · {bet.competition}
          </p>
          <p className="mt-0.5 font-medium">
            {bet.home} – {bet.away}
          </p>
          <p className="mt-0.5 text-sm">{bet.label}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-lg font-semibold tabular text-success">{formatSigned(bet.expectedValue * 100, 1, " %")}</p>
          <p className="text-[12px] text-muted-foreground">espérance</p>
        </div>
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-2 text-[13px]">
        <div>
          <dt className="text-[11px] text-muted-foreground">Cote</dt>
          <dd className="font-semibold tabular">
            {formatOdds(bet.odds)} <span className="font-normal text-muted-foreground">{bet.bookmaker}</span>
          </dd>
        </div>
        <div>
          <dt className="text-[11px] text-muted-foreground">Moteur</dt>
          <dd className="tabular">{formatPercent(bet.modelProbability, 1)}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-muted-foreground">Marché</dt>
          <dd className="tabular">{bet.marketProbability != null ? formatPercent(bet.marketProbability, 1) : "–"}</dd>
        </div>
      </dl>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <Flags bet={bet} />
        <Link
          to={`/analyse?date=${dayOf(bet.kickoff)}&match=${encodeURIComponent(bet.matchId)}`}
          className="text-[13px] font-medium text-link underline underline-offset-4 hover:no-underline"
        >
          Analyse
        </Link>
      </div>
    </li>
  );
}

function PlanGate() {
  return (
    <Panel className="px-6 py-10">
      <EmptyState icon={Lock} title="Value Bets réservés aux offres Premium et Expert">
        La comparaison des probabilités du moteur avec les cotes sans marge, et les alertes associées, sont incluses à partir de l'offre Premium.{" "}
        <Link to="/abonnements" className="font-medium text-link underline underline-offset-4 hover:no-underline">
          Voir les offres
        </Link>
      </EmptyState>
    </Panel>
  );
}

function Method({ minEv, maxEdge, minQuality }: { minEv: number; maxEdge: number; minQuality: number }) {
  return (
    <Panel>
      <PanelHeader title="Comment lire ces signaux" />
      <div className="grid gap-4 border-t px-5 py-4 text-[13px] text-muted-foreground md:grid-cols-3">
        <p>
          <span className="font-medium text-foreground">Espérance estimée</span> : probabilité du moteur × meilleure cote observée − 1. Seules les
          sélections au-delà de {formatPercent(minEv, 0)} sont listées. C'est une estimation : elle n'existe que si le moteur a raison.
        </p>
        <p>
          <span className="font-medium text-foreground">Marché sans marge</span> : probabilité implicite des bookmakers, marge retirée, moyennée sur
          ceux qui cotent toutes les issues. L'écart en points compare le moteur à cette référence ; au-delà de {Math.round(maxEdge * 100)} points, le
          signal est marqué « écart inhabituel ».
        </p>
        <p>
          <span className="font-medium text-foreground">Avertissements</span> : données sous {minQuality} sur 100, incertitude élevée du moteur ou
          écart inhabituel. Aucun signal n'est un conseil de mise ; GermySoft-Predict ne place aucun pari. La justesse des signaux passés est mesurée
          dans le{" "}
          <Link to="/performance" className="text-link underline underline-offset-4 hover:no-underline">
            Performance Lab
          </Link>
          .
        </p>
      </div>
    </Panel>
  );
}

export default function ValueBets() {
  const source = useDataSource();
  const { session } = useAuth();
  const isDemo = source.kind === "demo";
  const locked = session?.mode === "live" && !hasConsensusAccess(session.user.role);
  const { data, isLoading, isError, error, refetch } = useValueBets(!locked);
  const [horizon, setHorizon] = useState<(typeof HORIZONS)[number]["id"]>("48");
  const [market, setMarket] = useState<(typeof MARKETS)[number]["id"]>("all");
  const [minEv, setMinEv] = useState<number>(MIN_EV[0]);
  const [hideFlagged, setHideFlagged] = useState(false);
  const [sort, setSort] = useState<"ev" | "kickoff">("ev");

  const board = data && !isSetupRequired(data) ? data : null;
  const bets = useMemo(() => {
    if (!board) return [];
    const limit = Date.now() + HORIZONS.find((h) => h.id === horizon)!.hours * 3600_000;
    return board.bets
      .filter(
        (b) => new Date(b.kickoff).getTime() <= limit && matchesMarket(b, market) && b.expectedValue >= minEv && (!hideFlagged || !b.flags.length),
      )
      .sort((a, b) => (sort === "ev" ? b.expectedValue - a.expectedValue : a.kickoff.localeCompare(b.kickoff)));
  }, [board, horizon, market, minEv, hideFlagged, sort]);
  const matchCount = new Set(bets.map((b) => b.matchId)).size;
  const flagged = bets.filter((b) => b.flags.length).length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Value Bets"
        demo={isDemo}
        description="Sélections dont la probabilité estimée par le moteur statistique dépasse celle qu'implique la meilleure cote observée. Une espérance positive n'est jamais un gain assuré."
      />
      {locked && <PlanGate />}
      {!locked && (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <label className="block">
              <span className="mb-1 block text-[12px] text-muted-foreground">Coup d'envoi dans</span>
              <Select value={horizon} onChange={(e) => setHorizon(e.target.value as typeof horizon)} aria-label="Horizon">
                {HORIZONS.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.label}
                  </option>
                ))}
              </Select>
            </label>
            <label className="block">
              <span className="mb-1 block text-[12px] text-muted-foreground">Marché</span>
              <Select value={market} onChange={(e) => setMarket(e.target.value as typeof market)} aria-label="Marché">
                {MARKETS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </Select>
            </label>
            <label className="block">
              <span className="mb-1 block text-[12px] text-muted-foreground">Espérance minimale</span>
              <Select value={minEv} onChange={(e) => setMinEv(Number(e.target.value))} aria-label="Espérance minimale">
                {MIN_EV.filter((v) => !board || v >= board.settings.valueMinEv).map((v) => (
                  <option key={v} value={v}>
                    {formatPercent(v, 0)}
                  </option>
                ))}
              </Select>
            </label>
            <label className="block">
              <span className="mb-1 block text-[12px] text-muted-foreground">Trier par</span>
              <Select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Tri">
                <option value="ev">Espérance</option>
                <option value="kickoff">Coup d'envoi</option>
              </Select>
            </label>
            <label className="flex h-9 cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-[hsl(var(--primary))]"
                checked={hideFlagged}
                onChange={(e) => setHideFlagged(e.target.checked)}
              />
              Masquer les signaux avec avertissement
            </label>
          </div>

          {isLoading && <Skeleton className="h-96" />}
          {isError && <ErrorState error={error} onRetry={() => refetch()} />}
          {data && isSetupRequired(data) && <SetupRequiredState setup={data} />}
          {board && (
            <Panel className="overflow-hidden">
              <PanelHeader
                title={`${bets.length} ${bets.length > 1 ? "signaux" : "signal"} sur ${matchCount} rencontre${matchCount > 1 ? "s" : ""}`}
                description={
                  board.fictional
                    ? "Démonstration : rencontres et cotes 1X2 fictives, calcul effectué par la même méthode que le serveur."
                    : `Recalculés à chaque exécution du moteur et à chaque relevé de cotes.${flagged ? ` ${flagged} avec avertissement.` : ""}`
                }
              />
              {bets.length === 0 ? (
                <div className="border-t">
                  <EmptyState icon={BadgePercent} title="Aucun value bet pour ces critères">
                    {board.bets.length
                      ? "Élargissez l'horizon, baissez l'espérance minimale ou affichez les signaux avec avertissement."
                      : "Il faut des rencontres à venir analysées par le moteur et des cotes relevées (The Odds API). Les marchés comparés : 1X2, plus/moins de buts, les deux équipes marquent."}
                  </EmptyState>
                </div>
              ) : (
                <>
                  <div tabIndex={0} className="hidden overflow-x-auto border-t lg:block">
                    <table className="w-full min-w-[980px] text-sm">
                      <thead>
                        <tr className="text-xs text-muted-foreground">
                          <th className="px-5 py-2 text-left font-normal">Rencontre</th>
                          <th className="py-2 pr-3 text-left font-normal">Sélection</th>
                          <th className="py-2 pr-3 text-right font-normal">Meilleure cote</th>
                          <th className="py-2 pr-3 text-right font-normal">Moteur</th>
                          <th className="py-2 pr-3 text-right font-normal">Marché</th>
                          <th className="py-2 pr-3 text-right font-normal">Écart</th>
                          <th className="py-2 pr-3 text-right font-normal">Espérance</th>
                          <th className="py-2 pr-3 text-right font-normal">Cote à la détection</th>
                          <th className="py-2 pr-5">
                            <span className="sr-only">Analyse</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {bets.map((b) => (
                          <BetRow key={b.id} bet={b} />
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <ul className="divide-y border-t lg:hidden" aria-label="Value bets">
                    {bets.map((b) => (
                      <BetCard key={b.id} bet={b} />
                    ))}
                  </ul>
                </>
              )}
              <p className="flex gap-2 border-t px-5 py-3 text-xs text-muted-foreground">
                <Info className="mt-0.5 size-3.5 shrink-0" />
                Les cotes changent : vérifiez-les chez le bookmaker. Les meilleures cotes viennent parfois de bookmakers différents. Parier comporte
                un risque de perte ; fixez-vous des limites (Profil › Jeu responsable).
              </p>
            </Panel>
          )}
          {board && (
            <Method minEv={board.settings.valueMinEv} maxEdge={board.settings.valueMaxEdge} minQuality={board.settings.valueMinDataQuality} />
          )}
          {board && !board.fictional && (
            <p className="text-[13px] text-muted-foreground">
              Alertes : suivez une rencontre, une équipe ou une compétition (étoile) pour être notifié des nouveaux value bets sans avertissement
              {board.settings.valueNotifyMinEv > board.settings.valueMinEv ? ` au-delà de ${formatPercent(board.settings.valueNotifyMinEv, 0)}` : ""}.
              Données affichées {formatTime(board.generatedAt)}.
            </p>
          )}
        </>
      )}
    </div>
  );
}
