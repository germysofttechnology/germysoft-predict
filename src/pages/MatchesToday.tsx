import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMatchesOfDay } from "@/hooks/useData";
import { useDataSource } from "@/providers/DataSourceProvider";
import { isSetupRequired } from "@/services/data/DataSource";
import type { MatchInsight } from "@/types/domain";
import { MatchesTable } from "@/components/dashboard/MatchesTable";
import { MatchDetailDialog } from "@/components/match/MatchDetailDialog";
import { DemoTag, Panel } from "@/components/common/Panel";
import { ErrorState, SetupRequiredState } from "@/components/common/states";
import { Skeleton } from "@/components/ui/skeleton";
import { ProbabilityLegend } from "@/components/brand/ProbabilityBar";
import { capitalize, formatDateLong } from "@/lib/format";

export default function MatchesToday() {
  const source = useDataSource();
  const [params] = useSearchParams();
  const q = params.get("q") ?? "";
  const { data, isLoading, isError, error, refetch } = useMatchesOfDay();
  const [selected, setSelected] = useState<MatchInsight | null>(null);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">Matchs du jour</h1>
            {source.kind === "demo" && <DemoTag />}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{capitalize(formatDateLong(new Date()))}</p>
        </div>
        <ProbabilityLegend />
      </div>

      {isLoading && (
        <div className="panel space-y-3 p-5">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-11 w-full" />
          ))}
        </div>
      )}
      {isError && <ErrorState error={error} onRetry={() => refetch()} />}
      {data && isSetupRequired(data) && <SetupRequiredState setup={data} />}
      {data && !isSetupRequired(data) && (
        <Panel className="pt-4">
          {/* key : réinitialise les filtres quand la recherche globale change */}
          <MatchesTable key={q} insights={data} onSelect={setSelected} initialQuery={q} defaultStatus={q ? "all" : "upcoming"} />
        </Panel>
      )}
      <MatchDetailDialog insight={selected} onOpenChange={(o) => !o && setSelected(null)} />
    </div>
  );
}
