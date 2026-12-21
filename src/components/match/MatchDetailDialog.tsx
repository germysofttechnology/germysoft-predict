import { CircleCheck, CircleDashed, Clock, Microscope } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { UncertaintyBadge } from "@/components/engine/EngineBits";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ProbabilityBar, ProbabilityLegend } from "@/components/brand/ProbabilityBar";
import { DemoTag } from "@/components/common/Panel";
import { FollowButton } from "@/components/common/FollowButton";
import { Badge } from "@/components/ui/badge";
import { useDataSource } from "@/providers/DataSourceProvider";
import { BookmakerComparison } from "@/components/match/BookmakerComparison";
import { MatchNoteEditor } from "@/components/match/MatchNoteEditor";
import { formatDecimal, formatDateTime, formatOdds, formatPercent, formatRelative, formatSigned, formatTime } from "@/lib/format";
import { DATA_FIELD_LABELS, MODEL_LABELS, SELECTION_LABELS, type MatchInsight, type OneXTwo } from "@/types/domain";
import { cn } from "@/lib/utils";
import { MatchStatusBadge } from "./MatchStatusBadge";

function Row({ label, p, accent, note }: { label: string; p: OneXTwo; accent?: string; note?: string }) {
  return (
    <tr className="border-t">
      <td className="py-2.5 pr-3">
        <span className="flex items-center gap-2">
          {accent && <span className={cn("size-2 rounded-full", accent)} />}
          <span className="font-medium">{label}</span>
          {note && <span className="text-xs text-muted-foreground">{note}</span>}
        </span>
      </td>
      {(["home", "draw", "away"] as const).map((k) => (
        <td key={k} className="py-2.5 text-right tabular">
          {formatPercent(p[k], 1)}
        </td>
      ))}
    </tr>
  );
}

const MODEL_DOT: Record<string, string> = {
  openai: "bg-model-gpt",
  anthropic: "bg-model-claude",
  deepseek: "bg-model-deepseek",
  "germysoft-stats": "bg-model-stats",
};

