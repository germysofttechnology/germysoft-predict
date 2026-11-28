import { Copy, LoaderCircle, PlugZap, RefreshCw, Save, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { ErrorState } from "@/components/common/states";
import { StatusPill } from "@/components/common/StatusPill";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { env } from "@/config/env";
import { QUOTA_LABELS, type AccountPlan, type PlanQuotas, type PlanTier } from "@/services/account";
import {
  BillingError,
  formatXof,
  ORDER_STATUS_LABELS,
  type OrderStatus,
  type PaymentOrder,
  paymentHealth,
  PROVIDER_LABELS,
  reconcilePayments,
} from "@/services/billing";
import { supabase } from "@/services/supabase/client";
import type { Json } from "@/services/supabase/types";
import type { ProviderState } from "@/types/domain";
import { formatDateTime, formatRelative } from "@/lib/format";

function db() {
  if (!supabase) throw new Error("Supabase n'est pas configuré.");
  return supabase;
}

interface Overview {
  days: number;
  settings: { provider: string | null; durations: number[]; reminderDays: number; pendingHours: number };
  providers: {
    id: "cinetpay" | "paystack";
    name: string;
    state: ProviderState;
    message: string | null;
    last_checked_at: string | null;
    last_latency_ms: number | null;
  }[];
  paid: { count: number; amount_xof: number };
  refunded: { count: number; amount_xof: number };
  by_plan: Record<string, { count: number; amount_xof: number }>;
  by_status: Record<string, number>;
  active_paid: Record<string, number>;
  expiring_7d: number;
  last_event_at: string | null;
  maintenance: { reminded: number; expired: number; orders_expired: number; at: string } | null;
}

const QUOTA_KEYS: (keyof PlanQuotas)[] = [
  "ai_analyses_per_day",
  "combinations_per_day",
  "simulations_per_day",
  "simulation_max_iterations",
  "favorites_max",
];
const DURATION_CHOICES = [1, 3, 6, 12];
const STATUS_VARIANT: Record<OrderStatus, "neutral" | "primary" | "success" | "warning" | "danger"> = {
  created: "neutral",
  pending: "warning",
  paid: "success",
  failed: "danger",
  cancelled: "neutral",
  expired: "neutral",
  refunded: "primary",
};

const errorMessage = (e: unknown) => (e instanceof BillingError || e instanceof Error ? e.message : String(e));

export function BillingAdmin() {
  const qc = useQueryClient();
  const [days, setDays] = useState(30);
  const overview = useQuery({
    queryKey: ["admin", "billing", days],
    queryFn: async () => {
      const { data, error } = await db().rpc("admin_billing_overview", { _days: days });
      if (error) throw new Error(error.message);
      return data as unknown as Overview;
    },
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin", "billing"] });
  const o = overview.data;

  return (
    <div className="space-y-5">
      <Panel>
        <PanelHeader
          title="Revenus mesurés"
          description="Calculés uniquement sur les commandes réellement payées, vérifiées auprès du prestataire."
          action={
            <Select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Période">
              {[7, 30, 90, 365].map((d) => (
                <option key={d} value={d}>
                  {d === 365 ? "12 mois" : `${d} jours`}
                </option>
              ))}
            </Select>
          }
        />
        {overview.isLoading && <Skeleton className="m-5 h-24" />}
        {overview.isError && <ErrorState error={overview.error} onRetry={() => overview.refetch()} className="m-5" />}
        {o && (
          <div className="grid gap-px border-t bg-border sm:grid-cols-2 xl:grid-cols-4">
            <Stat label="Encaissé" value={formatXof(o.paid.amount_xof)} hint={`${o.paid.count} paiement${o.paid.count > 1 ? "s" : ""}`} />
            <Stat
              label="Remboursé"
              value={formatXof(o.refunded.amount_xof)}
              hint={`${o.refunded.count} commande${o.refunded.count > 1 ? "s" : ""}`}
            />
            <Stat
              label="Abonnés payants actifs"
              value={String(Object.values(o.active_paid).reduce((a, b) => a + b, 0))}
              hint={
                Object.entries(o.active_paid)
                  .map(([p, n]) => `${p} ${n}`)
                  .join(" · ") || "aucun"
              }
            />
            <Stat
              label="Échéances sous 7 jours"
              value={String(o.expiring_7d)}
              hint={o.maintenance ? `Maintenance ${formatRelative(o.maintenance.at)}` : "Maintenance jamais exécutée"}
            />
          </div>
        )}
        {o && Object.keys(o.by_status).length > 0 && (
          <p className="border-t px-5 py-3 text-[13px] text-muted-foreground">
            Commandes créées sur la période :{" "}
            {Object.entries(o.by_status)
              .map(([s, n]) => `${ORDER_STATUS_LABELS[s as OrderStatus] ?? s} ${n}`)
              .join(" · ")}
          </p>
        )}
      </Panel>

      {o && <ProvidersPanel overview={o} onChanged={refresh} />}
      <PlansPanel />
      <OrdersPanel onChanged={refresh} />
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="bg-panel px-5 py-4">
      <p className="text-[12px] text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular">{value}</p>
      {hint && <p className="mt-0.5 truncate text-[12px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

const SECRETS: Record<string, string> = {
  cinetpay: "CINETPAY_API_KEY, CINETPAY_SITE_ID, CINETPAY_SECRET_KEY",
  paystack: "PAYSTACK_SECRET_KEY",
};

function ProvidersPanel({ overview, onChanged }: { overview: Overview; onChanged: () => void }) {
  const [testing, setTesting] = useState<string | null>(null);
  const [provider, setProvider] = useState(overview.settings.provider ?? "");
  const [durations, setDurations] = useState<number[]>(overview.settings.durations);
  const [reminder, setReminder] = useState(String(overview.settings.reminderDays));
  const [pending, setPending] = useState(String(overview.settings.pendingHours));
  const [saving, setSaving] = useState(false);
  const [reconciling, setReconciling] = useState(false);

  const test = async (id: "cinetpay" | "paystack") => {
    setTesting(id);
    try {
      const r = await paymentHealth(id);
      toast.success(`${PROVIDER_LABELS[id]} : connecté`, { description: r.message });
    } catch (e) {
      toast.error(`${PROVIDER_LABELS[id]} : test échoué`, { description: errorMessage(e) });
    } finally {
      setTesting(null);
      onChanged();
    }
  };

  const save = async () => {
    setSaving(true);
    const { error } = await db().rpc("admin_set_billing_settings", {
      _settings: {
        provider: provider || null,
        durations: [...durations].sort((a, b) => a - b),
        reminderDays: Number(reminder),
        pendingHours: Number(pending),
      } as unknown as Json,
    });
    setSaving(false);
    if (error) return void toast.error("Enregistrement impossible", { description: error.message });
    toast.success("Réglages de paiement enregistrés");
    onChanged();
  };

  const reconcile = async () => {
    setReconciling(true);
    try {
      const r = await reconcilePayments();
      toast.info(`${r.checked} commande(s) vérifiée(s) : ${r.paid} payée(s), ${r.failed} échouée(s), ${r.pending} en attente.`, {
        description: r.errors.length ? r.errors.join(" ; ") : undefined,
      });
    } catch (e) {
      toast.error("Vérification impossible", { description: errorMessage(e) });
    } finally {
      setReconciling(false);
      onChanged();
    }
  };

  const copy = (text: string) => navigator.clipboard?.writeText(text).then(() => toast.success("Adresse copiée"));
  const active = overview.providers.find((p) => p.id === provider);

  return (
    <Panel>
      <PanelHeader
        title="Prestataire de paiement"
        description="Le paiement n'est proposé aux utilisateurs qu'une fois le prestataire choisi ET son test de connexion réussi."
        action={
          <Button variant="secondary" size="sm" onClick={reconcile} disabled={reconciling}>
            <RefreshCw className={reconciling ? "animate-spin" : undefined} /> Vérifier les commandes en attente
          </Button>
        }
      />
      <div className="grid gap-4 border-t p-5 lg:grid-cols-2">
        {overview.providers.map((p) => {
          const hook = `${env.supabaseUrl}/functions/v1/payments?provider=${p.id}`;
          return (
            <div key={p.id} className="rounded-lg border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">{p.name}</p>
                <StatusPill state={p.state} />
              </div>
              <p className="mt-2 text-[13px] text-muted-foreground">{p.message ?? "—"}</p>
              <p className="mt-1 text-[12px] text-muted-foreground">
                {p.last_checked_at
                  ? `Dernier test ${formatRelative(p.last_checked_at)}${p.last_latency_ms != null ? ` · ${p.last_latency_ms} ms` : ""}`
                  : "Jamais testé"}
              </p>
              <p className="mt-3 text-[12px] text-muted-foreground">Secrets Supabase : {SECRETS[p.id]}</p>
              <div className="mt-2 flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 text-[11px]">{hook}</code>
                <Button variant="ghost" size="icon" onClick={() => copy(hook)} aria-label={`Copier l'adresse de notification ${p.name}`}>
                  <Copy />
                </Button>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {p.id === "paystack"
                  ? "À déclarer comme « Webhook URL » dans le tableau de bord Paystack."
                  : "Transmise automatiquement à CinetPay à chaque paiement."}
              </p>
              <Button className="mt-3" variant="secondary" size="sm" onClick={() => test(p.id)} disabled={testing === p.id}>
                {testing === p.id ? <LoaderCircle className="animate-spin" /> : <PlugZap />} Tester la connexion
              </Button>
            </div>
          );
        })}
      </div>
      <div className="grid gap-4 border-t p-5 sm:grid-cols-2 xl:grid-cols-4">
        <label className="space-y-1.5 text-sm">
          <span className="font-medium">Prestataire actif</span>
          <Select value={provider} onChange={(e) => setProvider(e.target.value)} className="h-10 w-full">
            <option value="">Aucun (paiement désactivé)</option>
            <option value="cinetpay">CinetPay</option>
            <option value="paystack">Paystack</option>
          </Select>
          {active && active.state !== "connected" && (
            <span className="block text-[12px] text-warning">Pas encore connecté : le paiement restera indisponible.</span>
          )}
        </label>
        <fieldset className="space-y-1.5 text-sm">
          <legend className="font-medium">Durées proposées</legend>
          <div className="flex flex-wrap gap-3 pt-1.5">
            {DURATION_CHOICES.map((d) => (
              <label key={d} className="flex items-center gap-1.5 text-[13px]">
                <input
                  type="checkbox"
                  className="size-4 accent-[#2563EB]"
                  checked={durations.includes(d)}
                  onChange={(e) => setDurations((cur) => (e.target.checked ? [...cur, d] : cur.filter((x) => x !== d)))}
                />
                {d} mois
              </label>
            ))}
          </div>
        </fieldset>
        <label className="space-y-1.5 text-sm">
          <span className="font-medium">Rappel avant échéance (jours)</span>
          <Input type="number" min={1} max={14} value={reminder} onChange={(e) => setReminder(e.target.value)} />
        </label>
        <label className="space-y-1.5 text-sm">
          <span className="font-medium">Expiration d'une commande non payée (h)</span>
          <Input type="number" min={1} max={72} value={pending} onChange={(e) => setPending(e.target.value)} />
        </label>
      </div>
      <div className="flex justify-end border-t px-5 py-3">
        <Button onClick={save} disabled={saving || durations.length === 0}>
          {saving ? <LoaderCircle className="animate-spin" /> : <Save />} Enregistrer
        </Button>
      </div>
    </Panel>
  );
}

function PlansPanel() {
  const plans = useQuery({
    queryKey: ["admin", "plans"],
    queryFn: async () => {
      const { data, error } = await db()
        .from("plans")
        .select("id, name, rank, description, monthly_price_xof, quotas, features, active")
        .order("rank");
      if (error) throw new Error(error.message);
      return data as unknown as (AccountPlan & { active: boolean })[];
    },
  });
  return (
    <Panel>
      <PanelHeader
        title="Offres"
        description="Prix en FCFA pour 30 jours (au moins 100, multiple de 5). Un prix vide affiche « Prix à venir » et bloque l'achat."
      />
      {plans.isLoading && <Skeleton className="m-5 h-40" />}
      {plans.isError && <ErrorState error={plans.error} onRetry={() => plans.refetch()} className="m-5" />}
      {plans.data && (
        <div className="grid gap-4 border-t p-5 lg:grid-cols-2">
          {plans.data.map((p) => (
            <PlanEditor key={p.id} plan={p} onSaved={() => plans.refetch()} />
          ))}
        </div>
      )}
    </Panel>
  );
}

function PlanEditor({ plan, onSaved }: { plan: AccountPlan & { active: boolean }; onSaved: () => void }) {
  const [price, setPrice] = useState(plan.monthly_price_xof != null ? String(plan.monthly_price_xof) : "");
  const [active, setActive] = useState(plan.active);
  const [description, setDescription] = useState(plan.description);
  const [features, setFeatures] = useState(plan.features.join("\n"));
  const [quotas, setQuotas] = useState<Record<string, string>>(Object.fromEntries(QUOTA_KEYS.map((k) => [k, String(plan.quotas[k] ?? 0)])));
  const [saving, setSaving] = useState(false);
  const isFree = plan.id === "free";

  useEffect(() => {
    setPrice(plan.monthly_price_xof != null ? String(plan.monthly_price_xof) : "");
    setActive(plan.active);
  }, [plan.monthly_price_xof, plan.active]);

  const save = async () => {
    const patch: Record<string, unknown> = {
      active,
      description: description.trim(),
      features: features
        .split("\n")
        .map((f) => f.trim())
        .filter(Boolean),
      quotas: Object.fromEntries(QUOTA_KEYS.map((k) => [k, Number(quotas[k])])),
    };
    if (!isFree) patch.monthly_price_xof = price.trim() === "" ? null : Number(price);
    setSaving(true);
    const { error } = await db().rpc("admin_update_plan", { _plan: plan.id as PlanTier, _patch: patch as unknown as Json });
    setSaving(false);
    if (error) return void toast.error(`Offre ${plan.name} : enregistrement impossible`, { description: error.message });
    toast.success(`Offre ${plan.name} enregistrée`);
    onSaved();
  };

  return (
    <div className="rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">{plan.name}</p>
        <label className="flex items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            className="size-4 accent-[#2563EB]"
            checked={active}
            disabled={isFree}
            onChange={(e) => setActive(e.target.checked)}
          />
          Proposée
        </label>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-[13px]">
          <span className="text-muted-foreground">Prix (FCFA / 30 jours)</span>
          <Input
            type="number"
            min={100}
            step={5}
            value={isFree ? "0" : price}
            disabled={isFree}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="Prix à venir"
          />
        </label>
        <label className="space-y-1 text-[13px] sm:col-span-2">
          <span className="text-muted-foreground">Description</span>
          <Input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} />
        </label>
        <label className="space-y-1 text-[13px] sm:col-span-2">
          <span className="text-muted-foreground">Fonctionnalités (une par ligne)</span>
          <textarea
            value={features}
            onChange={(e) => setFeatures(e.target.value)}
            rows={4}
            className="w-full rounded-md border border-input bg-background/60 px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-ring"
          />
        </label>
        {QUOTA_KEYS.map((k) => (
          <label key={k} className="space-y-1 text-[13px]">
            <span className="text-muted-foreground">{QUOTA_LABELS[k]}</span>
            <Input type="number" min={0} value={quotas[k]} onChange={(e) => setQuotas((q) => ({ ...q, [k]: e.target.value }))} />
          </label>
        ))}
      </div>
      <div className="mt-3 flex justify-end">
        <Button size="sm" onClick={save} disabled={saving}>
          {saving ? <LoaderCircle className="animate-spin" /> : <Save />} Enregistrer {plan.name}
        </Button>
      </div>
    </div>
  );
}

const PAGE = 25;

function OrdersPanel({ onChanged }: { onChanged: () => void }) {
  const [status, setStatus] = useState<"" | OrderStatus>("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [refund, setRefund] = useState<PaymentOrder | null>(null);
  const orders = useQuery({
    queryKey: ["admin", "billing", "orders", status, search, page],
    queryFn: async () => {
      let q = db().from("payment_orders").select("*", { count: "exact" }).order("created_at", { ascending: false });
      if (status) q = q.eq("status", status);
      const term = search.trim();
      if (term) q = term.toUpperCase().startsWith("GSP") ? q.ilike("reference", `${term.toUpperCase()}%`) : q.ilike("buyer_email", `%${term}%`);
      const { data, error, count } = await q.range(page * PAGE, page * PAGE + PAGE - 1);
      if (error) throw new Error(error.message);
      return { rows: data ?? [], count: count ?? 0 };
    },
  });
  const pages = Math.max(1, Math.ceil((orders.data?.count ?? 0) / PAGE));

  return (
    <Panel>
      <PanelHeader
        title="Commandes"
        description={orders.data ? `${orders.data.count} commande${orders.data.count > 1 ? "s" : ""}` : undefined}
        action={
          <div className="flex flex-wrap gap-2">
            <Input
              value={search}
              onChange={(e) => (setSearch(e.target.value), setPage(0))}
              placeholder="Référence GSP… ou e-mail"
              className="h-9 w-52"
            />
            <Select value={status} onChange={(e) => (setStatus(e.target.value as OrderStatus | ""), setPage(0))} aria-label="Statut">
              <option value="">Tous les statuts</option>
              {(Object.keys(ORDER_STATUS_LABELS) as OrderStatus[]).map((s) => (
                <option key={s} value={s}>
                  {ORDER_STATUS_LABELS[s]}
                </option>
              ))}
            </Select>
          </div>
        }
      />
      {orders.isLoading && <Skeleton className="m-5 h-24" />}
      {orders.isError && <ErrorState error={orders.error} onRetry={() => orders.refetch()} className="m-5" />}
      {orders.data && orders.data.rows.length === 0 && <p className="border-t px-5 py-6 text-sm text-muted-foreground">Aucune commande.</p>}
      {orders.data && orders.data.rows.length > 0 && (
        <div className="scrollbar-thin relative overflow-x-auto border-t">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-2.5 pl-5 pr-3 font-normal">Date</th>
                <th className="px-3 py-2.5 font-normal">Client</th>
                <th className="px-3 py-2.5 font-normal">Offre</th>
                <th className="px-3 py-2.5 text-right font-normal">Montant</th>
                <th className="px-3 py-2.5 font-normal">Prestataire</th>
                <th className="px-3 py-2.5 font-normal">Statut</th>
                <th className="py-2.5 pl-3 pr-5 font-normal">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {orders.data.rows.map((o) => (
                <tr key={o.id} className="border-t align-top">
                  <td className="py-3 pl-5 pr-3 whitespace-nowrap">
                    {formatDateTime(o.created_at)}
                    <span className="block text-[12px] text-muted-foreground">{o.reference}</span>
                  </td>
                  <td className="px-3 py-3">
                    {o.buyer_name ?? "—"}
                    <span className="block text-[12px] text-muted-foreground">{o.buyer_email ?? (o.user_id ? "" : "compte supprimé")}</span>
                  </td>
                  <td className="px-3 py-3 capitalize">
                    {o.plan_id} · {o.months} × 30 j
                  </td>
                  <td className="px-3 py-3 text-right tabular whitespace-nowrap">{formatXof(o.amount_xof)}</td>
                  <td className="px-3 py-3">
                    {PROVIDER_LABELS[o.provider]}
                    {o.payment_method && <span className="block text-[12px] text-muted-foreground">{o.payment_method}</span>}
                  </td>
                  <td className="px-3 py-3">
                    <Badge variant={STATUS_VARIANT[o.status]}>{ORDER_STATUS_LABELS[o.status]}</Badge>
                    {(o.failure_reason || o.refund_note) && (
                      <span className="mt-1 block max-w-[240px] text-[12px] text-muted-foreground">{o.refund_note ?? o.failure_reason}</span>
                    )}
                  </td>
                  <td className="py-3 pl-3 pr-5 text-right">
                    {o.status === "paid" && (
                      <Button variant="ghost" size="sm" onClick={() => setRefund(o)}>
                        <Undo2 /> Remboursée
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 border-t px-5 py-3 text-[13px]">
          <Button variant="ghost" size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
            Précédent
          </Button>
          <span className="tabular text-muted-foreground">
            Page {page + 1} / {pages}
          </span>
          <Button variant="ghost" size="sm" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>
            Suivant
          </Button>
        </div>
      )}
      {refund && (
        <RefundDialog
          order={refund}
          onClose={() => setRefund(null)}
          onDone={() => {
            setRefund(null);
            void orders.refetch();
            onChanged();
          }}
        />
      )}
    </Panel>
  );
}

function RefundDialog({ order, onClose, onDone }: { order: PaymentOrder; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    const { data, error } = await db().rpc("admin_payment_refund", { _order: order.id, _note: note });
    setBusy(false);
    if (error) return void toast.error("Enregistrement impossible", { description: error.message });
    const revoked = (data as { subscription_revoked?: boolean } | null)?.subscription_revoked;
    toast.success("Remboursement enregistré", {
      description: revoked ? "La période accordée par cette commande a été retirée." : "Aucune période en cours à retirer.",
    });
    onDone();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-md p-6">
        <DialogTitle className="text-lg font-semibold">Marquer la commande remboursée</DialogTitle>
        <DialogDescription className="mt-2 text-sm text-muted-foreground">
          Effectuez d'abord le remboursement de {formatXof(order.amount_xof)} depuis le tableau de bord {PROVIDER_LABELS[order.provider]}. Cette
          action l'enregistre, retire la période d'abonnement accordée par la commande si elle est en cours, et est inscrite au journal d'audit.
        </DialogDescription>
        <label className="mt-4 block space-y-1.5 text-sm">
          <span className="font-medium">Référence ou motif du remboursement</span>
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Ex. remboursement CinetPay n° …" />
        </label>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Annuler
          </Button>
          <Button variant="destructive" onClick={submit} disabled={busy || note.trim().length < 3}>
            {busy ? <LoaderCircle className="animate-spin" /> : <Undo2 />} Enregistrer le remboursement
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
