import { CircleSlash, Info, Scale, TriangleAlert } from "lucide-react";
import { AI_DOT } from "@/components/ai/AiPanels";
import { ProbabilityBar } from "@/components/brand/ProbabilityBar";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { EmptyState } from "@/components/common/states";
import { Badge } from "@/components/ui/badge";
import { formatDateTime, formatDecimal, formatPercent, formatRelative, formatSigned } from "@/lib/format";
import { consensusWeights } from "@/lib/stats/consensus";
import { cn } from "@/lib/utils";
import type { ConsensusMethod } from "@/services/data/consensusView";
import { CONSENSUS_SOURCES, type ConsensusResult, type ConsensusSettings, type ConsensusWeight } from "@/types/consensus";
import { type MatchInsight, MODEL_LABELS, type ModelSource, SELECTION_LABELS, type Selection1X2 } from "@/types/domain";

const SELECTIONS: Selection1X2[] = ["home", "draw", "away"];
const SHORT: Record<Selection1X2, string> = { home: "Dom.", draw: "Nul", away: "Ext." };
const pct = (v: number | null | undefined, d = 0) => (v == null ? "–" : formatPercent(v, d));

export const LEVEL_VARIANT = { faible: "neutral", modéré: "primary", élevé: "warning" } as const;
export const CONFIDENCE_VARIANT = { faible: "warning", modérée: "primary", élevée: "success" } as const;

const BASIS_LABELS: Record<ConsensusWeight["basis"], string> = {
  référence: "Référence",
  égal: "Poids égal",
  performance: "Performance",
};

