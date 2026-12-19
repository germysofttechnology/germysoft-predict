import { LoaderCircle, Star, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AccountRequired } from "@/components/common/AccountRequired";
import { PageHeader } from "@/components/common/PageHeader";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { ErrorState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCompetitions, useFavorites } from "@/hooks/useAccountQueries";
import { useAuth } from "@/providers/AuthProvider";
import { supabase } from "@/services/supabase/client";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DEMO_COMPETITIONS, removeDemoFavorite, toggleDemoCompetition, useDemoFavorites } from "@/services/demo/favoritesDemo";

const TYPE_LABELS: Record<string, string> = { team: "Équipe", competition: "Compétition", match: "Match", combination: "Combinaison" };

export default function Favorites() {
  const { session, account } = useAuth();
  const demo = session?.mode === "demo";
  const userId = session?.mode === "live" ? session.user.id : undefined;
  const favorites = useFavorites(userId);
  const competitions = useCompetitions();
  const demoFavs = useDemoFavorites();
  const queryClient = useQueryClient();

  if (session?.mode !== "live" && !demo) {
    return (
      <div className="space-y-5">
        <PageHeader title="Favoris" demo={session?.mode === "demo"} />
        <AccountRequired feature="L'enregistrement de favoris" />
      </div>
    );
  }

  const max = account?.plan.quotas.favorites_max;
  const favs = demo ? demoFavs : (favorites.data ?? []);
  const compList = demo ? DEMO_COMPETITIONS : (competitions.data ?? []);
  const listLoading = !demo && favorites.isLoading;
  const listError = !demo && favorites.isError;
  const compLoading = !demo && competitions.isLoading;
  const compError = !demo && competitions.isError;
  const fetching = !demo && favorites.isFetching;
  const favCompetitionIds = new Set(favs.filter((f) => f.entity_type === "competition").map((f) => f.entity_id));

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["favorites", userId] }),
      queryClient.invalidateQueries({ queryKey: ["saved-combinations"] }),
    ]);

  const add = async (entityId: string, label: string) => {
    if (demo) {
      if (max !== undefined && favs.length >= max) {
        return toast.error("Limite atteinte", { description: `L'offre ${account?.plan.name} permet ${max} favoris.` });
      }
      toggleDemoCompetition(entityId);
      return toast.success(`${label} ajoutée aux favoris`, { description: "Démo : la liste est réinitialisée au rechargement." });
    }
    if (!supabase || !userId) return;
    const { error } = await supabase.from("favorites").insert({ user_id: userId, entity_type: "competition", entity_id: entityId, label });
    if (error) return toast.error("Ajout impossible", { description: error.message });
    toast.success(`${label} ajoutée aux favoris`);
    refresh();
  };

  const remove = async (id: string) => {
    if (demo) return removeDemoFavorite(id);
    if (!supabase) return;
    const { error } = await supabase.from("favorites").delete().eq("id", id);
    if (error) return toast.error("Suppression impossible", { description: error.message });
    refresh();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Favoris"
        demo={demo}
        description={
          max !== undefined ? `${favs.length} favori${favs.length > 1 ? "s" : ""} sur ${max} autorisés par l'offre ${account?.plan.name}.` : undefined
        }
      />
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2 [&>*]:min-w-0">
        <Panel>
          <PanelHeader title="Mes favoris" />
          {listLoading ? (
            <div className="space-y-2 border-t p-5">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : listError ? (
            <ErrorState error={favorites.error} onRetry={() => favorites.refetch()} className="m-5" />
          ) : favs.length ? (
            <ul className="divide-y border-t">
              {favs.map((f) => (
                <li key={f.id} className="flex items-center gap-3 px-5 py-3">
                  <Star className="size-4 shrink-0 fill-warning text-warning" />
                  <div className="min-w-0 flex-1">
                    {f.entity_type === "combination" ? (
                      <Link to={`/simulateur?saved=${f.entity_id}`} className="block truncate text-sm font-medium hover:text-primary hover:underline">
                        {f.label ?? "Combinaison"}
                      </Link>
                    ) : (
                      <p className="truncate text-sm font-medium">{f.label ?? f.entity_id}</p>
                    )}
                    <p className="text-[12px] text-muted-foreground">
                      {TYPE_LABELS[f.entity_type] ?? f.entity_type}, ajouté {formatRelative(f.created_at)}
                    </p>
                  </div>
                  <Button variant="ghost" size="icon" onClick={() => remove(f.id)} aria-label={`Retirer ${f.label ?? "ce favori"}`}>
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="border-t px-5 py-8 text-sm text-muted-foreground">Aucun favori pour l'instant. Ajoutez une compétition depuis la liste.</p>
          )}
          <p className="border-t px-5 py-3 text-[13px] text-muted-foreground">
            Les combinaisons s'ajoutent depuis le générateur ou le simulateur ; les retirer d'ici les supprime aussi.
          </p>
        </Panel>

        <Panel>
          <PanelHeader title="Compétitions suivies" description="Touchez l'étoile pour ajouter ou retirer une compétition." />
          {compLoading ? (
            <div className="space-y-2 border-t p-5">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-9 w-full" />
              ))}
            </div>
          ) : compError ? (
            <ErrorState error={competitions.error} onRetry={() => competitions.refetch()} className="m-5" />
          ) : (
            <ul className="divide-y border-t">
              {compList.map((c) => {
                const fav = favs.find((f) => f.entity_type === "competition" && f.entity_id === c.id);
                const isFav = favCompetitionIds.has(c.id);
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => (fav ? remove(fav.id) : add(c.id, c.name))}
                      aria-pressed={isFav}
                      className="flex w-full items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-muted/40"
                    >
                      <Star className={cn("size-4 shrink-0", isFav ? "fill-warning text-warning" : "text-muted-foreground")} />
                      <span className="flex-1 text-sm">{c.name}</span>
                      <span className="text-[12px] text-muted-foreground">{c.country}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {fetching && !listLoading && (
            <p className="flex items-center gap-2 border-t px-5 py-2 text-[12px] text-muted-foreground">
              <LoaderCircle className="size-3 animate-spin" /> Mise à jour…
            </p>
          )}
        </Panel>
      </div>
    </div>
  );
}