export function MatchDetailDialog({ insight, onOpenChange }: { insight: MatchInsight | null; onOpenChange: (open: boolean) => void }) {
  const source = useDataSource();
  const navigate = useNavigate();
  const isDemo = source.kind === "demo";
  const openAnalysis = (i: MatchInsight) => {
    const d = new Date(i.match.kickoff);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    onOpenChange(false);
    navigate(`/analyse?date=${day}&match=${encodeURIComponent(i.match.id)}`);
  };
  return (
    <Dialog open={Boolean(insight)} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        {insight && (
          <div>
            <div className="border-b px-6 pb-5 pt-6">
              <div className="flex flex-wrap items-center gap-2 pr-8 text-[13px] text-muted-foreground">
                <span>{insight.competition.name}</span>
                <span aria-hidden>/</span>
                <span className="tabular">{formatDateTime(insight.match.kickoff)}</span>
                <MatchStatusBadge status={insight.match.status} />
                {isDemo && <DemoTag />}
              </div>
              <DialogTitle className="mt-2 text-xl font-semibold tracking-tight sm:text-2xl">
                {insight.match.home.name} <span className="font-normal text-muted-foreground">–</span> {insight.match.away.name}
              </DialogTitle>
              <DialogDescription className="sr-only">Détail des probabilités, cotes et qualité des données pour ce match.</DialogDescription>
              {insight.match.score && insight.match.score.home != null && (
                <p className="mt-2 text-3xl font-semibold tabular tracking-tight">
                  {insight.match.score.home} <span className="text-muted-foreground">-</span> {insight.match.score.away}
                </p>
              )}
              {insight.stats ? (
                <div className="mt-5">
                  <ProbabilityBar p={insight.stats.probabilities} size="lg" showLabels />
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                    <ProbabilityLegend />
                    {insight.engine?.uncertainty && <UncertaintyBadge level={insight.engine.uncertainty.level} />}
                  </div>
                </div>
              ) : (
                <>
                  <p className="mt-4 rounded-md border border-dashed px-3 py-2.5 text-sm text-muted-foreground">
                    {insight.statsNote ??
                      `Données insuffisantes (qualité ${insight.match.dataQuality.score}/100) : aucune probabilité n'est publiée pour ce match.`}
                  </p>
                  {insight.marketProbabilities && (
                    <div className="mt-4">
                      <p className="mb-2 text-xs text-muted-foreground">Probabilités implicites du marché (marge du bookmaker retirée)</p>
                      <ProbabilityBar p={insight.marketProbabilities} size="md" showLabels className="opacity-80" />
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="grid gap-6 px-6 py-5 md:grid-cols-[1.4fr_1fr]">
              <div>
                <h3 className="text-sm font-semibold">Estimations 1X2 par source</h3>
                <table className="mt-2 w-full text-sm">
                  <thead>
                    <tr className="text-xs text-muted-foreground">
                      <th className="pb-2 text-left font-normal">Source</th>
                      <th className="pb-2 text-right font-normal">Dom.</th>
                      <th className="pb-2 text-right font-normal">Nul</th>
                      <th className="pb-2 text-right font-normal">Ext.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {insight.stats && (
                      <Row label="Modèle statistique" note="ensemble calibré" p={insight.stats.probabilities} accent={MODEL_DOT["germysoft-stats"]} />
                    )}
                    {insight.aiEstimates.map((e) => (
                      <Row
                        key={e.source}
                        label={MODEL_LABELS[e.source]}
                        note={isDemo ? "fictif" : e.modelVersion}
                        p={e.probabilities}
                        accent={MODEL_DOT[e.source]}
                      />
                    ))}
                    {insight.marketProbabilities && <Row label="Marché sans marge" p={insight.marketProbabilities} accent="bg-foreground/30" />}
                  </tbody>
                </table>
                {insight.aiEstimates.length === 0 && insight.stats && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Aucune analyse IA pour cette rencontre (réservées aux offres Starter et supérieures) : voir la page Prédictions IA.
                  </p>
                )}

                {insight.consensus && (
                  <div className="mt-5 rounded-lg border bg-panel-raised p-4">
                    <p className="text-xs text-muted-foreground">Consensus pondéré</p>
                    <p className="mt-1 text-sm">
                      <span className="font-semibold">{SELECTION_LABELS[insight.consensus.selection]}</span> à{" "}
                      <span className="font-semibold tabular">{formatPercent(insight.consensus.probability, 1)}</span>
                      <span className="text-muted-foreground">
                        {" "}
                        (médiane {formatPercent(insight.consensus.median, 1)}, écart {formatDecimal(insight.consensus.spread * 100)} pts, désaccord{" "}
                        {insight.consensus.disagreementLevel})
                      </span>
                    </p>
                  </div>
                )}
              </div>

              <div className="space-y-5">
                {insight.stats && (
                  <div>
                    <h3 className="text-sm font-semibold">Autres marchés</h3>
                    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                      <dt className="text-muted-foreground">Over 2,5</dt>
                      <dd className="text-right tabular">{formatPercent(insight.stats.over25, 1)}</dd>
                      <dt className="text-muted-foreground">BTTS oui</dt>
                      <dd className="text-right tabular">{formatPercent(insight.stats.bttsYes, 1)}</dd>
                      <dt className="text-muted-foreground">Buts attendus</dt>
                      <dd className="text-right tabular">
                        {formatDecimal(insight.stats.expectedGoals.home, 2)} – {formatDecimal(insight.stats.expectedGoals.away, 2)}
                      </dd>
                      <dt className="text-muted-foreground">Score le plus probable</dt>
                      <dd className="text-right tabular">
                        {insight.stats.topScore.home}-{insight.stats.topScore.away} ({formatPercent(insight.stats.topScore.p, 1)})
                      </dd>
                    </dl>
                  </div>
                )}

                <div>
                  <h3 className="text-sm font-semibold">Cotes</h3>
                  {insight.odds ? (
                    <>
                      <div className="mt-2 grid grid-cols-3 gap-2">
                        {(["home", "draw", "away"] as const).map((k) => (
                          <div key={k} className="rounded-md border bg-panel-raised px-2 py-2 text-center">
                            <p className="text-[11px] text-muted-foreground">{k === "home" ? "1" : k === "draw" ? "X" : "2"}</p>
                            <p className="font-semibold tabular">{formatOdds(insight.odds![k])}</p>
                          </div>
                        ))}
                      </div>
                      <p className="mt-2 text-xs text-muted-foreground">
                        {insight.odds.bookmaker}, marge {formatPercent(insight.bookmakerMargin ?? 0, 1)}, relevé{" "}
                        {formatRelative(insight.odds.observedAt)}
                      </p>
                    </>
                  ) : (
                    <p className="mt-2 text-sm text-muted-foreground">Aucune cote disponible pour ce match.</p>
                  )}
                  <BookmakerComparison books={insight.bookOdds} />
                </div>

                {insight.bestValue && (
                  <div className="rounded-lg border border-success/30 bg-success/[0.06] p-4 text-sm">
                    <p className="font-medium text-success">Écart favorable détecté</p>
                    <p className="mt-1 text-muted-foreground">
                      {SELECTION_LABELS[insight.bestValue.selection]} : cote {formatOdds(insight.bestValue.odds)}, marché{" "}
                      {formatPercent(insight.bestValue.marketProbability, 1)}, modèle {formatPercent(insight.bestValue.modelProbability, 1)}.
                    </p>
                    <p className="mt-1 tabular">
                      EV estimée = {formatPercent(insight.bestValue.modelProbability, 1)} × {formatOdds(insight.bestValue.odds)} − 1 ={" "}
                      <span className="whitespace-nowrap font-semibold text-success">
                        {formatSigned(insight.bestValue.expectedValue * 100, 1, " %")}
                      </span>
                    </p>
                    <p className="mt-2 text-xs text-muted-foreground">Une EV positive reste une estimation incertaine : ce pari peut perdre.</p>
                  </div>
                )}
              </div>
            </div>

            <div className="border-t px-6 py-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Qualité des données</h3>
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Clock className="size-3.5" /> Synchronisé à {formatTime(insight.match.dataQuality.lastSyncAt)}
                </span>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {insight.match.dataQuality.available.map((f) => (
                  <Badge key={f} variant="success">
                    <CircleCheck /> {DATA_FIELD_LABELS[f]}
                  </Badge>
                ))}
                {insight.match.dataQuality.missing.map((f) => (
                  <Badge key={f} variant="neutral">
                    <CircleDashed /> {DATA_FIELD_LABELS[f]}
                  </Badge>
                ))}
              </div>
              <p className="mt-3 text-xs text-muted-foreground">
                Score {insight.match.dataQuality.score}/100. Les statistiques non fournies par la source ne sont jamais complétées artificiellement.
              </p>
            </div>

            <MatchNoteEditor matchId={insight.match.id} />

            <div className="flex flex-wrap items-center gap-2 border-t px-6 py-4">
              <p className="mr-auto basis-full text-[13px] text-muted-foreground sm:basis-auto">
                Suivre une rencontre ou une équipe active ses notifications (coup d'envoi, buts, score final, cotes).
              </p>
              <FollowButton type="match" id={insight.match.id} label={`${insight.match.home.name} – ${insight.match.away.name}`} />
              <FollowButton type="team" id={insight.match.home.id} label={insight.match.home.name} />
              <FollowButton type="team" id={insight.match.away.id} label={insight.match.away.name} />
            </div>

            {insight.engine && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t px-6 py-4">
                <p className="text-sm text-muted-foreground">Marchés, matrice des scores, simulations et comparaison des modèles.</p>
                <Button variant="secondary" size="sm" onClick={() => openAnalysis(insight)}>
                  <Microscope /> Ouvrir l'analyse approfondie
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
