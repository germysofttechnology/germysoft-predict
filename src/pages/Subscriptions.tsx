import { Check, CircleAlert, ExternalLink, Loader2, Receipt as ReceiptIcon, RefreshCw, ShieldCheck, Wallet } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader";
import { ErrorState, SetupRequiredState } from "@/components/common/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useMyOrders, useMyReceipts, usePlanPrices, usePlans, usePublicPromotions, usePublicSettings } from "@/hooks/useAccountQueries";
import { demoPlans } from "@/services/demo/accountDemo";
import { useAuth } from "@/providers/AuthProvider";
import { type AccountPlan, isSelfExcluded, QUOTA_LABELS, type PlanQuotas, type PlanTier } from "@/services/account";
import {
  BillingError,
  confirmOrder,
  fetchQuote,
  formatXof,
  ORDER_STATUS_LABELS,
  type OrderStatus,
  type PaymentOrder,
  PROVIDER_LABELS,
  type Quote,
  startCheckout,
} from "@/services/billing";
import { supabase } from "@/services/supabase/client";
import { formatDateShort, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

const QUOTA_ORDER: (keyof PlanQuotas)[] = [
  "ai_analyses_per_day",
  "combinations_per_day",
  "simulations_per_day",
  "simulation_max_iterations",
  "favorites_max",
];
const DAILY: (keyof PlanQuotas)[] = ["ai_analyses_per_day", "combinations_per_day", "simulations_per_day"];
const METHODS: Record<string, string> = {
  cinetpay: "Wave, Orange Money, MTN MoMo ou Moov Money",
  paystack: "Wave, Orange Money, MTN MoMo ou carte bancaire",
};
const fmt = (n: number) => n.toLocaleString("fr-FR");

const STATUS_VARIANT: Record<OrderStatus, "neutral" | "primary" | "success" | "warning" | "danger"> = {
  created: "neutral",
  pending: "warning",
  paid: "success",
  failed: "danger",
  cancelled: "neutral",
  expired: "neutral",
  refunded: "primary",
};

const daysLeft = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));

