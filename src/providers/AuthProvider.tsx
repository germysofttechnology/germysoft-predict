import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { env } from "@/config/env";
import { supabase } from "@/services/supabase/client";
import { effectiveRole, parseAccount, type Account } from "@/services/account";
import { safeStorage } from "@/lib/utils";
import { demoAccount } from "@/services/demo/accountDemo";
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

type Result = { error: string | null };

interface AuthContextValue {
  session: AppSession | null;
  account: Account | null;
  loading: boolean;
  /** Vrai quand Supabase a ouvert une session de réinitialisation de mot de passe */
  passwordRecovery: boolean;
  signIn: (email: string, password: string) => Promise<Result>;
  signUp: (input: { email: string; password: string; fullName: string }) => Promise<Result & { needsConfirmation: boolean }>;
  requestPasswordReset: (email: string) => Promise<Result>;
  updatePassword: (password: string) => Promise<Result>;
  refreshAccount: () => Promise<void>;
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
export function translateAuthError(message: string): string {
  if (/invalid login credentials/i.test(message)) return "Adresse e-mail ou mot de passe incorrect.";
  if (/email not confirmed/i.test(message)) return "Confirmez d'abord votre adresse e-mail via le lien reçu.";
  if (/user already registered/i.test(message)) return "Un compte existe déjà avec cette adresse e-mail.";
  if (/password should be at least|weak password/i.test(message)) return "Mot de passe trop faible : 8 caractères minimum, avec lettres et chiffres.";
  if (/rate limit|too many requests/i.test(message)) return "Trop de tentatives. Patientez quelques minutes avant de réessayer.";
  if (/email address .* not authorized|error sending/i.test(message))
    return "L'e-mail de confirmation n'a pas pu être envoyé. Le service d'envoi d'e-mails du projet doit être configuré (SMTP).";
  if (/same password|different from the old/i.test(message)) return "Le nouveau mot de passe doit être différent de l'ancien.";
  if (/user is banned|banned/i.test(message)) return "Ce compte est suspendu. Contactez le support à l'adresse indiquée dans les mentions légales.";
  if (/network|fetch/i.test(message)) return "Impossible de joindre le serveur. Vérifiez votre connexion.";
  return message;
}

function liveUser(s: Session, account: Account | null): AppUser {
  return {
    id: s.user.id,
    email: s.user.email ?? "",
    displayName: account?.profile.display_name || (s.user.user_metadata?.full_name as string) || s.user.email || "Utilisateur",
    role: effectiveRole(account),
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [demoRole, setDemoRole] = useState<UserRole | null>(() => {
    const raw = safeStorage.get(DEMO_KEY);
    return raw && env.demoEnabled ? (raw === "admin" ? "admin" : "premium") : null;
  });
  const [liveSession, setLiveSession] = useState<Session | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(supabase) && !demoRole);
  const [passwordRecovery, setPasswordRecovery] = useState(false);

  const loadAccount = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.rpc("get_my_account");
    if (!error) setAccount(parseAccount(data));
  }, []);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      setLiveSession(data.session);
      if (data.session) await loadAccount();
      if (active) setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "PASSWORD_RECOVERY") setPasswordRecovery(true);
      setLiveSession(s);
      if (!s) setAccount(null);
      // Chargement différé : on ne fait pas d'appel Supabase dans le callback lui-même
      else if (event === "SIGNED_IN" || event === "USER_UPDATED") setTimeout(() => void loadAccount(), 0);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [loadAccount]);

  const session: AppSession | null = useMemo(() => {
    if (demoRole) return { mode: "demo", user: demoUser(demoRole) };
    if (liveSession) return { mode: "live", user: liveUser(liveSession, account) };
    return null;
  }, [demoRole, liveSession, account]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      if (!supabase) return { error: "L'authentification n'est pas configurée sur ce déploiement." };
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (!error) await loadAccount();
      return { error: error ? translateAuthError(error.message) : null };
    },
    [loadAccount],
  );

  const signUp = useCallback(async ({ email, password, fullName }: { email: string; password: string; fullName: string }) => {
    if (!supabase) return { error: "L'inscription n'est pas configurée sur ce déploiement.", needsConfirmation: false };
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: `${window.location.origin}/connexion`,
        // Lu par le trigger handle_new_user : confirmation d'âge et acceptation des conditions
        data: { full_name: fullName, age_confirmed: "true", terms_accepted: "true" },
      },
    });
    if (error) return { error: translateAuthError(error.message), needsConfirmation: false };
    return { error: null, needsConfirmation: !data.session };
  }, []);

  const requestPasswordReset = useCallback(async (email: string) => {
    if (!supabase) return { error: "L'authentification n'est pas configurée sur ce déploiement." };
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reinitialisation` });
    return { error: error ? translateAuthError(error.message) : null };
  }, []);

  const updatePassword = useCallback(async (password: string) => {
    if (!supabase) return { error: "L'authentification n'est pas configurée sur ce déploiement." };
    const { error } = await supabase.auth.updateUser({ password });
    if (!error) setPasswordRecovery(false);
    return { error: error ? translateAuthError(error.message) : null };
  }, []);

  const enterDemo = useCallback((role: Extract<UserRole, "premium" | "admin">) => {
    if (!env.demoEnabled) return;
    safeStorage.set(DEMO_KEY, role);
    setDemoRole(role);
  }, []);

  const signOut = useCallback(async () => {
    if (demoRole) {
      safeStorage.remove(DEMO_KEY);
      setDemoRole(null);
      return;
    }
    if (supabase) await supabase.auth.signOut();
    setAccount(null);
  }, [demoRole]);

  const demoAccountData = useMemo(() => (demoRole === "premium" || demoRole === "admin" ? demoAccount(demoRole) : null), [demoRole]);

  const value = useMemo(
    () => ({
      session,
      account: demoRole ? demoAccountData : account,
      loading,
      passwordRecovery,
      signIn,
      signUp,
      requestPasswordReset,
      updatePassword,
      refreshAccount: loadAccount,
      enterDemo,
      signOut,
    }),
    [
      session,
      demoRole,
      demoAccountData,
      account,
      loading,
      passwordRecovery,
      signIn,
      signUp,
      requestPasswordReset,
      updatePassword,
      loadAccount,
      enterDemo,
      signOut,
    ],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth doit être utilisé dans AuthProvider");
  return ctx;
}
