import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { useAuth } from "@/providers/AuthProvider";
import type { UserRole } from "@/types/domain";
import { EmptyState } from "@/components/common/states";
import { LogoMark } from "@/components/brand/Logo";
import { DailyLimitScreen, SelfExcludedScreen, SuspendedScreen } from "@/components/layout/ResponsibleGate";
import { dailyLimitReached, isSelfExcluded, isSuspended } from "@/services/account";

export function RequireAuth({ children }: { children: ReactNode }) {
  const { session, account, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div className="grid min-h-screen place-items-center">
        <div className="flex flex-col items-center gap-3 text-sm text-muted-foreground">
          <LogoMark className="size-12 animate-pulse" />
          Vérification de la session…
        </div>
      </div>
    );
  }
  if (!session) return <Navigate to="/connexion" replace state={{ from: location.pathname }} />;
  if (session.mode === "live") {
    const suspended = isSuspended(account);
    if (suspended) return <SuspendedScreen reason={suspended.reason} />;
    const excludedUntil = isSelfExcluded(account);
    if (excludedUntil) return <SelfExcludedScreen until={excludedUntil} />;
    const limit = dailyLimitReached(account);
    if (limit) return <DailyLimitScreen limit={limit} />;
  }
  return <>{children}</>;
}

/**
 * Contrôle d'accès côté interface. La vraie protection est appliquée côté
 * serveur (RLS Supabase + vérification du rôle dans les Edge Functions, Phase 2).
 */
export function RequireRole({ roles, children }: { roles: UserRole[]; children: ReactNode }) {
  const { session } = useAuth();
  if (!session || !roles.includes(session.user.role)) {
    return (
      <EmptyState icon={ShieldCheck} title="Accès réservé" className="py-24">
        Cette section est réservée aux administrateurs.
      </EmptyState>
    );
  }
  return <>{children}</>;
}
