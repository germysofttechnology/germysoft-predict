import { CheckCircle2, CircleSlash, Info, XCircle } from "lucide-react";
import type { ReactNode } from "react";
import { ProbabilityBar } from "@/components/brand/ProbabilityBar";
import { ErrorState } from "@/components/common/states";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useAutopsy } from "@/hooks/useData";
import { formatDateTime, formatDecimal, formatOdds, formatPercent, formatSigned } from "@/lib/format";
import { SURPRISE_LABELS, type Autopsy, type SurpriseLevel } from "@/lib/stats/autopsy";
import { SOURCE_LABELS } from "@/lib/stats/performance";
import { cn } from "@/lib/utils";
import { SELECTION_LABELS } from "@/types/domain";
import { STATUS_LABELS, type HistoryEntry, type PredictionKind, type PredictionStatus } from "@/types/history";

const LEVEL_VARIANT: Record<SurpriseLevel, "success" | "primary" | "warning" | "danger"> = {
  expected: "success",
  plausible: "primary",
  surprise: "warning",
  big_surprise: "danger",
};

export function StatusBadge({ status }: { status: PredictionStatus | string }) {
  const s = status as PredictionStatus;
  const variant = s === "won" ? "success" : s === "lost" ? "danger" : s === "pending" ? "primary" : "neutral";
  const Icon = s === "won" ? CheckCircle2 : s === "lost" ? XCircle : CircleSlash;
  return (
    <Badge variant={variant} className="whitespace-nowrap">
      {(s === "won" || s === "lost" || s === "void" || s === "unsettled") && <Icon className="size-3" aria-hidden />}
      {STATUS_LABELS[s] ?? status}
    </Badge>
  );
}

const pts = (x: number) => formatSigned(x * 100, 1, " pts");

