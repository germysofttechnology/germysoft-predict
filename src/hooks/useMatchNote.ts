import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/services/supabase/client";
import { removeDemoNote, setDemoNote, useDemoNote, type DemoNote } from "@/services/demo/notesDemo";

function db() {
  if (!supabase) throw new Error("Supabase n'est pas configuré sur ce déploiement.");
  return supabase;
}

/** Note personnelle d'une rencontre : table privée (RLS) en connexion réelle, mémoire en démonstration. */
export function useMatchNote(mode: "live" | "demo" | null, matchId: string) {
  const queryClient = useQueryClient();
  const key = ["match-note", matchId];
  const live = useQuery({
    queryKey: key,
    enabled: mode === "live" && Boolean(supabase),
    queryFn: async (): Promise<DemoNote | null> => {
      const { data, error } = await db().from("match_notes").select("body, updated_at").eq("match_id", matchId).maybeSingle();
      if (error) throw new Error(error.message);
      return data ? { body: data.body, updatedAt: data.updated_at } : null;
    },
  });
  const demo = useDemoNote(matchId);

  const save = useMutation({
    mutationFn: async (body: string) => {
      if (mode === "demo") return setDemoNote(matchId, body);
      const { error } = await db().from("match_notes").upsert({ match_id: matchId, body }, { onConflict: "user_id,match_id" });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });

  const remove = useMutation({
    mutationFn: async () => {
      if (mode === "demo") return removeDemoNote(matchId);
      const { error } = await db().from("match_notes").delete().eq("match_id", matchId);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });

  return {
    note: mode === "demo" ? demo : (live.data ?? null),
    isLoading: mode === "live" && live.isLoading,
    isError: mode === "live" && live.isError,
    error: live.error,
    save,
    remove,
  };
}
