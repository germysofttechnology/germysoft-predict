import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useDashboard, useProviderStatuses } from "@/hooks/useData";
import { useSyncFreshness } from "@/hooks/useAccountQueries";
import { describeFreshness } from "@/services/data/syncFreshness";
import { useDataSource } from "@/providers/DataSourceProvider";
import { useAuth } from "@/providers/AuthProvider";
import { isSetupRequired } from "@/services/data/DataSource";
import type { MatchInsight } from "@/types/domain";
import { KpiStrip } from "@/components/dashboard/KpiStrip";
import { MatchesTable } from "@/components/dashboard/MatchesTable";
import { AiActivityPanel } from "@/components/dashboard/AiActivityPanel";
import { DataQualityPanel } from "@/components/dashboard/DataQualityPanel";
import { ConsensusPanel } from "@/components/dashboard/ConsensusPanel";
import { hasConsensusAccess } from "@/services/data/consensusView";
import { CompetitionBreakdown } from "@/components/dashboard/CompetitionBreakdown";
import { PerformanceChart } from "@/components/dashboard/PerformanceChart";
import { OddsAlertsPanel } from "@/components/dashboard/OddsAlertsPanel";
import { RecentAnalyses } from "@/components/dashboard/RecentAnalyses";
import { DashboardSkeleton } from "@/components/dashboard/DashboardSkeleton";
import { MatchDetailDialog } from "@/components/match/MatchDetailDialog";
import { ErrorState, SetupRequiredState } from "@/components/common/states";
import { DemoTag, Panel, PanelHeader } from "@/components/common/Panel";
import { Button } from "@/components/ui/button";

export default function Dashboard() {
  const source = useDataSource();
  const { session } = useAuth();
  const isDemo = source.kind === "demo";
  const dashboard = useDashboard();
  const providers = useProviderStatuses();
  const freshness = useSyncFreshness(!isDemo && Boolean(session));
  const freshnessLines = freshness.data?.length ? describeFreshness(freshness.data) : [];
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<MatchInsight | null>(null);

  const data = dashboard.data && !isSetupRequired(dashboard.data) ? dashboard.data : null;
  const selectById = (id: string) => setSelected(data?.insights.find((i) => i.match.id === id) ?? null);

  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
            {isDemo && <DemoTag />}
          </div>
          {freshnessLines.length > 0 ? (
            <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground" aria-label="État des synchronisations">
              {freshnessLines.map((line) => (
                <li key={line.job} className={line.failed ? "font-medium text-destructive" : undefined}>
                  {line.text}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">Analyser. Anticiper. Décider.</p>
          )}
        </div>
        <Button variant="secondary" size="sm" onClick={() => queryClient.invalidateQueries()} disabled={dashboard.isFetching}>
          <RefreshCw className={dashboard.isFetching ? "animate-spin" : undefined} />
          Actualiser
        </Button>
      </div>

      {dashboard.isLoading && <DashboardSkeleton />}

      {dashboard.isError && <ErrorState error={dashboard.error} onRetry={() => dashboard.refetch()} />}

      {dashboard.data && isSetupRequired(dashboard.data) && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3 [&>*]:min-w-0">
          <div className="space-y-5 lg:col-span-2">
            <SetupRequiredState setup={dashboard.data} />
            <Panel>
              <PanelHeader title="Ce qui s'affichera ici" />
              <p className="border-t px-5 py-4 text-sm leading-relaxed text-muted-foreground">
                Le programme du jour, les indicateurs clés, le consensus entre modèles, les opportunités Value Bet, les variations de cotes et la
                performance historique, calculés uniquement à partir des données réellement fournies par vos sources.
              </p>
            </Panel>
          </div>
          <AiActivityPanel statuses={providers.data} loading={providers.isLoading} />
        </div>
      )}

      {data && (
        <>
          <KpiStrip summary={data.summary} />

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-3 [&>*]:min-w-0">
            <Panel className="xl:col-span-2">
              <PanelHeader title="Prochains matchs" description="Probabilités du modèle statistique, cotes observées et qualité des données" />
              <MatchesTable insights={data.insights} onSelect={setSelected} limit={8} />
            </Panel>
            <div className="space-y-5">
              <AiActivityPanel statuses={providers.data} loading={providers.isLoading} />
              <DataQualityPanel quality={data.dataQuality} />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-3 [&>*]:min-w-0">
            <div className="xl:col-span-2">
              <ConsensusPanel
                insights={data.insights}
                onSelect={setSelected}
                isDemo={isDemo}
                locked={session?.mode === "live" && !hasConsensusAccess(session.user.role)}
              />
            </div>
            <CompetitionBreakdown data={data.byCompetition} />
          </div>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-3 [&>*]:min-w-0">
            <div className="xl:col-span-2">
              <PerformanceChart data={data.performance} isDemo={isDemo} />
            </div>
            <OddsAlertsPanel alerts={data.oddsAlerts} onSelect={selectById} />
          </div>

          <RecentAnalyses runs={data.recentAnalyses} onSelect={selectById} />
        </>
      )}

      <MatchDetailDialog insight={selected} onOpenChange={(o) => !o && setSelected(null)} />
    </div>
  );
}
