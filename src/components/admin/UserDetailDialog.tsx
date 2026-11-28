import { Ban, LoaderCircle, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ErrorState } from "@/components/common/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { PlanTier } from "@/services/account";
import { formatXof, ORDER_STATUS_LABELS, type OrderStatus } from "@/services/billing";
import { supabase } from "@/services/supabase/client";
import { formatDateShort, formatDateTime, formatRelative } from "@/lib/format";

interface Detail {
  profile: {
    id: string;
    email: string | null;
    display_name: string | null;
    country: string | null;
    created_at: string;
    suspended_at: string | null;
    suspended_reason: string | null;
  } | null;
  last_sign_in_at: string | null;
  roles: string[];
  subscriptions: { plan_id: PlanTier; status: string; start: string | null; end: string | null; provider: string | null; created_at: string }[];
  orders: {
    id: string;
    reference: string;
    plan_id: string;
    months: number;
    amount_xof: number;
    status: OrderStatus;
    created_at: string;
    provider: string;
  }[];
  usage_today: Record<string, number>;
  minutes_today: number;
  responsible_gaming: { self_excluded_until: string | null; daily_session_limit_minutes: number | null; pending_effective_at: string | null } | null;
  favorites: number;
  audit: { action: string; created_at: string; details: Record<string, unknown> }[];
}

const PLAN_LABELS: Record<PlanTier, string> = { free: "Free", starter: "Starter", premium: "Premium", expert: "Expert" };

function db() {
  if (!supabase) throw new Error("Supabase n'est pas configuré.");
  return supabase;
}

