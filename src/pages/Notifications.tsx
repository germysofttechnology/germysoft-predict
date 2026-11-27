import { BadgePercent, Bell, CheckCheck, Radio, Settings2, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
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
import type { AppNotification } from "@/types/domain";

const KINDS: { id: "all" | AppNotification["kind"]; label: string }[] = [
  { id: "all", label: "Toutes" },
  { id: "odds", label: "Cotes et value bets" },
  { id: "match", label: "Matchs" },
  { id: "analysis", label: "Analyses" },
  { id: "system", label: "Service" },
];
const ICONS = { odds: BadgePercent, match: Radio, analysis: Sparkles, system: Bell } as const;

export default function NotificationsPage() {
  const source = useDataSource();
  const isLive = source.kind === "live";
  const navigate = useNavigate();
  const { data = [], isLoading, isError, error, refetch } = useNotifications();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<(typeof KINDS)[number]["id"]>("all");
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["notifications"] });
  const shown = kind === "all" ? data : data.filter((n) => n.kind === kind);
  const unread = data.filter((n) => !n.read);
  const read = data.filter((n) => n.read);

  const markRead = async (ids: string[]) => {
    if (!supabase || !ids.length) return;
    const { error: err } = await supabase.from("notifications").update({ read_at: new Date().toISOString() }).in("id", ids);
    if (err) return toast.error("Mise à jour impossible", { description: err.message });
    refresh();
  };

  const remove = async (ids: string[]) => {
    if (!supabase || !ids.length) return;
    const { error: err } = await supabase.from("notifications").delete().in("id", ids);
    if (err) return toast.error("Suppression impossible", { description: err.message });
    refresh();
  };

  const open = async (n: AppNotification) => {
    if (isLive && !n.read) await markRead([n.id]);
    if (n.link && n.link.startsWith("/")) navigate(n.link);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Notifications"
        demo={!isLive}
        description={
          isLive
            ? "Value bets et mouvements de cotes sur vos favoris, coups d'envoi, buts et scores finals des rencontres suivies, analyses terminées."
            : "Notifications fictives de la démonstration (lecture seule)."
        }
        action={
          <div className="flex flex-wrap gap-2">
            {isLive && unread.length > 0 && (
              <Button variant="secondary" size="sm" onClick={() => markRead(unread.map((n) => n.id))}>
                <CheckCheck /> Tout marquer comme lu
              </Button>
            )}
            {isLive && read.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => remove(read.map((n) => n.id))}>
                <Trash2 /> Supprimer les lues
              </Button>
            )}
            <Button asChild variant="ghost" size="sm">
              <Link to="/parametres">
                <Settings2 /> Préférences
              </Link>
            </Button>
          </div>
        }
      />
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrer par type">
        {KINDS.map((k) => {
          const n = k.id === "all" ? data.length : data.filter((x) => x.kind === k.id).length;
          return (
            <button
              key={k.id}
              type="button"
              aria-pressed={kind === k.id}
              onClick={() => setKind(k.id)}
              className={cn(
                "rounded-full border px-3 py-1 text-[13px] transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                kind === k.id ? "border-primary/50 bg-primary/10 text-foreground" : "text-muted-foreground hover:bg-muted",
              )}
            >
              {k.label} <span className="tabular text-muted-foreground">{n}</span>
            </button>
          );
        })}
      </div>
      <section className="panel overflow-hidden">
        {isLoading ? (
          <div className="space-y-2 p-5">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : isError ? (
          <ErrorState error={error} onRetry={() => refetch()} className="m-5" />
        ) : shown.length ? (
          <ul className="divide-y">
            {shown.map((n) => {
              const Icon = ICONS[n.kind] ?? Bell;
              const clickable = Boolean(n.link && n.link.startsWith("/"));
              return (
                <li key={n.id} className={cn("flex items-start gap-3 px-5 py-4", !n.read && "bg-primary/[0.04]")}>
                  <span className={cn("mt-2 size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-primary")} aria-hidden />
                  <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <div className="min-w-0 flex-1">
                    {clickable ? (
                      <button type="button" onClick={() => open(n)} className="text-left text-sm font-medium hover:text-primary hover:underline">
                        {n.title}
                      </button>
                    ) : (
                      <p className="text-sm font-medium">{n.title}</p>
                    )}
                    {n.body && <p className="mt-0.5 text-sm text-muted-foreground">{n.body}</p>}
                    <p className="mt-1 text-[12px] text-muted-foreground/80">
                      {formatRelative(n.createdAt)}
                      {!n.read && <span className="sr-only"> (non lue)</span>}
                    </p>
                  </div>
                  {isLive && (
                    <div className="flex shrink-0 gap-1">
                      {!n.read && (
                        <Button variant="ghost" size="sm" onClick={() => markRead([n.id])}>
                          Marquer comme lu
                        </Button>
                      )}
                      <Button variant="ghost" size="icon" onClick={() => remove([n.id])} aria-label="Supprimer la notification">
                        <Trash2 />
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState icon={Bell} title={kind === "all" ? "Aucune notification" : "Aucune notification de ce type"}>
            Suivez une rencontre, une équipe (fiche du match ou page Matchs en direct) ou une compétition (Favoris) pour recevoir ses alertes.
          </EmptyState>
        )}
      </section>
    </div>
  );
}
