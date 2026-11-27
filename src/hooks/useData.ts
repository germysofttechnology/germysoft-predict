import { useQuery } from "@tanstack/react-query";
import { useDataSource } from "@/providers/DataSourceProvider";
import { buildModels, combinability } from "@/services/data/combosView";
import type { MatchInsight } from "@/types/domain";
import type { HistoryFilters, PredictionKind } from "@/types/history";
import type { PerformanceFilters } from "@/services/data/DataSource";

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
    // Filet de sécurité si le temps réel est indisponible
    refetchInterval: source.kind === "live" ? 120_000 : false,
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

/**
 * Modèles de calcul des combinaisons : matrices publiées par le moteur et cotes des marchés
 * combinables. Seules les rencontres à venir avec une estimation publiée sont retenues.
 */
export function useComboModels(insights: readonly MatchInsight[] | undefined) {
  const source = useDataSource();
  const eligible = (insights ?? []).filter((i) => combinability(i).ok);
  const ids = eligible.map((i) => i.match.id);
  return useQuery({
    queryKey: ["combo-models", source.kind, ids.join(",")],
    queryFn: async () => buildModels(eligible, await source.getComboOdds(eligible)),
    enabled: insights !== undefined,
    staleTime: 120_000,
  });
}

export function useSavedCombinations(enabled = true) {
  const source = useDataSource();
  return useQuery({ queryKey: ["saved-combinations", source.kind], queryFn: () => source.getSavedCombinations(), enabled });
}

/** Value bets actifs (Premium et plus). */
export function useValueBets(enabled = true) {
  const source = useDataSource();
  return useQuery({ queryKey: ["value-bets", source.kind], queryFn: () => source.getValueBets(), enabled, refetchInterval: 5 * 60_000 });
}

/** Rencontres en direct : actualisées toutes les 30 secondes tant que la page est visible. */
export function useLiveBoard() {
  const source = useDataSource();
  return useQuery({ queryKey: ["live-board", source.kind], queryFn: () => source.getLiveBoard(), refetchInterval: 30_000, staleTime: 15_000 });
}

/** Historique des prédictions (une page). */
export function useHistory(filters: HistoryFilters) {
  const source = useDataSource();
  return useQuery({
    queryKey: ["history", source.kind, filters],
    queryFn: () => source.getHistory(filters),
    placeholderData: (prev) => prev,
    staleTime: 60_000,
  });
}

/** Autopsie d'une prédiction réglée (chargée à l'ouverture). */
export function useAutopsy(matchId: string | null, kind: PredictionKind) {
  const source = useDataSource();
  return useQuery({
    queryKey: ["autopsy", source.kind, matchId, kind],
    queryFn: () => source.getAutopsy(matchId!, kind),
    enabled: matchId != null,
    staleTime: 5 * 60_000,
  });
}

/** Performance Lab. */
export function usePerformance(filters: PerformanceFilters) {
  const source = useDataSource();
  return useQuery({
    queryKey: ["performance", source.kind, filters],
    queryFn: () => source.getPerformance(filters),
    placeholderData: (prev) => prev,
    staleTime: 5 * 60_000,
  });
}
