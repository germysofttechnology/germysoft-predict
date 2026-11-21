import { Check } from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { ErrorState, SetupRequiredState } from "@/components/common/states";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { usePlans } from "@/hooks/useAccountQueries";
import { useAuth } from "@/providers/AuthProvider";
import { QUOTA_LABELS, type PlanQuotas } from "@/services/account";
import { supabase } from "@/services/supabase/client";
import { cn } from "@/lib/utils";

const QUOTA_ORDER: (keyof PlanQuotas)[] = [
  "ai_analyses_per_day",
  "combinations_per_day",
  "simulations_per_day",
  "simulation_max_iterations",
  "favorites_max",
];
const DAILY: (keyof PlanQuotas)[] = ["ai_analyses_per_day", "combinations_per_day", "simulations_per_day"];

const fmt = (n: number) => n.toLocaleString("fr-FR");

export default function Subscriptions() {
  const { session, account } = useAuth();
  const plans = usePlans();
  const current = session?.mode === "live" ? account?.plan.id : undefined;

  if (!supabase) {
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

  return (
    <div className="space-y-5">
      <PageHeader
        title="Abonnements"
        demo={session?.mode === "demo"}
        description="Les quotas sont appliqués par le serveur. Ils se réinitialisent chaque jour à minuit (UTC)."
      />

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
            const isCurrent = p.id === current;
            return (
              <section key={p.id} className={cn("panel flex flex-col p-5", isCurrent && "border-primary ring-1 ring-primary/40")}>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-semibold">{p.name}</h2>
                  {isCurrent && <Badge variant="primary">Votre offre</Badge>}
                </div>
                <p className="mt-1 text-[13px] text-muted-foreground">{p.description}</p>
                <p className="mt-4 text-2xl font-semibold tracking-tight">
                  {p.id === "free" ? "Gratuit" : p.monthly_price_xof != null ? `${fmt(p.monthly_price_xof)} FCFA` : "Prix à venir"}
                  {p.id !== "free" && p.monthly_price_xof != null && <span className="text-sm font-normal text-muted-foreground"> / mois</span>}
                </p>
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
              </section>
            );
          })}
        </div>
      )}

      {account && session?.mode === "live" && (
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

      <p className="text-[13px] text-muted-foreground">
        Le paiement en ligne sera activé en phase 10. En attendant, un administrateur GermySoft-Technology peut attribuer une offre à un compte.
      </p>
    </div>
  );
}