function Cell({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="bg-panel px-4 py-3">
      <p className="text-[12px] text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-base font-semibold tabular">{value}</p>
      {hint && <p className="mt-0.5 text-[12px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t px-6 py-4">
      <h3 className="mb-3 text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function AutopsyBody({ entry, a }: { entry: HistoryEntry; a: Autopsy }) {
  const m = entry.match;
  const outcomeLabel = a.outcome ? SELECTION_LABELS[a.outcome] : null;
  const last = a.evolution?.last ?? null;
  return (
    <>
      <div className="border-b px-6 pb-5 pt-6">
        <p className="pr-8 text-[13px] text-muted-foreground">
          {m.competition.name} · {formatDateTime(m.kickoffAt)} · {SOURCE_LABELS[entry.kind]}
        </p>
        <DialogTitle className="mt-2 text-xl font-semibold tracking-tight sm:text-2xl">
          {m.homeTeam} <span className="font-normal text-muted-foreground">–</span> {m.awayTeam}
        </DialogTitle>
        <DialogDescription className="mt-1 text-[13px] text-muted-foreground">
          Prédiction enregistrée le {formatDateTime(entry.recordedAt)}, avant le coup d'envoi
          {entry.versions > 1 ? ` (${entry.versions} versions, la dernière fait foi)` : ""}. Elle n'a pas été modifiée depuis.
        </DialogDescription>
        {a.score && (
          <p
            className="mt-3 text-3xl font-semibold tabular tracking-tight"
            aria-label={`Score du temps réglementaire ${a.score.home} à ${a.score.away}`}
          >
            {a.score.home} <span className="text-muted-foreground">-</span> {a.score.away}
            {a.score.decidedIn && a.score.decidedIn !== "regular" && (
              <span className="ml-3 align-middle text-[13px] font-normal text-muted-foreground">
                à 90 minutes · score final {a.score.finalHome}-{a.score.finalAway}{" "}
                {a.score.decidedIn === "penalties" ? "(tirs au but)" : "(après prolongation)"}
              </span>
            )}
          </p>
        )}
      </div>

      {!a.available ? (
        <p className="flex items-start gap-2 px-6 py-6 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          {a.reason}
        </p>
      ) : (
        <>
          {a.verdict && last && (
            <section className="px-6 py-5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={LEVEL_VARIANT[a.verdict.level]}>{SURPRISE_LABELS[a.verdict.level]}</Badge>
                <p className="text-sm">
                  La prédiction donnait <span className="font-semibold tabular">{formatPercent(a.verdict.probability, 1)}</span> à l'issue réelle (
                  {outcomeLabel}).{" "}
                  {a.verdict.favoriteHit
                    ? "C'était l'issue la plus probable."
                    : `Issue la plus probable : ${SELECTION_LABELS[a.verdict.favorite.selection].toLowerCase()} (${formatPercent(a.verdict.favorite.probability, 1)}).`}
                </p>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="mb-1 text-[12px] text-muted-foreground">Prédiction (dernière version)</p>
                  <ProbabilityBar p={last} size="md" showLabels />
                </div>
                {a.market?.closing && (
                  <div>
                    <p className="mb-1 text-[12px] text-muted-foreground">Marché à la clôture, sans marge</p>
                    <ProbabilityBar p={a.market.closing} size="md" showLabels />
                  </div>
                )}
              </div>
            </section>
          )}

          {a.scores && (
            <div className="grid gap-px border-y bg-border sm:grid-cols-3">
              <Cell
                label="Log loss (cette rencontre)"
                value={formatDecimal(a.scores.logLoss, 3)}
                hint={a.scores.marketLogLoss != null ? `Marché à la clôture : ${formatDecimal(a.scores.marketLogLoss, 3)}` : "Pas de cote de clôture"}
              />
              <Cell
                label="Brier (cette rencontre)"
                value={formatDecimal(a.scores.brier, 3)}
                hint={a.scores.marketBrier != null ? `Marché à la clôture : ${formatDecimal(a.scores.marketBrier, 3)}` : undefined}
              />
              <Cell
                label="Plus proche que le marché ?"
                value={a.scores.closerThanMarket == null ? "–" : a.scores.closerThanMarket ? "Oui" : "Non"}
                hint="Sur une seule rencontre, cela ne mesure pas la qualité du modèle."
              />
            </div>
          )}

          {(a.goals || a.exactScore || a.evolution || a.market) && (
            <Section title="Ce que disaient les chiffres">
              <dl className="grid gap-x-6 gap-y-2 text-[13px] sm:grid-cols-2">
                {a.goals && (
                  <div>
                    <dt className="text-muted-foreground">Buts attendus par le modèle / marqués</dt>
                    <dd className="tabular">
                      {formatDecimal(a.goals.expected.home, 2)} – {formatDecimal(a.goals.expected.away, 2)} / {a.goals.actual.home} –{" "}
                      {a.goals.actual.away}
                    </dd>
                  </div>
                )}
                {a.exactScore && (
                  <div>
                    <dt className="text-muted-foreground">Score exact (temps réglementaire)</dt>
                    <dd className="tabular">
                      {a.exactScore.probability != null ? formatPercent(a.exactScore.probability, 1) : "non estimé"}
                      {a.exactScore.rank != null
                        ? ` · ${a.exactScore.rank === 1 ? "score le plus probable" : `${a.exactScore.rank}e score le plus probable`}`
                        : " · hors des scores les plus probables"}
                    </dd>
                  </div>
                )}
                {a.evolution && a.evolution.versions > 1 && (
                  <div>
                    <dt className="text-muted-foreground">Évolution avant le match (issue réelle)</dt>
                    <dd className="tabular">
                      {formatPercent(a.evolution.first[a.outcome!], 1)} → {formatPercent(a.evolution.last[a.outcome!], 1)} (
                      {pts(a.evolution.towardOutcome)})
                    </dd>
                  </div>
                )}
                {a.market && a.market.opening && a.market.closing && (
                  <div>
                    <dt className="text-muted-foreground">Marché, ouverture → clôture (issue réelle)</dt>
                    <dd className="tabular">
                      {formatPercent(a.market.opening[a.outcome!], 1)} → {formatPercent(a.market.closing[a.outcome!], 1)} (
                      {pts(a.market.towardOutcome ?? 0)})
                    </dd>
                  </div>
                )}
              </dl>
            </Section>
          )}

          {a.markets.length > 0 && (
            <Section title="Tous les marchés prédits">
              <ul className="divide-y rounded-md border text-[13px]">
                {a.markets.map((mk) => (
                  <li key={mk.market} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <span>
                      <span className="text-muted-foreground">{mk.label} : </span>
                      {mk.selectionLabel} <span className="tabular text-muted-foreground">({formatPercent(mk.probability, 1)})</span>
                    </span>
                    <span className="flex items-center gap-2">
                      {mk.closingOdds != null && (
                        <span className="text-[12px] tabular text-muted-foreground">clôture {formatOdds(mk.closingOdds)}</span>
                      )}
                      <StatusBadge status={mk.status} />
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[12px] text-muted-foreground">Pour chaque marché : l'issue jugée la plus probable et son règlement.</p>
            </Section>
          )}

          {a.ai.length > 0 && (
            <Section title="Agents IA (probabilité donnée à l'issue réelle)">
              <ul className="flex flex-wrap gap-2 text-[13px]">
                {a.ai.map((x) => (
                  <li key={x.source} className={cn("rounded-md border px-3 py-1.5", x.closest && "border-primary/50 bg-primary/5")}>
                    {SOURCE_LABELS[x.source] ?? x.source} <span className="font-semibold tabular">{formatPercent(x.probability, 1)}</span>
                    {x.closest && <span className="ml-1 text-[12px] text-muted-foreground">(la plus proche)</span>}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {a.valueBets.length > 0 && (
            <Section title="Value bets signalés sur cette rencontre">
              <ul className="space-y-1 text-[13px]">
                {a.valueBets.map((v) => (
                  <li key={v.label} className="flex items-center justify-between gap-2">
                    <span>
                      {v.label} <span className="tabular text-muted-foreground">à {formatOdds(v.firstOdds)} (première détection)</span>
                    </span>
                    <StatusBadge status={v.result ?? "pending"} />
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <Section title="Constats">
            <ul className="list-disc space-y-1.5 pl-5 text-[13px]">
              {a.lessons.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
            {(a.context.uncertaintyLevel || a.context.dataQuality != null) && (
              <p className="mt-3 text-[12px] text-muted-foreground">
                Au moment de la prédiction : incertitude {a.context.uncertaintyLevel ?? "non renseignée"}
                {a.context.dataQuality != null ? `, qualité des données ${a.context.dataQuality}/100` : ""}.
              </p>
            )}
            <p className="mt-2 text-[12px] text-muted-foreground">
              Faits tirés des données enregistrées ; aucune cause (blessure, tactique, arbitrage…) n'est supposée.
            </p>
          </Section>
        </>
      )}
    </>
  );
}

export function AutopsyDialog({ matchId, kind, onClose }: { matchId: string | null; kind: PredictionKind; onClose: () => void }) {
  const { data, isLoading, isError, error, refetch } = useAutopsy(matchId, kind);
  return (
    <Dialog open={matchId != null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        {isLoading && (
          <div className="space-y-3 p-6">
            <DialogTitle className="sr-only">Autopsie de la prédiction</DialogTitle>
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-40" />
          </div>
        )}
        {isError && (
          <div className="p-6">
            <DialogTitle className="sr-only">Autopsie de la prédiction</DialogTitle>
            <ErrorState error={error} onRetry={() => refetch()} />
          </div>
        )}
        {data === null && !isLoading && (
          <div className="p-6">
            <DialogTitle>Autopsie indisponible</DialogTitle>
            <DialogDescription className="mt-2 text-sm text-muted-foreground">
              Aucune prédiction enregistrée pour cette rencontre et cette source.
            </DialogDescription>
          </div>
        )}
        {data && <AutopsyBody entry={data.entry} a={data.autopsy} />}
      </DialogContent>
    </Dialog>
  );
}
