import { LoaderCircle, Star } from "lucide-react";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useFavorites } from "@/hooks/useAccountQueries";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/AuthProvider";
import { supabase } from "@/services/supabase/client";

/**
 * Suivre une rencontre ou une équipe (favori) : notifications de coup d'envoi, buts et score final,
 * mouvements de cotes, et value bets pour les offres Premium et plus.
 */
export function FollowButton({
  type,
  id,
  label,
  size = "sm",
  className,
}: {
  type: "match" | "team";
  id: string;
  label: string;
  size?: "sm" | "icon";
  className?: string;
}) {
  const { session, account } = useAuth();
  const live = session?.mode === "live";
  const userId = live ? session.user.id : undefined;
  const favorites = useFavorites(userId);
  const qc = useQueryClient();
  const [pending, setPending] = useState(false);
  const fav = favorites.data?.find((f) => f.entity_type === type && f.entity_id === id);
  const noun = type === "match" ? "cette rencontre" : label;
  const action = fav ? `Ne plus suivre ${noun}` : `Suivre ${noun}`;

  const toggle = async () => {
    if (!live || !supabase || !userId) {
      toast.info("Le suivi nécessite un compte", { description: "La démonstration n'enregistre aucune donnée personnelle." });
      return;
    }
    setPending(true);
    const { error } = fav
      ? await supabase.from("favorites").delete().eq("id", fav.id)
      : await supabase.from("favorites").insert({ user_id: userId, entity_type: type, entity_id: id, label: label.slice(0, 160) });
    setPending(false);
    if (error) {
      toast.error(fav ? "Suivi non retiré" : "Suivi impossible", { description: error.message });
      return;
    }
    if (!fav) {
      const prefs = account?.profile.notification_prefs as Record<string, boolean> | undefined;
      toast.success(type === "match" ? "Rencontre suivie" : `${label} suivie`, {
        description:
          prefs?.match_updates === false
            ? "Les informations de match sont désactivées dans Paramètres › Notifications."
            : "Vous serez notifié du coup d'envoi, des buts et du score final, ainsi que des mouvements de cotes.",
      });
    }
    await qc.invalidateQueries({ queryKey: ["favorites"] });
  };

  return (
    <Button
      type="button"
      variant={fav ? "secondary" : "ghost"}
      size={size}
      onClick={toggle}
      disabled={pending}
      aria-pressed={Boolean(fav)}
      aria-label={size === "icon" ? action : undefined}
      title={action}
      className={className}
    >
      {pending ? <LoaderCircle className="animate-spin" /> : <Star className={cn(fav && "fill-warning text-warning")} />}
      {size !== "icon" && (fav ? "Suivi" : type === "match" ? "Suivre" : `Suivre ${label}`)}
    </Button>
  );
}
