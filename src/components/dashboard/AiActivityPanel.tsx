import { Cpu } from "lucide-react";
import type { ProviderStatus } from "@/types/domain";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { StatusPill } from "@/components/common/StatusPill";
import { Skeleton } from "@/components/ui/skeleton";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";

const DOT: Record<string, string> = {
  openai: "bg-model-gpt",
  anthropic: "bg-model-claude",
  deepseek: "bg-model-deepseek",
  "germysoft-stats": "bg-model-stats",
};

export function AiActivityPanel({ statuses, loading }: { statuses?: ProviderStatus[]; loading?: boolean }) {
  return (
    <Panel>
      <PanelHeader title="Intelligence artificielle en activité" description="Statut vérifié de chaque moteur d'analyse" />
      <ul className="divide-y border-t">
        {loading || !statuses
          ? Array.from({ length: 4 }).map((_, i) => (
              <li key={i} className="flex items-center gap-3 px-5 py-3.5">
                <Skeleton className="size-8 rounded-md" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-3.5 w-28" />
                  <Skeleton className="h-3 w-40" />
                </div>
              </li>
            ))
          : statuses.map((s) => (
              <li key={s.id} className="px-5 py-3.5">
                <div className="flex items-center gap-3">
                  <div className="relative grid size-8 shrink-0 place-items-center rounded-md border bg-panel-raised">
                    <Cpu className="size-4 text-muted-foreground" />
                    <span className={cn("absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-panel", DOT[s.id])} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <p className="text-sm font-medium">{s.name}</p>
                      <StatusPill state={s.state} />
                    </div>
                    <p className="truncate text-[12px] text-muted-foreground">
                      {s.role}
                      {s.model ? `, ${s.model}` : ""}
                    </p>
                  </div>
                </div>
                <p className="mt-2 pl-11 text-[12px] leading-snug text-muted-foreground">
                  {s.message}
                  {s.lastCheckedAt && s.state !== "missing_config" && (
                    <span className="text-muted-foreground/70"> Vérifié {formatRelative(s.lastCheckedAt)}.</span>
                  )}
                </p>
              </li>
            ))}
      </ul>
    </Panel>
  );
}
