import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { env } from "@/config/env";
import { supabase } from "@/services/supabase/client";
import { safeStorage } from "@/lib/utils";
import type { UserRole } from "@/types/domain";

export interface AppUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
}

export interface AppSession {
  mode: "demo" | "live";
  user: AppUser;
}

interface AuthContextValue {
  session: AppSession | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  enterDemo: (role: Extract<UserRole, "premium" | "admin">) => void;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const DEMO_KEY = "gsp-demo-session";

const demoUser = (role: UserRole): AppUser => ({
  id: `demo-${role}`,
  email: role === "admin" ? "admin.demo@germysoft.local" : "analyste.demo@germysoft.local",
  displayName: role === "admin" ? "Admin démo" : "Analyste démo",
  role,
});

/** Traduit les erreurs Supabase Auth les plus courantes. */
function translateAuthError(message: string): string {
  if (/invalid login credentials/i.test(message)) return "Adresse e-mail ou mot de passe incorrect.";
  if (/email not confirmed/i.test(message)) return "Confirmez d'abord votre adresse e-mail via le lien reçu.";
  if (/network|fetch/i.test(message)) return "Impossible de joindre le serveur d'authentification. Vérifiez votre connexion.";
  return message;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AppSession | null>(() => {
    const raw = safeStorage.get(DEMO_KEY);
    if (raw && env.demoEnabled) {
      const role = raw === "admin" ? "admin" : "premium";
      return { mode: "demo", user: demoUser(role) };
    }
    return null;
  });
  const [loading, setLoading] = useState<boolean>(Boolean(supabase) && !session);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      if (data.session) {
        const u = data.session.user;
        // Phase 2 : le rôle sera lu dans la table profiles et vérifié côté serveur (RLS).
        setSession({
          mode: "live",
          user: { id: u.id, email: u.email ?? "", displayName: (u.user_metadata?.full_name as string) || u.email || "Utilisateur", role: "free" },
        });
      }
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession((prev) => {
        if (prev?.mode === "demo") return prev;
        if (!s) return null;
        return {
          mode: "live",
          user: {
            id: s.user.id,
            email: s.user.email ?? "",
            displayName: (s.user.user_metadata?.full_name as string) || s.user.email || "Utilisateur",
            role: "free",
          },
        };
      });
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) return { error: "L'authentification n'est pas configurée sur ce déploiement." };
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error ? translateAuthError(error.message) : null };
  }, []);

  const enterDemo = useCallback((role: Extract<UserRole, "premium" | "admin">) => {
    if (!env.demoEnabled) return;
    safeStorage.set(DEMO_KEY, role);
    setSession({ mode: "demo", user: demoUser(role) });
  }, []);

  const signOut = useCallback(async () => {
    safeStorage.remove(DEMO_KEY);
    if (session?.mode === "live" && supabase) await supabase.auth.signOut();
    setSession(null);
  }, [session]);

  const value = useMemo(() => ({ session, loading, signIn, enterDemo, signOut }), [session, loading, signIn, enterDemo, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth doit être utilisé dans AuthProvider");
  return ctx;
}
