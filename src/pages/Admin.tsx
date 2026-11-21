import { ShieldCheck } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader";
import { AccountRequired } from "@/components/common/AccountRequired";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { StatusPill } from "@/components/common/StatusPill";
import { ErrorState } from "@/components/common/states";
import { Input, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { findNavItem } from "@/config/navigation";
import { useAuth } from "@/providers/AuthProvider";
import { supabase } from "@/services/supabase/client";
import type { PlanTier } from "@/services/account";
import { formatDateTime, formatRelative } from "@/lib/format";

const PLANS: PlanTier[] = ["free", "starter", "premium", "expert"];
const PLAN_LABELS: Record<PlanTier, string> = { free: "Free", starter: "Starter", premium: "Premium", expert: "Expert" };
const KIND_LABELS: Record<string, string> = { ai: "IA", engine: "Moteur", sports_data: "Données sportives", odds: "Cotes" };

function db() {
  if (!supabase) throw new Error("Supabase n'est pas configuré.");
  return supabase;
}

function useAdminUsers() {
  return useQuery({
    queryKey: ["admin", "users"],
    queryFn: async () => {
      const [profiles, subs, roles] = await Promise.all([
        db().from("profiles").select("id, email, display_name, created_at, age_confirmed_at").order("created_at", { ascending: false }),
        db().from("subscriptions").select("user_id, plan_id, status").in("status", ["active", "trialing", "past_due"]),
        db().from("user_roles").select("user_id, role"),
      ]);
      const err = profiles.error ?? subs.error ?? roles.error;
      if (err) throw new Error(err.message);
      const subRows = subs.data ?? [];
      const roleRows = roles.data ?? [];
      return (profiles.data ?? []).map((p) => ({
        ...p,
        plan: (subRows.find((s) => s.user_id === p.id)?.plan_id ?? "free") as PlanTier,
        roles: roleRows.filter((r) => r.user_id === p.id).map((r) => r.role),
      }));
    },
  });
}

export default function Admin() {
  const { session } = useAuth();
  if (session?.mode !== "live") {
    return (
      <div className="space-y-5">
        <PageHeader title="Administration" demo description={findNavItem("/admin")?.description} />
        <AccountRequired feature="L'administration (utilisateurs, offres, journal d'audit)" />
      </div>
    );
  }
  return <AdminLive />;
}

function AdminLive() {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const users = useAdminUsers();
  const [filter, setFilter] = useState("");
  const providers = useQuery({
    queryKey: ["admin", "providers"],
    queryFn: async () => {
      const { data, error } = await db().from("provider_status").select("*").order("kind");
      if (error) throw new Error(error.message);
      return data;
    },
  });
  const audit = useQuery({
    queryKey: ["admin", "audit"],
    queryFn: async () => {
      const { data, error } = await db().from("audit_logs").select("*").order("created_at", { ascending: false }).limit(15);
      if (error) throw new Error(error.message);
      return data;
    },
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["admin"] });

  const setPlan = async (userId: string, plan: PlanTier) => {
    const { error } = await db().rpc("admin_set_plan", { _target: userId, _plan: plan });
    if (error) return toast.error("Changement d'offre impossible", { description: error.message });
    toast.success(`Offre ${PLAN_LABELS[plan]} attribuée`);
    refresh();
  };

  const setAdmin = async (userId: string, grant: boolean) => {
    const { error } = await db().rpc("admin_set_staff_role", { _target: userId, _role: "admin", _grant: grant });
    if (error) return toast.error("Changement de rôle impossible", { description: error.message });
    toast.success(grant ? "Rôle administrateur attribué" : "Rôle administrateur retiré");
    refresh();
  };

  const rows = (users.data ?? []).filter((u) =>
    [u.email ?? "", u.display_name ?? ""].some((s) => s.toLowerCase().includes(filter.trim().toLowerCase())),
  );
  const emailOf = (id: string | null) => users.data?.find((u) => u.id === id)?.email ?? "système";

  return (
    <div className="space-y-5">
      <PageHeader
        title="Administration"
        description="Gestion des comptes et état des services. Chaque action est vérifiée côté serveur et inscrite au journal d'audit."
      />

      <Panel>
        <PanelHeader
          title="Utilisateurs"
          description={users.data ? `${users.data.length} compte${users.data.length > 1 ? "s" : ""}` : undefined}
          action={<Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filtrer par nom ou e-mail" className="h-9 w-56" />}
        />
        {users.isLoading ? (
          <div className="space-y-2 border-t p-5">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : users.isError ? (
          <ErrorState error={users.error} onRetry={() => users.refetch()} className="m-5" />
        ) : (
          <div className="scrollbar-thin overflow-x-auto border-t">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="py-2.5 pl-5 pr-3 font-normal">Compte</th>
                  <th className="px-3 py-2.5 font-normal">Inscription</th>
                  <th className="px-3 py-2.5 font-normal">Offre</th>
                  <th className="py-2.5 pl-3 pr-5 font-normal">Administrateur</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((u) => {
                  const isSelf = u.id === session?.user.id;
                  const isAdmin = u.roles.includes("admin");
                  return (
                    <tr key={u.id} className="border-t">
                      <td className="py-3 pl-5 pr-3">
                        <p className="font-medium">{u.display_name ?? "Sans nom"}</p>
                        <p className="text-[12px] text-muted-foreground">{u.email ?? "e-mail inconnu"}</p>
                      </td>
                      <td className="px-3 py-3 text-muted-foreground">{formatRelative(u.created_at)}</td>
                      <td className="px-3 py-3">
                        <Select value={u.plan} onChange={(e) => setPlan(u.id, e.target.value as PlanTier)} aria-label={`Offre de ${u.email ?? u.id}`}>
                          {PLANS.map((p) => (
                            <option key={p} value={p}>
                              {PLAN_LABELS[p]}
                            </option>
                          ))}
                        </Select>
                      </td>
                      <td className="py-3 pl-3 pr-5">
                        <label
                          className="flex items-center gap-2 text-[13px]"
                          title={isSelf ? "Vous ne pouvez pas retirer votre propre rôle" : undefined}
                        >
                          <input
                            type="checkbox"
                            checked={isAdmin}
                            disabled={isSelf}
                            onChange={(e) => setAdmin(u.id, e.target.checked)}
                            className="size-4 accent-[#2563EB]"
                          />
                          {isAdmin ? "Oui" : "Non"}
                        </label>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2 [&>*]:min-w-0">
        <Panel>
          <PanelHeader title="Santé des services" description="Fournisseurs IA, données sportives et cotes" />
          {providers.isError ? (
            <ErrorState error={providers.error} className="m-5" />
          ) : (
            <ul className="divide-y border-t">
              {(providers.data ?? []).map((p) => (
                <li key={p.id} className="flex items-start justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">
                      {p.name} <span className="font-normal text-muted-foreground">({KIND_LABELS[p.kind] ?? p.kind})</span>
                    </p>
                    <p className="text-[12px] text-muted-foreground">{p.last_error ?? p.message}</p>
                    {p.last_checked_at && <p className="text-[11px] text-muted-foreground/70">Testé {formatRelative(p.last_checked_at)}</p>}
                  </div>
                  <StatusPill state={p.state} />
                </li>
              ))}
            </ul>
          )}
          <p className="border-t px-5 py-3 text-[13px] text-muted-foreground">
            La configuration des fournisseurs (modèle, limites, test de connexion) arrive avec les phases 3 et 5.
          </p>
        </Panel>

        <Panel>
          <PanelHeader title="Journal d'audit" description="15 dernières actions administratives" />
          {audit.isError ? (
            <ErrorState error={audit.error} className="m-5" />
          ) : audit.data?.length ? (
            <ul className="divide-y border-t">
              {audit.data.map((a) => (
                <li key={a.id} className="px-5 py-3 text-sm">
                  <p>
                    <span className="font-medium">{a.action}</span>{" "}
                    <span className="text-muted-foreground">
                      sur {emailOf(a.entity_id)} par {emailOf(a.actor_id)}
                    </span>
                  </p>
                  <p className="text-[12px] text-muted-foreground">
                    {formatDateTime(a.created_at)}, {JSON.stringify(a.details)}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="flex items-center gap-2 border-t px-5 py-6 text-sm text-muted-foreground">
              <ShieldCheck className="size-4" /> Aucune action enregistrée pour le moment.
            </p>
          )}
        </Panel>
      </div>
    </div>
  );
}