export default function Subscriptions() {
  const { session, account } = useAuth();
  const livePlans = usePlans();
  const settings = usePublicSettings();
  const demo = session?.mode === "demo";
  const planPrices = usePlanPrices();
  const publicPromos = usePublicPromotions();
  const plans = demo ? { data: demoPlans(), isLoading: false, isError: false, error: null, refetch: () => undefined } : livePlans;
  const live = session?.mode === "live";
  const userId = live ? session.user.id : undefined;
  const [checkoutPlan, setCheckoutPlan] = useState<AccountPlan | null>(null);

  if (!supabase && !demo) {
    return (
      <div className="space-y-5">
        <PageHeader title="Abonnements" demo={session?.mode === "demo"} />
        <SetupRequiredState
          setup={{
            setupRequired: true,
            reason: "Les offres sont lues en base de données, inaccessible depuis cet aperçu.",
            steps: ["Ouvrir l'application déployée avec Supabase."],
          }}
        />
      </div>
    );
  }

  const billing = settings.data?.billing;
  const withAccount = live || demo;
  const current = withAccount ? account?.plan : undefined;
  const sub = withAccount ? (account?.subscription ?? null) : null;
  const excluded = live ? isSelfExcluded(account) : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Abonnements"
        demo={session?.mode === "demo"}
        description="Prépayé, sans prélèvement automatique : chaque mois acheté vaut 30 jours. Les quotas sont appliqués par le serveur et se renouvellent chaque jour à minuit (UTC)."
      />

      {live && <PaymentReturn />}

      {withAccount && current && (
        <section className="panel flex flex-wrap items-center gap-x-6 gap-y-3 p-5">
          <div className="grid size-10 place-items-center rounded-full border bg-muted">
            <ShieldCheck className="size-5 text-primary" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] text-muted-foreground">Votre offre</p>
            <p className="text-lg font-semibold">{current.name}</p>
          </div>
          <div className="text-sm">
            {current.id === "free" ? (
              <span className="text-muted-foreground">Offre gratuite, sans échéance</span>
            ) : sub?.current_period_end ? (
              <span>
                Active jusqu'au <strong>{formatDateShort(sub.current_period_end)}</strong>{" "}
                <span className="text-muted-foreground">({daysLeft(sub.current_period_end)} jours restants)</span>
              </span>
            ) : (
              <span className="text-muted-foreground">Attribuée sans échéance par un administrateur</span>
            )}
          </div>
        </section>
      )}

      {demo ? (
        <p className="flex items-start gap-2 rounded-panel border bg-muted/30 px-4 py-3 text-[13px] text-muted-foreground">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          Mode démonstration : les offres et les quotas sont fictifs. Aucun paiement n'est déclenché et aucun prestataire n'est appelé.
        </p>
      ) : (
        <PaymentAvailability loading={settings.isLoading} available={billing?.available ?? false} provider={billing?.provider ?? null} />
      )}

      {plans.isLoading && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-80 rounded-panel" />
          ))}
        </div>
      )}
      {plans.isError && <ErrorState error={plans.error} onRetry={() => plans.refetch()} />}

      {plans.data && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4 [&>*]:min-w-0">
          {plans.data.map((p) => {
            const isCurrent = p.id === current?.id;
            const purchasable = p.id !== "free" && p.monthly_price_xof != null;
            // Prix par durée : ligne publiée, sinon prix d'un mois × nombre de mois (même règle que le serveur).
            const durationLines =
              purchasable && !demo
                ? (settings.data?.billing?.durations ?? [])
                    .filter((m) => m > 1)
                    .map((m) => {
                      const row = planPrices.data?.find((r) => r.plan_id === p.id && r.months === m);
                      return { months: m, price: row?.price_xof ?? (p.monthly_price_xof ?? 0) * m };
                    })
                : [];
            // Promotions en cours pour cette offre (réelles uniquement ; la remise est appliquée au paiement, jamais affichée en montant)
            const planPromos = !demo && purchasable ? (publicPromos.data ?? []).filter((o) => o.plan_id === p.id) : [];
            const lower = Boolean(current && current.id !== "free" && p.id !== "free" && p.rank < current.rank && sub?.current_period_end);
            let disabledReason: string | null = null;
            if (demo) disabledReason = "Démo : aucun paiement";
            else if (!live) disabledReason = "Compte requis pour souscrire";
            else if (excluded) disabledReason = "Indisponible pendant une auto-exclusion";
            else if (!billing?.available) disabledReason = "Paiement en ligne pas encore activé";
            else if (lower) disabledReason = "Disponible à l'échéance de votre offre";
            return (
              <section key={p.id} className={cn("panel flex flex-col p-5", isCurrent && "border-primary ring-1 ring-primary/40")}>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-semibold">{p.name}</h2>
                  {isCurrent && <Badge variant="primary">Votre offre</Badge>}
                </div>
                <p className="mt-1 text-[13px] text-muted-foreground">{p.description}</p>
                <p className="mt-4 text-2xl font-semibold tracking-tight">
                  {p.id === "free" ? "Gratuit" : p.monthly_price_xof != null ? formatXof(p.monthly_price_xof) : "Prix à venir"}
                  {purchasable && <span className="text-sm font-normal text-muted-foreground"> / 30 jours</span>}
                </p>
                {durationLines.length > 0 && (
                  <ul className="mt-2 space-y-0.5 text-[13px] text-muted-foreground">
                    {durationLines.map((l) => (
                      <li key={l.months} className="tabular">
                        {l.months} mois : {formatXof(l.price)}
                      </li>
                    ))}
                  </ul>
                )}
                {planPromos.length > 0 && (
                  <ul className="mt-3 space-y-1 rounded-md bg-success/10 px-3 py-2 text-[13px] text-success">
                    {planPromos.map((o, i) => (
                      <li key={`${o.label}-${i}`}>
                        {o.label} : −{o.percent} % {o.months ? `sur ${o.months} mois` : "sur toutes les durées"}, jusqu'au{" "}
                        {formatDateShort(o.ends_at)}
                      </li>
                    ))}
                  </ul>
                )}
                <ul className="mt-4 space-y-2 text-sm">
                  {p.features.map((f) => (
                    <li key={f} className="flex gap-2">
                      <Check className="mt-0.5 size-4 shrink-0 text-success" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
                <dl className="mt-auto space-y-1.5 border-t pt-4 text-[13px]">
                  {QUOTA_ORDER.map((k) => (
                    <div key={k} className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">{QUOTA_LABELS[k]}</dt>
                      <dd className="tabular">{fmt(p.quotas[k])}</dd>
                    </div>
                  ))}
                </dl>
                {purchasable && (
                  <div className="mt-4">
                    <Button
                      className="w-full"
                      variant={isCurrent ? "secondary" : "default"}
                      disabled={Boolean(disabledReason)}
                      onClick={() => setCheckoutPlan(p)}
                    >
                      <Wallet /> {isCurrent ? "Prolonger" : "Choisir cette offre"}
                    </Button>
                    {disabledReason && <p className="mt-1.5 text-center text-[12px] text-muted-foreground">{disabledReason}</p>}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {account && withAccount && (
        <section className="panel p-5">
          <h2 className="text-[15px] font-semibold">Consommation du jour</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            {DAILY.map((k) => {
              const used = account.usage_today[k] ?? 0;
              const limit = account.plan.quotas[k];
              const ratio = limit ? Math.min(1, used / limit) : 1;
              return (
                <div key={k}>
                  <div className="flex justify-between text-[13px]">
                    <span className="text-muted-foreground">{QUOTA_LABELS[k]}</span>
                    <span className="tabular">
                      {used} / {fmt(limit)}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn("h-full rounded-full", ratio >= 1 ? "bg-warning" : "bg-cyan")}
                      style={{ width: `${limit ? ratio * 100 : 100}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {live && <PaymentHistory userId={userId} />}

      {checkoutPlan && billing && (
        <CheckoutDialog plan={checkoutPlan} durations={billing.durations} provider={billing.provider ?? null} onClose={() => setCheckoutPlan(null)} />
      )}
    </div>
  );
}

function PaymentAvailability({ loading, available, provider }: { loading: boolean; available: boolean; provider: string | null }) {
  if (loading) return <Skeleton className="h-14 rounded-panel" />;
  if (!available) {
    return (
      <p className="flex items-start gap-2 rounded-panel border bg-muted/30 px-4 py-3 text-[13px] text-muted-foreground">
        <CircleAlert className="mt-0.5 size-4 shrink-0" />
        Le paiement en ligne n'est pas encore activé : il ne le sera qu'après un test de connexion réussi avec le prestataire de paiement. En
        attendant, un administrateur GermySoft-Technology peut attribuer une offre à votre compte.
      </p>
    );
  }
  return (
    <p className="flex items-start gap-2 rounded-panel border border-success/25 bg-success/[0.06] px-4 py-3 text-[13px]">
      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" />
      <span>
        Paiement sécurisé sur la page de {provider ? (PROVIDER_LABELS[provider] ?? provider) : "notre prestataire"} (
        {provider ? METHODS[provider] : "Mobile Money"}). GermySoft-Predict ne voit ni ne conserve vos codes de paiement. L'offre est activée dès que
        le prestataire confirme le paiement.
      </span>
    </p>
  );
}

function CheckoutDialog({
  plan,
  durations,
  provider,
  onClose,
}: {
  plan: AccountPlan;
  durations: number[];
  provider: string | null;
  onClose: () => void;
}) {
  const [months, setMonths] = useState(durations[0] ?? 1);
  const [busy, setBusy] = useState(false);
  const quote = useQuery({ queryKey: ["quote", plan.id, months], queryFn: () => fetchQuote(plan.id as PlanTier, months), staleTime: 30_000 });
  const q: Quote | undefined = quote.data;

  const pay = async () => {
    setBusy(true);
    try {
      const r = await startCheckout(plan.id as PlanTier, months);
      window.location.assign(r.url);
    } catch (e) {
      setBusy(false);
      toast.error("Paiement impossible", { description: e instanceof BillingError ? e.message : (e as Error).message });
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-lg p-6">
        <DialogTitle className="text-lg font-semibold">Offre {plan.name}</DialogTitle>
        <DialogDescription className="mt-1 text-sm text-muted-foreground">Choisissez la durée. Aucun renouvellement automatique.</DialogDescription>

        <div role="radiogroup" aria-label="Durée" className="mt-5 grid grid-cols-3 gap-2">
          {durations.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={m === months}
              onClick={() => setMonths(m)}
              className={cn(
                "rounded-md border px-3 py-2.5 text-left text-sm transition-colors",
                m === months ? "border-primary bg-primary/10 ring-1 ring-primary/40" : "hover:bg-muted",
              )}
            >
              <span className="block font-medium">{m} mois</span>
              <span className="block text-[12px] text-muted-foreground tabular">{m * 30} jours</span>
            </button>
          ))}
        </div>

        <div className="mt-5 min-h-[124px] rounded-md border bg-muted/20 p-4 text-sm">
          {quote.isLoading && <Skeleton className="h-20" />}
          {quote.isError && <p className="text-destructive">{(quote.error as Error).message}</p>}
          {q && !q.ok && (
            <p className="flex items-start gap-2 text-warning">
              <CircleAlert className="mt-0.5 size-4 shrink-0" /> {q.message}
            </p>
          )}
          {q?.ok && (
            <div className="space-y-2">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-muted-foreground">Montant</span>
                <span className="text-xl font-semibold tabular">{formatXof(q.amount_xof)}</span>
              </div>
              <p className="text-[13px]">
                {q.mode === "new" && <>Début immédiat, fin le {formatDateShort(q.period_end!)}.</>}
                {q.mode === "extend" && <>Ajouté à votre offre en cours : nouvelle échéance le {formatDateShort(q.period_end!)}.</>}
                {q.mode === "upgrade" && (
                  <>
                    Passage immédiat à {q.plan_name}. Les jours restants de votre offre actuelle sont convertis au prorata des prix : {q.credit_days}{" "}
                    jour{(q.credit_days ?? 0) > 1 ? "s" : ""} ajouté{(q.credit_days ?? 0) > 1 ? "s" : ""}. Fin le {formatDateShort(q.period_end!)}.
                  </>
                )}
              </p>
              <p className="text-[12px] text-muted-foreground">
                Dates indicatives calculées maintenant ; la période définitive part de la confirmation du paiement.
              </p>
            </div>
          )}
        </div>

        <p className="mt-4 text-[12px] leading-relaxed text-muted-foreground">
          Vous allez être redirigé vers {provider ? (PROVIDER_LABELS[provider] ?? provider) : "le prestataire"} pour payer par{" "}
          {provider ? METHODS[provider] : "Mobile Money"}. Un abonnement donne accès à des analyses statistiques : il ne garantit aucun gain. En
          payant, vous acceptez les{" "}
          <Link to="/conditions" className="underline underline-offset-2" target="_blank">
            conditions générales
          </Link>
          .
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Annuler
          </Button>
          <Button onClick={pay} disabled={!q?.ok || busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Wallet />} {q?.ok ? `Payer ${formatXof(q.amount_xof)}` : "Payer"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Retour depuis la page du prestataire : le statut est relu côté serveur, jamais déduit de l'adresse. */
function PaymentReturn() {
  const [params, setParams] = useSearchParams();
  const orderId = params.get("commande");
  const { refreshAccount } = useAuth();
  const qc = useQueryClient();
  const [state, setState] = useState<{ status: OrderStatus | "checking" | "error"; message?: string; receipt?: string | null } | null>(null);
  const tries = useRef(0);

  useEffect(() => {
    if (!orderId) return;
    let cancelled = false;
    tries.current = 0;
    setState({ status: "checking" });
    const check = async () => {
      try {
        const r = await confirmOrder(orderId);
        if (cancelled) return;
        setState({ status: r.status, receipt: r.receipt ?? null });
        if (r.status === "paid") {
          await refreshAccount();
          void qc.invalidateQueries({ queryKey: ["payment-orders"] });
          void qc.invalidateQueries({ queryKey: ["receipts"] });
          return;
        }
        if ((r.status === "pending" || r.status === "created") && ++tries.current < 6) window.setTimeout(check, 5000);
      } catch (e) {
        if (!cancelled) setState({ status: "error", message: (e as Error).message });
      }
    };
    void check();
    return () => {
      cancelled = true;
    };
  }, [orderId, refreshAccount, qc]);

  if (!orderId || !state) return null;
  const close = () => {
    params.delete("commande");
    setParams(params, { replace: true });
  };
  const tone =
    state.status === "paid"
      ? "border-success/30 bg-success/[0.07]"
      : state.status === "checking" || state.status === "pending"
        ? "border-warning/30 bg-warning/[0.06]"
        : "border-destructive/30 bg-destructive/[0.06]";
  return (
    <section className={cn("panel flex flex-wrap items-start gap-3 p-4", tone)} aria-live="polite">
      {state.status === "checking" || state.status === "pending" || state.status === "created" ? (
        <Loader2 className="mt-0.5 size-5 shrink-0 animate-spin text-warning" />
      ) : state.status === "paid" ? (
        <Check className="mt-0.5 size-5 shrink-0 text-success" />
      ) : (
        <CircleAlert className="mt-0.5 size-5 shrink-0 text-destructive" />
      )}
      <div className="min-w-0 flex-1 text-sm">
        {state.status === "checking" && <p>Vérification du paiement auprès du prestataire…</p>}
        {state.status === "paid" && (
          <p className="font-medium">Paiement confirmé : votre offre est active.{state.receipt ? ` Reçu ${state.receipt}.` : ""}</p>
        )}
        {(state.status === "pending" || state.status === "created") && (
          <p>
            Paiement pas encore confirmé par l'opérateur. Si vous avez validé l'opération sur votre téléphone, la confirmation arrive en général en
            quelques minutes ; une vérification automatique a lieu toutes les 10 minutes.
          </p>
        )}
        {(state.status === "failed" || state.status === "cancelled" || state.status === "expired") && (
          <p>Paiement {ORDER_STATUS_LABELS[state.status].toLowerCase()} : aucun montant n'a été pris en compte pour cette commande.</p>
        )}
        {state.status === "error" && <p>{state.message}</p>}
      </div>
      <Button variant="ghost" size="sm" onClick={close}>
        Fermer
      </Button>
    </section>
  );
}

function PaymentHistory({ userId }: { userId: string | undefined }) {
  const orders = useMyOrders(userId);
  const receipts = useMyReceipts(userId);
  const qc = useQueryClient();
  const [checking, setChecking] = useState<string | null>(null);
  const receiptByOrder = useMemo(() => new Map((receipts.data ?? []).map((r) => [r.order_id, r])), [receipts.data]);

  const verify = async (o: PaymentOrder) => {
    setChecking(o.id);
    try {
      const r = await confirmOrder(o.id);
      toast.info(`Commande ${o.reference} : ${ORDER_STATUS_LABELS[r.status].toLowerCase()}.`);
      void qc.invalidateQueries({ queryKey: ["payment-orders"] });
      void qc.invalidateQueries({ queryKey: ["receipts"] });
    } catch (e) {
      toast.error("Vérification impossible", { description: (e as Error).message });
    } finally {
      setChecking(null);
    }
  };

  return (
    <section className="panel p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold">Mes paiements</h2>
        <ReceiptIcon className="size-4 text-muted-foreground" />
      </div>
      {orders.isLoading && <Skeleton className="mt-4 h-20" />}
      {orders.isError && <ErrorState error={orders.error} onRetry={() => orders.refetch()} className="mt-4" />}
      {orders.data && orders.data.length === 0 && <p className="mt-3 text-sm text-muted-foreground">Aucun paiement pour le moment.</p>}
      {orders.data && orders.data.length > 0 && (
        <div tabIndex={0} className="relative mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b text-left text-[12px] text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Date</th>
                <th className="py-2 pr-3 font-medium">Offre</th>
                <th className="py-2 pr-3 text-right font-medium">Montant</th>
                <th className="py-2 pr-3 font-medium">Statut</th>
                <th className="py-2 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {orders.data.map((o) => {
                const receipt = receiptByOrder.get(o.id);
                return (
                  <tr key={o.id} className="border-b last:border-0">
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatDateTime(o.created_at)}</td>
                    <td className="py-2.5 pr-3">
                      <span className="capitalize">{o.plan_id}</span> · {o.months} × 30 j
                      <span className="block text-[12px] text-muted-foreground">{o.reference}</span>
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular whitespace-nowrap">{formatXof(o.amount_xof)}</td>
                    <td className="py-2.5 pr-3">
                      <Badge variant={STATUS_VARIANT[o.status]}>{ORDER_STATUS_LABELS[o.status]}</Badge>
                      {o.failure_reason && o.status !== "paid" && (
                        <span className="mt-1 block max-w-[260px] text-[12px] text-muted-foreground">{o.failure_reason}</span>
                      )}
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      {receipt && (
                        <Button asChild variant="ghost" size="sm">
                          <Link to={`/recu/${receipt.id}`}>
                            <ReceiptIcon /> Reçu
                          </Link>
                        </Button>
                      )}
                      {o.status === "pending" && (
                        <>
                          {o.checkout_url && (
                            <Button asChild variant="ghost" size="sm">
                              <a href={o.checkout_url} rel="noopener noreferrer">
                                <ExternalLink /> Reprendre
                              </a>
                            </Button>
                          )}
                          <Button variant="ghost" size="sm" disabled={checking === o.id} onClick={() => verify(o)}>
                            <RefreshCw className={cn(checking === o.id && "animate-spin")} /> Vérifier
                          </Button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
