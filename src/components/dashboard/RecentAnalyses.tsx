import { CircleCheck, CircleX, Hourglass, LoaderCircle } from "lucide-react";
import type { AnalysisRun, ModelSource } from "@/types/domain";
import { MODEL_LABELS } from "@/types/domain";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";

const STATUS = {
  done: { label: "Terminée", icon: CircleCheck, cls: "text-success" },
  running: { label: "En cours", icon: LoaderCircle, cls: "text-cyan animate-spin" },
  queued: { label: "En file d'attente", icon: Hourglass, cls: "text-muted-foreground" },
  failed: { label: "Échec", icon: CircleX, cls: "text-destructive" },
} as const;

const DOT: Record<ModelSource, string> = {
  openai: "bg-model-gpt",
  anthropic: "bg-model-claude",
  deepseek: "bg-model-deepseek",
  "germysoft-stats": "bg-model-stats",
};

export function RecentAnalyses({ runs, onSelect }: { runs: AnalysisRun[]; onSelect: (matchId: string) => void }) {
  return (
    <Panel>
      <PanelHeader title="Dernières analyses" description="Exécutions du moteur statistique et des agents" />
      {!runs.length && <p className="border-t px-5 py-8 text-sm text-muted-foreground">Aucune analyse exécutée pour l'instant.</p>}
      <ul className={cn("grid gap-px border-t bg-border sm:grid-cols-2 xl:grid-cols-3", !runs.length && "hidden")}>
        {runs.slice(0, 6).map((r) => {
          const s = STATUS[r.status];
          return (
            <li key={r.id} className="bg-panel">
              <button
                type="button"
                onClick={() => onSelect(r.matchId)}
                className="flex w-full items-start gap-3 px-5 py-3.5 text-left transition-colors hover:bg-muted/40"
              >
                <s.icon className={cn("mt-0.5 size-4 shrink-0", s.cls)} aria-label={s.label} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{r.label}</span>
                  <span className="block text-[12px] text-muted-foreground">
                    {r.competition}, {r.status === "queued" ? "en attente" : formatRelative(r.createdAt)}
                    {r.durationSec ? `, ${r.durationSec} s` : ""}
                  </span>
                </span>
                <span className="mt-1 flex shrink-0 -space-x-1" title={r.models.map((m) => MODEL_LABELS[m]).join(", ")}>
                  {r.models.map((m) => (
                    <span key={m} className={cn("size-2.5 rounded-full border-2 border-panel", DOT[m])} />
                  ))}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
