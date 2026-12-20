import { IdCard, ShieldCheck } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader";
import { AccountRequired } from "@/components/common/AccountRequired";
import { SportsDataAdmin } from "@/components/admin/SportsDataAdmin";
import { EngineAdmin } from "@/components/admin/EngineAdmin";
import { AiAdmin } from "@/components/admin/AiAdmin";
import { AlertsAdmin } from "@/components/admin/AlertsAdmin";
import { SettlementAdmin } from "@/components/admin/SettlementAdmin";
import { ConsensusAdmin } from "@/components/admin/ConsensusAdmin";
import { BillingAdmin } from "@/components/admin/BillingAdmin";
import { SettingsAdmin } from "@/components/admin/SettingsAdmin";
import { UserDetailDialog } from "@/components/admin/UserDetailDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { ErrorState } from "@/components/common/states";
import { Input, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { findNavItem } from "@/config/navigation";
import { useAuth } from "@/providers/AuthProvider";
import { supabase } from "@/services/supabase/client";
import type { PlanTier } from "@/services/account";
import { formatDateShort, formatDateTime, formatRelative } from "@/lib/format";

const PLANS: PlanTier[] = ["free", "starter", "premium", "expert"];
const USER_PAGE = 25;
const AUDIT_PAGE = 50;
const AUDIT_KINDS: [string, string][] = [
  ["", "Toutes les actions"],
  ["user", "Comptes"],
  ["plan", "Offres"],
  ["payment", "Paiements"],
  ["settings", "Paramètres"],
  ["role", "Rôles"],
  ["subscription", "Abonnements"],
  ["provider", "Fournisseurs de données"],
  ["engine", "Moteur statistique"],
  ["ai", "IA"],
  ["consensus", "Consensus"],
  ["settlement", "Règlement"],
];
const PLAN_LABELS: Record<PlanTier, string> = { free: "Free", starter: "Starter", premium: "Premium", expert: "Expert" };

function db() {
  if (!supabase) throw new Error("Supabase n'est pas configuré.");
  return supabase;
}

function useAdminUsers() {
  return useQuery({
    queryKey: ["admin", "users"],
    queryFn: async () => {
      const [profiles, subs, roles] = await Promise.all([
        db().from("profiles").select("id, email, display_name, created_at, age_confirmed_at, suspended_at").order("created_at", { ascending: false }),
        db()
          .from("subscriptions")
          .select("user_id, plan_id, status, current_period_end, created_at")
          .in("status", ["active", "trialing", "past_due"])
          .order("created_at", { ascending: false }),
        db().from("user_roles").select("user_id, role"),
      ]);
      const err = profiles.error ?? subs.error ?? roles.error;
      if (err) throw new Error(err.message);
      const subRows = subs.data ?? [];
      const roleRows = roles.data ?? [];
      const now = Date.now();
      return (profiles.data ?? []).map((p) => {
        const sub = subRows.find((s) => s.user_id === p.id && (!s.current_period_end || new Date(s.current_period_end).getTime() > now));
        return {
          ...p,
          plan: (sub?.plan_id ?? "free") as PlanTier,
          periodEnd: sub?.plan_id && sub.plan_id !== "free" ? sub.current_period_end : null,
          roles: roleRows.filter((r) => r.user_id === p.id).map((r) => r.role),
        };
      });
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
  const [tab, setTab] = useState<"users" | "billing" | "sports" | "engine" | "ai" | "alerts" | "settlement" | "settings" | "audit">("users");
  const [planFilter, setPlanFilter] = useState<"" | PlanTier | "suspended">("");
  const [userPage, setUserPage] = useState(0);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [auditPage, setAuditPage] = useState(0);
  const [auditKind, setAuditKind] = useState("");
  const audit = useQuery({
    queryKey: ["admin", "audit", auditPage, auditKind],
    queryFn: async () => {
      let q = db().from("audit_logs").select("*", { count: "exact" }).order("created_at", { ascending: false });
      if (auditKind) q = q.like("action", `${auditKind}.%`);
      const { data, error, count } = await q.range(auditPage * AUDIT_PAGE, auditPage * AUDIT_PAGE + AUDIT_PAGE - 1);
      if (error) throw new Error(error.message);
      return { rows: data ?? [], count: count ?? 0 };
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

  const filtered = (users.data ?? []).filter(
    (u) =>
      [u.email ?? "", u.display_name ?? ""].some((s) => s.toLowerCase().includes(filter.trim().toLowerCase())) &&
      (!planFilter || (planFilter === "suspended" ? Boolean(u.suspended_at) : u.plan === planFilter)),
  );
  const userPages = Math.max(1, Math.ceil(filtered.length / USER_PAGE));
  const rows = filtered.slice(userPage * USER_PAGE, userPage * USER_PAGE + USER_PAGE);
  const auditPages = Math.max(1, Math.ceil((audit.data?.count ?? 0) / AUDIT_PAGE));
  const emailOf = (id: string | null) => users.data?.find((u) => u.id === id)?.email ?? "système";

  return (
    <div className="space-y-5">
      <PageHeader
        title="Administration"
        description="Gestion des comptes et état des services. Chaque action est vérifiée côté serveur et inscrite au journal d'audit."
      />

      <div role="tablist" aria-label="Sections de l'administration" className="flex gap-1 overflow-x-auto border-b">
        {(
          [
            ["users", "Utilisateurs"],
            ["billing", "Offres et paiements"],
            ["sports", "Données sportives"],
            ["engine", "Moteur statistique"],
            ["ai", "IA et consensus"],
            ["alerts", "Alertes et direct"],
            ["settlement", "Règlement"],
            ["settings", "Paramètres"],
            ["audit", "Journal d'audit"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            type="button"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={
              "-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors " +
              (tab === id ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")
            }
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "sports" && <SportsDataAdmin />}
      {tab === "engine" && <EngineAdmin />}
      {tab === "alerts" && <AlertsAdmin />}
      {tab === "settlement" && <SettlementAdmin />}
      {tab === "billing" && <BillingAdmin />}
      {tab === "settings" && <SettingsAdmin />}
      {tab === "ai" && (
        <div className="space-y-5">
          <AiAdmin />
          <ConsensusAdmin />
        </div>
      )}

      {tab === "users" && (
        <Panel>
          <PanelHeader
            title="Utilisateurs"
            description={users.data ? `${users.data.length} compte${users.data.length > 1 ? "s" : ""}` : undefined}
            action={
              <div className="flex flex-wrap gap-2">
                <Input
                  value={filter}
                  onChange={(e) => (setFilter(e.target.value), setUserPage(0))}
                  placeholder="Filtrer par nom ou e-mail"
                  className="h-9 w-56"
                />
                <Select
                  value={planFilter}
                  onChange={(e) => (setPlanFilter(e.target.value as PlanTier | "suspended" | ""), setUserPage(0))}
                  aria-label="Filtrer par offre"
                >
                  <option value="">Toutes les offres</option>
                  {PLANS.map((p) => (
                    <option key={p} value={p}>
                      {PLAN_LABELS[p]}
                    </option>
                  ))}
                  <option value="suspended">Comptes suspendus</option>
                </Select>
              </div>
            }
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
            <div tabIndex={0} className="scrollbar-thin relative overflow-x-auto border-t">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="py-2.5 pl-5 pr-3 font-normal">Compte</th>
                    <th className="px-3 py-2.5 font-normal">Inscription</th>
                    <th className="px-3 py-2.5 font-normal">Offre</th>
                    <th className="px-3 py-2.5 font-normal">Administrateur</th>
                    <th className="py-2.5 pl-3 pr-5 font-normal">
                      <span className="sr-only">Fiche</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((u) => {
                    const isSelf = u.id === session?.user.id;
                    const isAdmin = u.roles.includes("admin");
                    return (
                      <tr key={u.id} className="border-t">
                        <td className="py-3 pl-5 pr-3">
                          <p className="font-medium">
                            {u.display_name ?? "Sans nom"}{" "}
                            {u.suspended_at && (
                              <Badge variant="danger" className="ml-1">
                                Suspendu
                              </Badge>
                            )}
                          </p>
                          <p className="text-[12px] text-muted-foreground">{u.email ?? "e-mail inconnu"}</p>
                        </td>
                        <td className="px-3 py-3 text-muted-foreground">{formatRelative(u.created_at)}</td>
                        <td className="px-3 py-3">
                          <Select
                            value={u.plan}
                            onChange={(e) => setPlan(u.id, e.target.value as PlanTier)}
                            aria-label={`Offre de ${u.email ?? u.id}`}
                          >
                            {PLANS.map((p) => (
                              <option key={p} value={p}>
                                {PLAN_LABELS[p]}
                              </option>
                            ))}
                          </Select>
                          {u.periodEnd && <p className="mt-1 text-[12px] text-muted-foreground">jusqu'au {formatDateShort(u.periodEnd)}</p>}
                        </td>
                        <td className="px-3 py-3">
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
                        <td className="py-3 pl-3 pr-5 text-right">
                          <Button variant="ghost" size="sm" onClick={() => setDetailId(u.id)}>
                            <IdCard /> Fiche
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {userPages > 1 && (
            <div className="flex items-center justify-end gap-2 border-t px-5 py-3 text-[13px]">
              <Button variant="ghost" size="sm" disabled={userPage === 0} onClick={() => setUserPage((p) => p - 1)}>
                Précédent
              </Button>
              <span className="tabular text-muted-foreground">
                Page {userPage + 1} / {userPages}
              </span>
              <Button variant="ghost" size="sm" disabled={userPage + 1 >= userPages} onClick={() => setUserPage((p) => p + 1)}>
                Suivant
              </Button>
            </div>
          )}
          <p className="border-t px-5 py-3 text-[12px] text-muted-foreground">
            Le menu Offre attribue l'offre sans échéance. Pour une durée limitée, une suspension ou le détail des paiements, ouvrez la fiche du
            compte.
          </p>
        </Panel>
      )}
      {detailId && (
        <UserDetailDialog userId={detailId} isSelf={detailId === session?.user.id} onClose={() => setDetailId(null)} onChanged={refresh} />
      )}

      {tab === "audit" && (
        <div className="grid grid-cols-1 items-start gap-5 [&>*]:min-w-0">
          <Panel>
            <PanelHeader
              title="Journal d'audit"
              description={
                audit.data ? `${audit.data.count} action${audit.data.count > 1 ? "s" : ""} enregistrée${audit.data.count > 1 ? "s" : ""}` : undefined
              }
              action={
                <Select value={auditKind} onChange={(e) => (setAuditKind(e.target.value), setAuditPage(0))} aria-label="Type d'action">
                  {AUDIT_KINDS.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </Select>
              }
            />
            {audit.isError ? (
              <ErrorState error={audit.error} className="m-5" />
            ) : audit.data?.rows.length ? (
              <ul className="divide-y border-t">
                {audit.data.rows.map((a) => (
                  <li key={a.id} className="px-5 py-3 text-sm">
                    <p>
                      <span className="font-medium">{a.action}</span>{" "}
                      <span className="text-muted-foreground">
                        {a.entity_type === "user" || a.entity_type === "subscription"
                          ? `sur ${emailOf(a.entity_id)} `
                          : a.entity_id
                            ? `sur ${a.entity_type} ${a.entity_id} `
                            : ""}
                        par {emailOf(a.actor_id)}
                      </span>
                    </p>
                    <p className="text-[12px] text-muted-foreground">
                      {formatDateTime(a.created_at)}
                      {a.details && typeof a.details === "object" && !Array.isArray(a.details) && Object.keys(a.details).length > 0 && (
                        <>
                          {" · "}
                          {Object.entries(a.details as Record<string, unknown>)
                            .map(([k, v]) => `${k} : ${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
                            .join(" · ")}
                        </>
                      )}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="flex items-center gap-2 border-t px-5 py-6 text-sm text-muted-foreground">
                <ShieldCheck className="size-4" /> Aucune action enregistrée pour le moment.
              </p>
            )}
            {auditPages > 1 && (
              <div className="flex items-center justify-end gap-2 border-t px-5 py-3 text-[13px]">
                <Button variant="ghost" size="sm" disabled={auditPage === 0} onClick={() => setAuditPage((p) => p - 1)}>
                  Plus récentes
                </Button>
                <span className="tabular text-muted-foreground">
                  Page {auditPage + 1} / {auditPages}
                </span>
                <Button variant="ghost" size="sm" disabled={auditPage + 1 >= auditPages} onClick={() => setAuditPage((p) => p + 1)}>
                  Plus anciennes
                </Button>
              </div>
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}
