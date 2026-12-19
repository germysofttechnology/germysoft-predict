import type { Account, AccountPlan, PlanQuotas, PlanTier } from "@/services/account";

/**
 * Compte fictif de la démonstration : profil, offre, quotas et abonnement.
 * Rien n'est enregistré : les écrans affichent ces valeurs sans les écrire.
 */

const QUOTAS: Record<PlanTier, PlanQuotas> = {
  free: { ai_analyses_per_day: 0, combinations_per_day: 3, simulations_per_day: 3, simulation_max_iterations: 10_000, favorites_max: 3 },
  starter: { ai_analyses_per_day: 5, combinations_per_day: 20, simulations_per_day: 20, simulation_max_iterations: 10_000, favorites_max: 10 },
  premium: { ai_analyses_per_day: 30, combinations_per_day: 100, simulations_per_day: 100, simulation_max_iterations: 50_000, favorites_max: 25 },
  expert: { ai_analyses_per_day: 150, combinations_per_day: 500, simulations_per_day: 500, simulation_max_iterations: 100_000, favorites_max: 100 },
};

const PLAN_META: Record<PlanTier, Pick<AccountPlan, "name" | "rank" | "description" | "monthly_price_xof" | "features">> = {
  free: { name: "Free", rank: 1, description: "Découverte", monthly_price_xof: 0, features: ["Matchs du jour", "Dashboard"] },
  starter: { name: "Starter", rank: 2, description: "Pour commencer", monthly_price_xof: 5000, features: ["Analyses IA", "Combinaisons"] },
  premium: {
    name: "Premium",
    rank: 3,
    description: "Pour analyser en profondeur",
    monthly_price_xof: 20000,
    features: ["Consensus IA", "Value bets", "Simulateur"],
  },
  expert: {
    name: "Expert",
    rank: 4,
    description: "Pour les usages intensifs",
    monthly_price_xof: 45000,
    features: ["Tous les modules", "Quotas élevés"],
  },
};

const daysFromNow = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

export function demoAccount(role: "premium" | "admin"): Account {
  const plan: PlanTier = "premium";
  const isAdmin = role === "admin";
  return {
    profile: {
      id: `demo-${role}`,
      display_name: isAdmin ? "Admin démo" : "Analyste démo",
      email: isAdmin ? "admin.demo@germysoft.local" : "analyste.demo@germysoft.local",
      country: "Côte d'Ivoire",
      timezone: "Africa/Abidjan",
      locale: "fr-FR",
      created_at: daysFromNow(-86),
      updated_at: daysFromNow(-1),
      age_confirmed_at: daysFromNow(-86),
      terms_accepted_at: daysFromNow(-86),
      suspended_at: null,
      suspended_reason: null,
      notification_prefs: { odds_alerts: true, match_updates: true, analysis_done: true, email: false },
    },
    plan: { id: isAdmin ? "expert" : plan, ...PLAN_META[isAdmin ? "expert" : plan], quotas: QUOTAS[isAdmin ? "expert" : plan] },
    staff_roles: isAdmin ? ["admin"] : [],
    usage_today: { ai_analyses_per_day: 4, combinations_per_day: 6, simulations_per_day: 2 },
    responsible_gaming: null,
    subscription: {
      plan_id: isAdmin ? "expert" : plan,
      status: "active",
      current_period_start: daysFromNow(-12),
      current_period_end: daysFromNow(18),
      provider: null,
    },
    minutes_today: 64,
  };
}

/** Catalogue fictif des offres, pour la page Abonnements en démo. */
export function demoPlans(): AccountPlan[] {
  return (["free", "starter", "premium", "expert"] as PlanTier[]).map((t) => ({ id: t, ...PLAN_META[t], quotas: QUOTAS[t] }));
}
