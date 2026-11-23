import { useQuery } from "@tanstack/react-query";
import { useDataSource } from "@/providers/DataSourceProvider";
import type { MatchInsight } from "@/types/domain";

const today = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};

export function useDashboard() {
  const source = useDataSource();
  const day = today();
  return useQuery({
    queryKey: ["dashboard", source.kind, day.toISOString()],
    queryFn: () => source.getDashboard(day),
  });
}

export function useMatchesOfDay(date?: Date) {
  const source = useDataSource();
  const day = date ? new Date(new Date(date).setHours(0, 0, 0, 0)) : today();
  return useQuery({
    queryKey: ["matches-of-day", source.kind, day.toISOString()],
    queryFn: () => source.getMatchesOfDay(day),
  });
}

export function useProviderStatuses() {
  const source = useDataSource();
  return useQuery({
    queryKey: ["provider-statuses", source.kind],
    queryFn: () => source.getProviderStatuses(),
    refetchInterval: 60_000,
  });
}

export function useNotifications() {
  const source = useDataSource();
  return useQuery({
    queryKey: ["notifications", source.kind],
    queryFn: () => source.getNotifications(),
  });
}

/** Analyses des IA pour une liste de rencontres (dernière réussite et dernier échec par fournisseur). */
export function useAiAnalyses(insights: readonly MatchInsight[] | undefined, enabled = true) {
  const source = useDataSource();
  const ids = (insights ?? []).map((i) => i.match.id);
  return useQuery({
    queryKey: ["ai-analyses", source.kind, ids.join(",")],
    queryFn: () => source.getAiAnalyses(insights ?? []),
    enabled: enabled && ids.length > 0,
  });
}

/** Méthode du consensus (performance mesurée des sources, réglages). */
export function useConsensusMethod(enabled = true) {
  const source = useDataSource();
  return useQuery({ queryKey: ["consensus-method", source.kind], queryFn: () => source.getConsensusMethod(), enabled });
}
