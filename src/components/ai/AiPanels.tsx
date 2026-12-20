import { CircleAlert, CircleCheck, CircleDashed, Clock, TriangleAlert } from "lucide-react";
import { ProbabilityBar } from "@/components/brand/ProbabilityBar";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { Badge } from "@/components/ui/badge";
import { formatDateTime, formatDecimal, formatPercent, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import { maxDeviation } from "@/services/data/aiView";
import {
  AI_PROVIDER_LABELS,
  AI_PROVIDER_ORDER,
  type AiConfidence,
  type AiProvider,
  CONFIDENCE_LABELS,
  type MatchAiAnalyses,
  type ProviderAnalysisSlot,
} from "@/types/ai";
import type { MatchInsight, OneXTwo } from "@/types/domain";

export const AI_DOT: Record<AiProvider | "germysoft-stats" | "market", string> = {
  openai: "bg-model-gpt",
  anthropic: "bg-model-claude",
  deepseek: "bg-model-deepseek",
  "germysoft-stats": "bg-model-stats",
  market: "bg-foreground/30",
};

/** Écart (en points) au-delà duquel une estimation IA est signalée comme divergente du moteur. */
export const DIVERGENCE_POINTS = 10;

const CONFIDENCE_VARIANT: Record<AiConfidence, "neutral" | "primary" | "success"> = { low: "neutral", medium: "primary", high: "success" };

const pct = (v: number | null | undefined) => (v == null ? "–" : formatPercent(v, 0));

interface ComparisonRow {
  key: string;
  label: string;
  note: string;
  dot: string;
  p: OneXTwo | null;
  over25: number | null;
  btts: number | null;
  deviation: number | null;
  status?: string;
}

/** Tableau comparatif : moteur, trois IA, marché. Aucun consensus calculé ici (Phase 6). */
export function AiComparisonTable({ insight, analyses }: { insight: MatchInsight; analyses: MatchAiAnalyses | undefined }) {
  const engine = insight.engine?.status === "published" ? insight.engine : null;
  const ref = engine?.probabilities ?? null;
  const rows: ComparisonRow[] = [
    {
      key: "engine",
      label: "Moteur statistique",
      note: engine ? engine.engineVersion : "non publié",
      dot: AI_DOT["germysoft-stats"],
      p: ref,
      over25: insight.stats?.over25 ?? null,
      btts: insight.stats?.bttsYes ?? null,
      deviation: null,
    },
    ...AI_PROVIDER_ORDER.map<ComparisonRow>((provider) => {
      const s = analyses?.providers[provider].success;
      const a = s?.analysis ?? null;
      return {
        key: provider,
        label: AI_PROVIDER_LABELS[provider],
        note: s ? (analyses?.fictional ? "exemple fictif" : s.model) : analyses?.providers[provider].lastError ? "échec" : "pas d'analyse",
        dot: AI_DOT[provider],
        p: a?.probabilities ?? null,
        over25: a?.over25 ?? null,
        btts: a?.bttsYes ?? null,
        deviation: a && ref ? maxDeviation(a.probabilities, ref) : null,
      };
    }),
    {
      key: "market",
      label: "Marché sans marge",
      note: insight.odds ? insight.odds.bookmaker : "aucune cote",
      dot: AI_DOT.market,
      p: insight.marketProbabilities,
      over25: null,
      btts: null,
      deviation: insight.marketProbabilities && ref ? maxDeviation(insight.marketProbabilities, ref) : null,
    },
  ];
  const divergent = rows.filter((r) => AI_PROVIDER_ORDER.includes(r.key as AiProvider) && r.deviation != null && r.deviation >= DIVERGENCE_POINTS);

  return (
    <Panel>
      <PanelHeader
        title="Comparaison des estimations"
        description="Probabilités publiées par chaque source pour cette rencontre. L'écart se mesure en points par rapport au moteur statistique, sur l'issue la plus éloignée."
      />
      <div tabIndex={0} className="overflow-x-auto border-t">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th className="px-5 py-2 text-left font-normal">Source</th>
              <th className="py-2 text-right font-normal">Dom.</th>
              <th className="py-2 text-right font-normal">Nul</th>
              <th className="py-2 text-right font-normal">Ext.</th>
              <th className="py-2 text-right font-normal">+2,5 buts</th>
              <th className="whitespace-nowrap py-2 text-right font-normal">Les deux marquent</th>
              <th className="whitespace-nowrap px-5 py-2 text-right font-normal">Écart au moteur</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className={cn("border-t", !r.p && "text-muted-foreground")}>
                <td className="px-5 py-2.5">
                  <span className="flex items-center gap-2">
                    <span aria-hidden className={cn("size-2 shrink-0 rounded-full", r.dot)} />
                    <span className="font-medium text-foreground">{r.label}</span>
                    <span className="truncate text-xs text-muted-foreground">{r.note}</span>
                  </span>
                </td>
                <td className="whitespace-nowrap py-2.5 text-right tabular">{pct(r.p?.home)}</td>
                <td className="whitespace-nowrap py-2.5 text-right tabular">{pct(r.p?.draw)}</td>
                <td className="whitespace-nowrap py-2.5 text-right tabular">{pct(r.p?.away)}</td>
                <td className="whitespace-nowrap py-2.5 text-right tabular">{pct(r.over25)}</td>
                <td className="whitespace-nowrap py-2.5 text-right tabular">{pct(r.btts)}</td>
                <td
                  className={cn(
                    "whitespace-nowrap px-5 py-2.5 text-right tabular",
                    r.deviation != null && r.deviation >= DIVERGENCE_POINTS && "font-medium text-warning",
                  )}
                >
                  {r.deviation == null ? (r.key === "engine" ? "réf." : "–") : `${formatDecimal(r.deviation, 1)} pts`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {divergent.length > 0 && (
        <p className="flex gap-2 border-t px-5 py-3 text-[13px] text-warning">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          <span>
            {divergent.map((r) => r.label).join(", ")} s'écart{divergent.length > 1 ? "ent" : "e"} d'au moins {DIVERGENCE_POINTS} points du moteur :
            lisez les facteurs avancés avant d'en tenir compte. Un écart n'indique pas quelle source a raison.
          </span>
        </p>
      )}
      {!ref && (
        <p className="border-t px-5 py-3 text-[12px] text-muted-foreground">
          Le moteur statistique n'a pas publié d'estimation pour cette rencontre : les IA travaillent alors sans cette référence et le signalent.
        </p>
      )}
    </Panel>
  );
}

function SlotStatus({ slot, fictional }: { slot: ProviderAnalysisSlot; fictional: boolean }) {
  if (slot.success)
    return (
      <Badge variant={fictional ? "cyan" : "success"} className="shrink-0 whitespace-nowrap">
        <CircleCheck /> {fictional ? "Exemple fictif" : "Analyse validée"}
      </Badge>
    );
  if (slot.lastError)
    return (
      <Badge variant="danger" className="shrink-0 whitespace-nowrap">
        <CircleAlert /> Échec
      </Badge>
    );
  return (
    <Badge variant="neutral" className="shrink-0 whitespace-nowrap">
      <CircleDashed /> Pas encore analysé
    </Badge>
  );
}

function BulletList({ title, items, tone = "neutral" }: { title: string; items: string[]; tone?: "neutral" | "warning" }) {
  if (!items.length) return null;
  return (
    <div>
      <h4 className="text-[12px] font-medium text-muted-foreground">{title}</h4>
      <ul className="mt-1.5 space-y-1 text-[13px]">
        {items.map((t) => (
          <li key={t} className="flex gap-2">
            <span aria-hidden className={cn("mt-[7px] size-1 shrink-0 rounded-full", tone === "warning" ? "bg-warning" : "bg-muted-foreground")} />
            <span>{t}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Carte d'un agent IA : synthèse, facteurs, risques et données manquantes, tels que validés côté serveur. */
export function AiProviderCard({ provider, slot, fictional }: { provider: AiProvider; slot: ProviderAnalysisSlot; fictional: boolean }) {
  const s = slot.success;
  const a = s?.analysis ?? null;
  return (
    <Panel className="flex min-w-0 flex-col">
      <header className="flex items-start justify-between gap-3 px-5 pb-3 pt-4">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
            <span aria-hidden className={cn("size-2.5 rounded-full", AI_DOT[provider])} />
            {AI_PROVIDER_LABELS[provider]}
          </h3>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{s?.model ?? slot.lastError?.model ?? "–"}</p>
        </div>
        <SlotStatus slot={slot} fictional={fictional} />
      </header>

      {a ? (
        <div className="flex flex-1 flex-col gap-4 border-t px-5 py-4">
          <div>
            <ProbabilityBar p={a.probabilities} size="sm" showLabels />
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
              <Badge variant={CONFIDENCE_VARIANT[a.confidence]}>{CONFIDENCE_LABELS[a.confidence]}</Badge>
              {a.over25 != null && (
                <span className="whitespace-nowrap text-muted-foreground">
                  +2,5 buts <span className="font-medium tabular text-foreground">{pct(a.over25)}</span>
                </span>
              )}
              {a.bttsYes != null && (
                <span className="whitespace-nowrap text-muted-foreground">
                  Les deux marquent <span className="font-medium tabular text-foreground">{pct(a.bttsYes)}</span>
                </span>
              )}
            </div>
          </div>
          <p className="text-[13px] leading-relaxed">{a.summary}</p>
          <BulletList title="Facteurs retenus" items={a.keyFactors} />
          <BulletList title="Ce qui pourrait invalider l'estimation" items={a.risks} tone="warning" />
          <BulletList title="Données manquantes signalées" items={a.missingData} />
          {a.dataUsed.length > 0 && (
            <div>
              <h4 className="text-[12px] font-medium text-muted-foreground">Données utilisées</h4>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {a.dataUsed.map((d) => (
                  <span key={d} className="rounded border bg-muted/50 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                    {d}
                  </span>
                ))}
              </div>
            </div>
          )}
          {s!.warnings.length > 0 && <p className="text-[11px] text-muted-foreground">Contrôle : {s!.warnings.join(" ")}</p>}
          <p className="mt-auto flex items-center gap-1.5 pt-1 text-[11px] text-muted-foreground">
            <Clock className="size-3" />
            {fictional ? "Exemple de démonstration" : `${formatRelative(s!.createdAt)} · ${formatDateTime(s!.createdAt)}`}
            {s!.latencyMs != null && !fictional && ` · ${formatDecimal(s!.latencyMs / 1000, 1)} s`}
          </p>
        </div>
      ) : (
        <div className="flex-1 border-t px-5 py-4 text-[13px] text-muted-foreground">
          {slot.lastError ? (
            <>
              <p className="text-foreground">{slot.lastError.error}</p>
              <p className="mt-2 text-xs">Tentative {formatRelative(slot.lastError.createdAt)}. Les autres IA ne sont pas affectées par cet échec.</p>
            </>
          ) : (
            <p>Aucune analyse de cette IA pour la rencontre. Lancez une analyse pour l'interroger.</p>
          )}
        </div>
      )}
      {s && slot.lastError && (
        <p className="flex gap-2 border-t px-5 py-2.5 text-[12px] text-warning">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          Nouvelle tentative en échec {formatRelative(slot.lastError.createdAt)} : l'analyse affichée est la précédente.
        </p>
      )}
    </Panel>
  );
}
