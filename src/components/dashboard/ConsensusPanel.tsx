import type { MatchInsight, ModelSource } from "@/types/domain";
import { MODEL_LABELS, SELECTION_LABELS } from "@/types/domain";
import { Link } from "react-router-dom";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { Badge } from "@/components/ui/badge";
import { formatDecimal, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";

const DOT: Record<ModelSource, string> = {
  openai: "bg-model-gpt",
  anthropic: "bg-model-claude",
  deepseek: "bg-model-deepseek",
  "germysoft-stats": "bg-model-stats",
};

const WINDOW = 0.15; // ± 15 points autour du consensus, identique pour chaque ligne

/**
 * Nuage de points : position de chaque modèle autour du consensus pondéré.
 * La fenêtre est identique pour chaque ligne, les écarts sont donc comparables.
 */
export function ConsensusPanel({
  insights,
  onSelect,
  isDemo,
  locked = false,
}: {
  insights: MatchInsight[];
  onSelect: (i: MatchInsight) => void;
  isDemo: boolean;
  /** Offre sans consensus (Free, Starter) */
  locked?: boolean;
}) {
  const rows = insights
    .filter((i) => i.consensus && i.match.status === "scheduled")
    .sort((a, b) => b.consensus!.disagreementIndex - a.consensus!.disagreementIndex)
    .slice(0, 5);

  return (
    <Panel>
      <PanelHeader
        title="Consensus entre les modèles"
        description={
          isDemo
            ? "Matchs où les modèles divergent le plus. Valeurs IA fictives : aucun fournisseur n'est appelé en démo."
            : "Matchs où les modèles divergent le plus."
        }
        action={
          <div className="hidden flex-wrap justify-end gap-x-3 gap-y-1 text-[12px] text-muted-foreground md:flex">
            {(Object.keys(DOT) as ModelSource[]).map((m) => (
              <span key={m} className="flex items-center gap-1.5">
                <span className={cn("size-2 rounded-full", DOT[m])} />
                {MODEL_LABELS[m]}
              </span>
            ))}
          </div>
        }
      />
      {rows.length ? (
        <ul className="divide-y border-t">
          {rows.map((ins) => {
            const c = ins.consensus!;
            // Estimations retenues par le calcul du consensus (mêmes horodatages que le consensus affiché)
            const estimates = ins.consensusDetail?.inputs.length
              ? ins.consensusDetail.inputs.map((e) => ({ source: e.source, p: e.probabilities[c.selection] }))
              : [
                  ...(ins.stats ? [{ source: "germysoft-stats" as ModelSource, p: ins.stats.probabilities[c.selection] }] : []),
                  ...ins.aiEstimates.map((e) => ({ source: e.source, p: e.probabilities[c.selection] })),
                ];
            const lo = c.probability - WINDOW;
            const pos = (p: number) => `${Math.min(100, Math.max(0, ((p - lo) / (2 * WINDOW)) * 100))}%`;
            return (
              <li key={ins.match.id}>
                <button
                  type="button"
                  onClick={() => onSelect(ins)}
                  className="grid w-full gap-x-5 gap-y-2 px-5 py-3.5 text-left transition-colors hover:bg-muted/40 md:grid-cols-[minmax(0,220px)_1fr_auto]"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {ins.match.home.name} – {ins.match.away.name}
                    </p>
                    <p className="text-[12px] text-muted-foreground">{SELECTION_LABELS[c.selection]}</p>
                  </div>
                  <div
                    className="relative h-8 self-center"
                    aria-label={estimates.map((e) => `${MODEL_LABELS[e.source]} ${formatPercent(e.p, 1)}`).join(", ")}
                  >
                    <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-border" />
                    <div
                      className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-primary/15"
                      style={{
                        left: pos(Math.min(...estimates.map((e) => e.p))),
                        right: `calc(100% - ${pos(Math.max(...estimates.map((e) => e.p)))})`,
                      }}
                    />
                    <div
                      className="absolute inset-y-0 w-[2px] -translate-x-1/2 rounded-full bg-foreground/70"
                      style={{ left: "50%" }}
                      title="Consensus pondéré"
                    />
                    {estimates.map((e) => (
                      <span
                        key={e.source}
                        className={cn("absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-panel", DOT[e.source])}
                        style={{ left: pos(e.p) }}
                        title={`${MODEL_LABELS[e.source]} : ${formatPercent(e.p, 1)}`}
                      />
                    ))}
                    <span className="absolute -bottom-1 left-0 text-[10px] tabular text-muted-foreground">{formatPercent(Math.max(0, lo))}</span>
                    <span className="absolute -bottom-1 right-0 text-[10px] tabular text-muted-foreground">
                      {formatPercent(c.probability + WINDOW)}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 md:flex-col md:items-end md:gap-1">
                    <span className="text-sm font-semibold tabular">{formatPercent(c.probability, 1)}</span>
                    <Badge variant={c.disagreementLevel === "élevé" ? "warning" : c.disagreementLevel === "modéré" ? "primary" : "neutral"}>
                      écart {formatDecimal(c.spread * 100)} pts
                    </Badge>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      ) : locked ? (
        <p className="border-t px-5 py-8 text-sm text-muted-foreground">
          Le consensus des modèles est inclus à partir de l'offre Premium.{" "}
          <Link to="/abonnements" className="font-medium text-link underline underline-offset-4 hover:no-underline">
            Voir les offres
          </Link>
        </p>
      ) : (
        <p className="border-t px-5 py-8 text-sm text-muted-foreground">
          Le consensus apparaîtra dès que le moteur statistique et au moins une IA auront analysé un match à venir.
        </p>
      )}
      <p className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t px-5 py-3 text-[12px] text-muted-foreground">
        <span>
          Moyenne pondérée selon la performance mesurée sur des rencontres réglées (poids égaux tant que l'historique est trop court). Un accord entre
          modèles n'est pas une preuve de fiabilité.
        </span>
        {!locked && (
          <Link to="/consensus" className="shrink-0 font-medium text-link underline underline-offset-4 hover:no-underline">
            Détail du consensus
          </Link>
        )}
      </p>
    </Panel>
  );
}
