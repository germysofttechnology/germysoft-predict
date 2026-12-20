import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/services/supabase/client";
import { addDemoEntry, removeDemoEntry, useDemoJournal } from "@/services/demo/journalDemo";
import { entryFromRow, type JournalEntry, type JournalRow, type MatchSnapshot, type NewJournalEntry } from "@/services/data/journal";

function db() {
  if (!supabase) throw new Error("Supabase n'est pas configuré sur ce déploiement.");
  return supabase;
}

/**
 * Journal de paris de l'utilisateur. En connexion réelle : table privée (RLS) et fonction de lecture.
 * En démonstration : mémoire seule.
 */
export function useBetJournal(mode: "live" | "demo" | null) {
  const queryClient = useQueryClient();
  const live = useQuery({
    queryKey: ["bet-journal"],
    enabled: mode === "live" && Boolean(supabase),
    queryFn: async () => {
      const { data, error } = await db().rpc("get_bet_journal");
      if (error) throw new Error(error.message);
      return ((data ?? []) as unknown as JournalRow[]).map(entryFromRow);
    },
  });
  const demoEntries = useDemoJournal();

  const add = useMutation({
    mutationFn: async (input: { entry: NewJournalEntry; snapshot: MatchSnapshot }) => {
      if (mode === "demo") {
        addDemoEntry(input.entry, input.snapshot);
        return;
      }
      const { error } = await db().from("bets_journal").insert({
        match_id: input.entry.matchId,
        market: "FT_1X2",
        selection: input.entry.selection,
        odds: input.entry.odds,
        stake: input.entry.stake,
        note: input.entry.note,
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["bet-journal"] }),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      if (mode === "demo") return removeDemoEntry(id);
      const { data, error } = await db().from("bets_journal").delete().eq("id", id).select("id");
      if (error) throw new Error(error.message);
      if (!data || data.length === 0) throw new Error("Cette entrée ne peut plus être supprimée : le coup d'envoi est passé.");
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["bet-journal"] }),
  });

  const entries: JournalEntry[] = mode === "demo" ? demoEntries : (live.data ?? []);
  return { entries, isLoading: mode === "live" && live.isLoading, isError: mode === "live" && live.isError, error: live.error, add, remove };
}
