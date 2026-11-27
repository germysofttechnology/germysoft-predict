import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/providers/AuthProvider";
import { supabase } from "@/services/supabase/client";

/**
 * Notifications en temps réel (Supabase Realtime) : chaque nouvelle notification de
 * l'utilisateur connecté rafraîchit la liste et s'affiche brièvement. La RLS garantit
 * qu'un abonné ne reçoit que ses propres lignes.
 */
export function useNotificationsRealtime() {
  const { session } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const userId = session?.mode === "live" ? session.user.id : null;

  useEffect(() => {
    if (!supabase || !userId) return;
    const client = supabase;
    const channel = client
      .channel(`notifications:${userId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` }, (payload) => {
        const n = payload.new as { title?: string; body?: string; link?: string | null };
        void qc.invalidateQueries({ queryKey: ["notifications"] });
        if (n.title) {
          toast(n.title, {
            description: n.body || undefined,
            action: n.link && n.link.startsWith("/") ? { label: "Voir", onClick: () => navigate(n.link!) } : undefined,
          });
        }
      })
      .subscribe();
    return () => {
      void client.removeChannel(channel);
    };
  }, [userId, qc, navigate]);
}
