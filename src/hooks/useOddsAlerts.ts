import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/services/supabase/client";
import { addDemoAlert, removeDemoAlert, useDemoAlerts } from "@/services/demo/alertsDemo";
import { alertFromRow, type OddsAlertRow, type UserOddsAlert } from "@/services/data/oddsAlerts";
import type { AlertDirection } from "@/lib/odds/alerts";
import type { AlertSelection } from "@/services/data/oddsAlerts";

function db() {
  if (!supabase) throw new Error("Supabase n'est pas configuré sur ce déploiement.");
  return supabase;
}

export interface NewAlertInput {
  matchId: string;
  selection: AlertSelection;
  direction: AlertDirection;
  threshold: number;
  /** Données d'affichage, utilisées seulement en démonstration. */
  display: { homeName: string; awayName: string; kickoffAt: string };
}

/** Alertes de cotes de l'utilisateur : table privée (RLS) en connexion réelle, mémoire en démonstration. */
export function useOddsAlerts(mode: "live" | "demo" | null) {
  const queryClient = useQueryClient();
  const live = useQuery({
    queryKey: ["odds-alerts"],
    enabled: mode === "live" && Boolean(supabase),
    queryFn: async () => {
      const { data, error } = await db().rpc("get_odds_alerts");
      if (error) throw new Error(error.message);
      return ((data ?? []) as unknown as OddsAlertRow[]).map(alertFromRow);
    },
  });
  const demo = useDemoAlerts();

  const add = useMutation({
    mutationFn: async (input: NewAlertInput) => {
      if (mode === "demo") {
        addDemoAlert({
          id: `demo-alert-${Date.now()}`,
          matchId: input.matchId,
          homeName: input.display.homeName,
          awayName: input.display.awayName,
          kickoffAt: input.display.kickoffAt,
          selection: input.selection,
          direction: input.direction,
          threshold: input.threshold,
          active: true,
          triggeredAt: null,
          triggeredOdds: null,
          createdAt: new Date().toISOString(),
        });
        return;
      }
      const { error } = await db().from("odds_alerts").insert({
        match_id: input.matchId,
        market: "FT_1X2",
        selection: input.selection,
        direction: input.direction,
        threshold: input.threshold,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["odds-alerts"] }),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      if (mode === "demo") return removeDemoAlert(id);
      const { error } = await db().from("odds_alerts").delete().eq("id", id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["odds-alerts"] }),
  });

  const alerts: UserOddsAlert[] = mode === "demo" ? demo : (live.data ?? []);
  return { alerts, isLoading: mode === "live" && live.isLoading, isError: mode === "live" && live.isError, error: live.error, add, remove };
}