/** Comment les poids sont fixés : performance mesurée de chaque source, appariée au moteur. */
export function ConsensusMethodPanel({ method, isDemo }: { method: ConsensusMethod; isDemo: boolean }) {
  const s = method.settings;
  const basis = method.performance
    .filter((p) => p.source !== "consensus")
    .map((p) => ({ source: p.source as ModelSource, nPaired: p.nPaired, deltaLogLoss: p.deltaLogLoss }));
  const weights = consensusWeights(CONSENSUS_SOURCES, basis, s);
  const anyPerformance = weights.some((w) => w.basis === "performance");
  const control = method.performance.find((p) => p.source === "consensus");

  return (
    <Panel>
      <PanelHeader
        title="Méthode et poids"
        description={
          anyPerformance
            ? "Les poids reflètent la performance mesurée sur des rencontres réglées, comparée au moteur statistique sur les mêmes rencontres."
            : `Poids égaux pour l'instant : une IA ne gagne ou ne perd du poids qu'après ${s.minPairedMatches} rencontres réglées analysées en même temps que le moteur.`
        }
      />
      <div tabIndex={0} className="overflow-x-auto border-t">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th className="px-5 py-2 text-left font-normal">Source</th>
              <th className="py-2 text-right font-normal">Rencontres réglées</th>
              <th className="py-2 text-right font-normal">Log loss</th>
              <th className="py-2 text-right font-normal">Brier</th>
              <th className="whitespace-nowrap py-2 text-right font-normal">Écart au moteur</th>
              <th className="whitespace-nowrap py-2 text-right font-normal">Poids (4 sources)</th>
              <th className="px-5 py-2 text-left font-normal">Base</th>
            </tr>
          </thead>
          <tbody>
            {weights.map((w) => {
              const p = method.performance.find((x) => x.source === w.source)!;
              return (
                <tr key={w.source} className="border-t">
                  <td className="px-5 py-2.5">
                    <span className="flex items-center gap-2 font-medium">
                      <span aria-hidden className={cn("size-2 rounded-full", AI_DOT[w.source])} />
                      {MODEL_LABELS[w.source]}
                    </span>
                  </td>
                  <td className="py-2.5 text-right tabular">{p.nSettled}</td>
                  <td className="py-2.5 text-right tabular">{p.logLoss == null ? "–" : formatDecimal(p.logLoss, 3)}</td>
                  <td className="py-2.5 text-right tabular">{p.brier == null ? "–" : formatDecimal(p.brier, 3)}</td>
                  <td className="whitespace-nowrap py-2.5 text-right tabular">
                    {w.source === "germysoft-stats" ? "réf." : p.deltaLogLoss == null ? "–" : `${formatSigned(p.deltaLogLoss, 3)} (${p.nPaired})`}
                  </td>
                  <td className="py-2.5 text-right font-medium tabular">{formatPercent(w.weight, 0)}</td>
                  <td className="px-5 py-2.5 text-muted-foreground">{BASIS_LABELS[w.basis]}</td>
                </tr>
              );
            })}
            {control && (
              <tr className="border-t text-muted-foreground">
                <td className="px-5 py-2.5">Consensus (contrôle)</td>
                <td className="py-2.5 text-right tabular">{control.nSettled}</td>
                <td className="py-2.5 text-right tabular">{control.logLoss == null ? "–" : formatDecimal(control.logLoss, 3)}</td>
                <td className="py-2.5 text-right tabular">{control.brier == null ? "–" : formatDecimal(control.brier, 3)}</td>
                <td className="py-2.5 text-right tabular">
                  {control.deltaLogLoss == null ? "–" : `${formatSigned(control.deltaLogLoss, 3)} (${control.nPaired})`}
                </td>
                <td className="py-2.5 text-right">–</td>
                <td className="px-5 py-2.5" />
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="border-t px-5 py-3 text-[12px] leading-relaxed text-muted-foreground">
        Écart au moteur : log loss de la source moins celle du moteur sur les mêmes rencontres (négatif = meilleure), suivi du nombre de rencontres.
        Poids ∝ exp(−écart rétréci / {formatDecimal(s.tau, 2)}), écart rétréci de n/(n + {s.priorStrength}), plancher de{" "}
        {formatPercent(s.floorWeight, 0)}, fenêtre de {s.windowDays} jours.{" "}
        {isDemo
          ? "Démonstration : aucune rencontre réglée n'est analysée par les IA, d'où des poids égaux."
          : control?.nSettled
            ? `Mesuré ${control.computedAt ? formatRelative(control.computedAt) : ""}.`
            : "Aucune rencontre réglée avec des analyses IA pour l'instant : rien n'est extrapolé."}
      </p>
    </Panel>
  );
}

function DivergenceList({ detail, settings }: { detail: ConsensusResult; settings: ConsensusSettings }) {
  if (!detail.divergences.length)
    return (
      <p className="px-5 py-4 text-[13px] text-muted-foreground">
        Aucune source ne s'écarte du consensus de {settings.divergencePoints} points ou plus sur une issue.
      </p>
    );
  return (
    <ul className="divide-y">
      {detail.divergences.map((d) => (
        <li key={d.source} className="px-5 py-3.5 text-[13px]">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span aria-hidden className={cn("size-2 rounded-full", AI_DOT[d.source])} />
            <span className="font-medium">{MODEL_LABELS[d.source]}</span>
            <span>
              donne {SELECTION_LABELS[d.selection].toLowerCase()} à <span className="font-medium tabular">{pct(d.sourceProbability, 1)}</span>, contre{" "}
              <span className="tabular">{pct(d.consensusProbability, 1)}</span> pour le consensus
            </span>
            <Badge variant="warning" className="whitespace-nowrap">
              {formatSigned(d.diffPoints, 1)} pts
            </Badge>
          </p>
          {d.source === "germysoft-stats" ? (
            <p className="mt-1.5 text-muted-foreground">Estimation du moteur statistique, validée hors échantillon sur l'historique des résultats.</p>
          ) : d.factors.length ? (
            <ul className="mt-1.5 space-y-1 text-muted-foreground">
              {d.factors.map((f) => (
                <li key={f} className="flex gap-2">
                  <span aria-hidden className="mt-[7px] size-1 shrink-0 rounded-full bg-muted-foreground" />
                  <span>{f}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1.5 text-muted-foreground">Aucun facteur fourni par cette source pour expliquer l'écart.</p>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Détail du consensus d'une rencontre : sources et poids, dispersion, divergences, marché. */
export function ConsensusDetailView({
  detail,
  settings,
  isDemo,
}: {
  insight?: MatchInsight;
  detail: ConsensusResult | null | undefined;
  settings: ConsensusSettings;
  isDemo: boolean;
}) {
  if (!detail)
    return (
      <Panel>
        <EmptyState icon={Scale} title="Pas encore de consensus">
          Le consensus est calculé dès que le moteur statistique a publié une estimation et qu'au moins une IA a analysé la rencontre. Lancez une
          analyse depuis la page Prédictions IA.
        </EmptyState>
      </Panel>
    );
  if (detail.status === "insufficient" || !detail.probabilities)
    return (
      <Panel>
        <EmptyState icon={CircleSlash} title="Consensus non publié">
          {detail.reason}
        </EmptyState>
      </Panel>
    );

  const p = detail.probabilities;
  const weightOf = (s: ModelSource) => detail.weights.find((w) => w.source === s)?.weight ?? 0;

  return (
    <div className="min-w-0 space-y-5">
      <Panel className="px-5 py-5">
        <div className="flex flex-wrap items-center gap-2">
          {detail.disagreementLevel && (
            <Badge variant={LEVEL_VARIANT[detail.disagreementLevel]} className="whitespace-nowrap">
              Désaccord {detail.disagreementLevel} · {formatDecimal(detail.disagreementIndex ?? 0, 1)} pts
            </Badge>
          )}
          {detail.confidence && (
            <Badge variant={CONFIDENCE_VARIANT[detail.confidence]} className="whitespace-nowrap">
              Confiance {detail.confidence}
            </Badge>
          )}
          <span className="text-[13px] text-muted-foreground">
            {detail.sources.length} sources ·{" "}
            {isDemo ? "exemple de démonstration" : detail.createdAt ? `calculé ${formatRelative(detail.createdAt)}` : ""}
          </span>
        </div>
        <div className="mt-4">
          <ProbabilityBar p={p} showLabels />
        </div>
        <p className="mt-3 text-sm">
          Issue la plus probable selon le consensus : <span className="font-semibold">{SELECTION_LABELS[detail.favorite ?? "home"]}</span> à{" "}
          <span className="font-semibold tabular">{pct(p[detail.favorite ?? "home"], 1)}</span>.
          {detail.over25 != null && <span className="text-muted-foreground"> Plus de 2,5 buts : {pct(detail.over25)}.</span>}
          {detail.bttsYes != null && <span className="text-muted-foreground"> Les deux équipes marquent : {pct(detail.bttsYes)}.</span>}
        </p>
        {detail.engineUncertainty && (
          <p className="mt-1 text-[13px] text-muted-foreground">Incertitude du moteur statistique : {detail.engineUncertainty}.</p>
        )}
      </Panel>

      <Panel>
        <PanelHeader title="Sources et poids" description="Estimation de chaque source au moment du calcul et poids retenu pour cette rencontre." />
        <div tabIndex={0} className="overflow-x-auto border-t">
          <table className="w-full min-w-[620px] text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th className="px-5 py-2 text-left font-normal">Source</th>
                <th className="py-2 text-right font-normal">Poids</th>
                {SELECTIONS.map((s) => (
                  <th key={s} className="py-2 text-right font-normal">
                    {SHORT[s]}
                  </th>
                ))}
                <th className="px-5 py-2 text-right font-normal">Estimée</th>
              </tr>
            </thead>
            <tbody>
              {detail.inputs.map((i) => (
                <tr key={i.source} className="border-t">
                  <td className="px-5 py-2.5">
                    <span className="flex items-center gap-2">
                      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", AI_DOT[i.source])} />
                      <span className="font-medium">{MODEL_LABELS[i.source]}</span>
                      {i.model && <span className="truncate font-mono text-[11px] text-muted-foreground">{i.model}</span>}
                    </span>
                  </td>
                  <td className="py-2.5 text-right font-medium tabular">{formatPercent(weightOf(i.source), 0)}</td>
                  {SELECTIONS.map((s) => (
                    <td key={s} className="whitespace-nowrap py-2.5 text-right tabular">
                      {pct(i.probabilities[s])}
                    </td>
                  ))}
                  <td className="whitespace-nowrap px-5 py-2.5 text-right text-xs text-muted-foreground">
                    {isDemo || !i.at ? "–" : formatDateTime(i.at)}
                  </td>
                </tr>
              ))}
              <tr className="border-t bg-muted/30 font-medium">
                <td className="px-5 py-2.5">Consensus pondéré</td>
                <td className="py-2.5 text-right tabular">100 %</td>
                {SELECTIONS.map((s) => (
                  <td key={s} className="whitespace-nowrap py-2.5 text-right tabular">
                    {pct(p[s], 1)}
                  </td>
                ))}
                <td className="px-5 py-2.5" />
              </tr>
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="grid gap-5 xl:grid-cols-2 [&>*]:min-w-0">
        <Panel>
          <PanelHeader title="Dispersion" description="Médiane, écart entre la plus haute et la plus basse estimation, et écart-type, par issue." />
          <div tabIndex={0} className="overflow-x-auto border-t">
            <table className="w-full min-w-[460px] text-sm">
              <thead>
                <tr className="whitespace-nowrap text-xs text-muted-foreground">
                  <th className="px-5 py-2 text-left font-normal">Issue</th>
                  <th className="px-2 py-2 text-right font-normal">Consensus</th>
                  <th className="px-2 py-2 text-right font-normal">Médiane</th>
                  <th className="px-2 py-2 text-right font-normal">Écart</th>
                  <th className="px-5 py-2 text-right font-normal">Écart-type</th>
                </tr>
              </thead>
              <tbody>
                {SELECTIONS.map((s) => (
                  <tr key={s} className="border-t">
                    <td className="whitespace-nowrap px-5 py-2.5">{SELECTION_LABELS[s]}</td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-right tabular">{pct(p[s], 1)}</td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-right tabular">{pct(detail.median?.[s], 1)}</td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-right tabular">
                      {detail.spread ? `${formatDecimal(detail.spread[s] * 100, 1)} pts` : "–"}
                    </td>
                    <td className="whitespace-nowrap px-5 py-2.5 text-right tabular">
                      {detail.sd ? `${formatDecimal(detail.sd[s] * 100, 1)} pts` : "–"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            title="Comparaison au marché"
            description="Probabilités sans marge, moyennées sur les bookmakers qui cotent les trois issues."
          />
          {detail.market ? (
            <div tabIndex={0} className="overflow-x-auto border-t">
              <table className="w-full min-w-[400px] text-sm">
                <thead>
                  <tr className="whitespace-nowrap text-xs text-muted-foreground">
                    <th className="px-5 py-2 text-left font-normal">Issue</th>
                    <th className="px-2 py-2 text-right font-normal">Consensus</th>
                    <th className="px-2 py-2 text-right font-normal">Marché</th>
                    <th className="px-5 py-2 text-right font-normal">Écart</th>
                  </tr>
                </thead>
                <tbody>
                  {SELECTIONS.map((s) => (
                    <tr key={s} className="border-t">
                      <td className="whitespace-nowrap px-5 py-2.5">{SELECTION_LABELS[s]}</td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right tabular">{pct(p[s], 1)}</td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right tabular">{pct(detail.market!.probabilities[s], 1)}</td>
                      <td className="whitespace-nowrap px-5 py-2.5 text-right tabular">{formatSigned(detail.market!.diffPoints[s], 1)} pts</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="border-t px-5 py-4 text-[13px] text-muted-foreground">Aucun bookmaker ne cote les trois issues de cette rencontre.</p>
          )}
          <p className="border-t px-5 py-3 text-[12px] text-muted-foreground">
            Un écart avec le marché n'est pas une opportunité garantie : le marché intègre aussi des informations absentes des modèles.
          </p>
        </Panel>
      </div>

      <Panel>
        <PanelHeader
          title="Divergences"
          description={`Sources qui s'écartent du consensus d'au moins ${settings.divergencePoints} points sur une issue, avec les facteurs qu'elles avancent.`}
        />
        <div className="border-t">
          <DivergenceList detail={detail} settings={settings} />
        </div>
      </Panel>

      <p className="flex gap-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" />
        Moyenne pondérée, pas un vote majoritaire. Un accord entre modèles n'est pas une preuve de fiabilité : ils peuvent partager les mêmes angles
        morts. Aucun résultat n'est certain et le consensus ne constitue pas un conseil de mise.
      </p>
    </div>
  );
}

export function DisagreementDot({ detail }: { detail: ConsensusResult | null | undefined }) {
  if (!detail || detail.status !== "published") return <span aria-hidden className="size-2 rounded-full bg-border" />;
  return (
    <span
      aria-hidden
      className={cn(
        "size-2 rounded-full",
        detail.disagreementLevel === "élevé" ? "bg-warning" : detail.disagreementLevel === "modéré" ? "bg-primary" : "bg-success",
      )}
    />
  );
}

export function DivergenceHint({ detail }: { detail: ConsensusResult }) {
  if (!detail.divergences.length) return null;
  return (
    <span className="flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] text-warning">
      <TriangleAlert className="size-3" /> {detail.divergences.length} divergence{detail.divergences.length > 1 ? "s" : ""}
    </span>
  );
}
