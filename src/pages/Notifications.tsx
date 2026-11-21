import { Bell, CheckCheck, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader";
import { EmptyState, ErrorState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useNotifications } from "@/hooks/useData";
import { useDataSource } from "@/providers/DataSourceProvider";
import { supabase } from "@/services/supabase/client";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";

export default function NotificationsPage() {
  const source = useDataSource();
  const isLive = source.kind === "live";
  const { data = [], isLoading, isError, error, refetch } = useNotifications();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["notifications"] });
  const unread = data.filter((n) => !n.read);

  const markRead = async (ids: string[]) => {
    if (!supabase || !ids.length) return;
    const { error: err } = await supabase.from("notifications").update({ read_at: new Date().toISOString() }).in("id", ids);
    if (err) return toast.error("Mise à jour impossible", { description: err.message });
    refresh();
  };

  const remove = async (id: string) => {
    if (!supabase) return;
    const { error: err } = await supabase.from("notifications").delete().eq("id", id);
    if (err) return toast.error("Suppression impossible", { description: err.message });
    refresh();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Notifications"
        demo={!isLive}
        description={
          isLive ? "Alertes de cotes, analyses terminées et messages du service." : "Notifications fictives de la démonstration (lecture seule)."
        }
        action={
          isLive && unread.length > 0 ? (
            <Button variant="secondary" size="sm" onClick={() => markRead(unread.map((n) => n.id))}>
              <CheckCheck /> Tout marquer comme lu
            </Button>
          ) : undefined
        }
      />
      <section className="panel overflow-hidden">
        {isLoading ? (
          <div className="space-y-2 p-5">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : isError ? (
          <ErrorState error={error} onRetry={() => refetch()} className="m-5" />
        ) : data.length ? (
          <ul className="divide-y">
            {data.map((n) => (
              <li key={n.id} className={cn("flex items-start gap-3 px-5 py-4", !n.read && "bg-primary/[0.04]")}>
                <span className={cn("mt-2 size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-primary")} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{n.title}</p>
                  {n.body && <p className="mt-0.5 text-sm text-muted-foreground">{n.body}</p>}
                  <p className="mt-1 text-[12px] text-muted-foreground/80">{formatRelative(n.createdAt)}</p>
                </div>
                {isLive && (
                  <div className="flex shrink-0 gap-1">
                    {!n.read && (
                      <Button variant="ghost" size="sm" onClick={() => markRead([n.id])}>
                        Marquer comme lu
                      </Button>
                    )}
                    <Button variant="ghost" size="icon" onClick={() => remove(n.id)} aria-label="Supprimer la notification">
                      <Trash2 />
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={Bell} title="Aucune notification">
            Vous serez prévenu ici des variations de cotes sur vos favoris et des analyses terminées.
          </EmptyState>
        )}
      </section>
    </div>
  );
}