export function UserDetailDialog({
  userId,
  isSelf,
  onClose,
  onChanged,
}: {
  userId: string;
  isSelf: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const detail = useQuery({
    queryKey: ["admin", "user", userId],
    queryFn: async () => {
      const { data, error } = await db().rpc("admin_user_detail", { _target: userId });
      if (error) throw new Error(error.message);
      return data as unknown as Detail;
    },
  });
  const [plan, setPlan] = useState<PlanTier>("starter");
  const [duration, setDuration] = useState("30");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const d = detail.data;
  const current = d?.subscriptions.find((s) => ["active", "trialing", "past_due"].includes(s.status) && (!s.end || new Date(s.end) > new Date()));
  const isAdmin = d?.roles.includes("admin") ?? false;
  const excludedUntil =
    d?.responsible_gaming?.self_excluded_until && new Date(d.responsible_gaming.self_excluded_until) > new Date()
      ? d.responsible_gaming.self_excluded_until
      : null;

  const run = async (fn: () => Promise<{ error: { message: string } | null }>, ok: string) => {
    setBusy(true);
    const { error } = await fn();
    setBusy(false);
    if (error) return void toast.error("Action impossible", { description: error.message });
    toast.success(ok);
    setReason("");
    void detail.refetch();
    onChanged();
  };

  const grant = () =>
    run(
      async () =>
        db().rpc("admin_set_plan", {
          _target: userId,
          _plan: plan,
          ...(duration && plan !== "free" ? { _period_end: new Date(Date.now() + Number(duration) * 86_400_000).toISOString() } : {}),
        }),
      `Offre ${PLAN_LABELS[plan]} attribuée`,
    );

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto p-6">
        <DialogTitle className="text-lg font-semibold">{d?.profile?.display_name ?? d?.profile?.email ?? "Compte"}</DialogTitle>
        <DialogDescription className="mt-1 text-sm text-muted-foreground">{d?.profile?.email ?? ""}</DialogDescription>
        {detail.isLoading && <Skeleton className="mt-5 h-60" />}
        {detail.isError && <ErrorState error={detail.error} onRetry={() => detail.refetch()} className="mt-5" />}
        {d?.profile && (
          <div className="mt-5 space-y-6 text-sm">
            <div className="flex flex-wrap gap-2">
              {d.profile.suspended_at ? <Badge variant="danger">Suspendu</Badge> : <Badge variant="success">Actif</Badge>}
              {isAdmin && <Badge variant="primary">Administrateur</Badge>}
              {excludedUntil && <Badge variant="warning">Auto-exclu jusqu'au {formatDateShort(excludedUntil)}</Badge>}
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5">
              <dt className="text-muted-foreground">Inscription</dt>
              <dd>{formatDateTime(d.profile.created_at)}</dd>
              <dt className="text-muted-foreground">Dernière connexion</dt>
              <dd>{d.last_sign_in_at ? formatRelative(d.last_sign_in_at) : "—"}</dd>
              <dt className="text-muted-foreground">Offre en cours</dt>
              <dd>
                {current ? PLAN_LABELS[current.plan_id] : "Free"}
                {current?.end && <span className="text-muted-foreground"> · jusqu'au {formatDateShort(current.end)}</span>}
                {current && !current.end && current.plan_id !== "free" && <span className="text-muted-foreground"> · sans échéance</span>}
              </dd>
              <dt className="text-muted-foreground">Aujourd'hui</dt>
              <dd>
                {d.minutes_today} min ·{" "}
                {Object.entries(d.usage_today)
                  .map(([k, v]) => `${k.replace(/_per_day$/, "").replace(/_/g, " ")} ${v}`)
                  .join(" · ") || "aucun quota consommé"}
              </dd>
              <dt className="text-muted-foreground">Favoris</dt>
              <dd>{d.favorites}</dd>
            </dl>

            <section>
              <h3 className="font-medium">Attribuer une offre</h3>
              <p className="mt-0.5 text-[12px] text-muted-foreground">
                Sans paiement (geste commercial, test). Remplace l'offre en cours ; inscrit au journal d'audit.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Select value={plan} onChange={(e) => setPlan(e.target.value as PlanTier)} aria-label="Offre">
                  {(Object.keys(PLAN_LABELS) as PlanTier[]).map((p) => (
                    <option key={p} value={p}>
                      {PLAN_LABELS[p]}
                    </option>
                  ))}
                </Select>
                <Select value={duration} onChange={(e) => setDuration(e.target.value)} aria-label="Durée" disabled={plan === "free"}>
                  <option value="30">30 jours</option>
                  <option value="90">90 jours</option>
                  <option value="365">365 jours</option>
                  <option value="">Sans échéance</option>
                </Select>
                <Button variant="secondary" size="sm" className="h-9" onClick={grant} disabled={busy}>
                  {busy ? <LoaderCircle className="animate-spin" /> : <ShieldCheck />} Attribuer
                </Button>
              </div>
            </section>

            <section>
              <h3 className="font-medium">{d.profile.suspended_at ? "Suspension" : "Suspendre le compte"}</h3>
              {d.profile.suspended_at ? (
                <div className="mt-2 space-y-2">
                  <p className="text-[13px]">
                    Depuis le {formatDateTime(d.profile.suspended_at)} · motif : {d.profile.suspended_reason ?? "—"}
                  </p>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    onClick={() => run(async () => db().rpc("admin_set_suspension", { _target: userId, _suspend: false }), "Compte réactivé")}
                  >
                    Réactiver le compte
                  </Button>
                </div>
              ) : isSelf || isAdmin ? (
                <p className="mt-1 text-[13px] text-muted-foreground">
                  {isSelf ? "Vous ne pouvez pas suspendre votre propre compte." : "Retirez d'abord le rôle administrateur pour suspendre ce compte."}
                </p>
              ) : (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Motif communiqué à l'utilisateur"
                    maxLength={300}
                    className="h-9 min-w-[240px] flex-1"
                  />
                  <Button
                    variant="destructive"
                    size="sm"
                    className="h-9"
                    disabled={busy || reason.trim().length < 3}
                    onClick={() =>
                      run(async () => db().rpc("admin_set_suspension", { _target: userId, _suspend: true, _reason: reason }), "Compte suspendu")
                    }
                  >
                    <Ban /> Suspendre
                  </Button>
                </div>
              )}
              <p className="mt-1 text-[12px] text-muted-foreground">La suspension bloque aussi la connexion (Supabase Auth) et tous les quotas.</p>
            </section>

            <section>
              <h3 className="font-medium">Commandes</h3>
              {d.orders.length === 0 ? (
                <p className="mt-1 text-[13px] text-muted-foreground">Aucune commande.</p>
              ) : (
                <ul className="mt-2 divide-y rounded-md border">
                  {d.orders.map((o) => (
                    <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[13px]">
                      <span>
                        {formatDateTime(o.created_at)} · <span className="capitalize">{o.plan_id}</span> {o.months} × 30 j
                      </span>
                      <span className="tabular">
                        {formatXof(o.amount_xof)} · {ORDER_STATUS_LABELS[o.status]}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <h3 className="font-medium">Historique des offres</h3>
              <ul className="mt-2 space-y-1 text-[13px]">
                {d.subscriptions.map((s, i) => (
                  <li key={i} className="flex flex-wrap justify-between gap-2">
                    <span>
                      {PLAN_LABELS[s.plan_id]} · {s.status}
                      {s.provider ? ` · ${s.provider}` : ""}
                    </span>
                    <span className="text-muted-foreground">
                      {s.start ? formatDateShort(s.start) : formatDateShort(s.created_at)} → {s.end ? formatDateShort(s.end) : "sans échéance"}
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            {d.audit.length > 0 && (
              <section>
                <h3 className="font-medium">Journal du compte</h3>
                <ul className="mt-2 space-y-1 text-[13px]">
                  {d.audit.map((a, i) => (
                    <li key={i} className="flex flex-wrap justify-between gap-2">
                      <span>{a.action}</span>
                      <span className="text-muted-foreground">{formatDateTime(a.created_at)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
