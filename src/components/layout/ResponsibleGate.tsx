import { Ban, LogOut, RefreshCw, ShieldAlert, Timer } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { LogoMark } from "@/components/brand/Logo";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/providers/AuthProvider";
import { formatDateLong, formatTime } from "@/lib/format";
import { supabase } from "@/services/supabase/client";

function GateScreen({
  icon,
  tone,
  title,
  children,
  actions,
}: {
  icon: ReactNode;
  tone: "warning" | "danger";
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  const { signOut } = useAuth();
  return (
    <div className="grid min-h-screen place-items-center px-5">
      <div className="max-w-md text-center">
        <LogoMark className="mx-auto size-12" />
        <div
          className={
            tone === "warning"
              ? "mx-auto mt-8 grid size-12 place-items-center rounded-full border border-warning/30 bg-warning/10 text-warning"
              : "mx-auto mt-8 grid size-12 place-items-center rounded-full border border-destructive/30 bg-destructive/10 text-destructive"
          }
        >
          {icon}
        </div>
        <h1 className="mt-4 text-xl font-semibold">{title}</h1>
        <div className="mt-2 space-y-3 text-sm text-muted-foreground">{children}</div>
        <div className="mt-8 flex flex-wrap justify-center gap-2">
          {actions}
          <Button variant="secondary" onClick={() => signOut()}>
            <LogOut /> Se déconnecter
          </Button>
        </div>
        <p className="mt-6 text-[12px] text-muted-foreground">
          <Link to="/jeu-responsable" className="underline-offset-4 hover:underline">
            Jeu responsable
          </Link>
          {" · "}
          <Link to="/conditions" className="underline-offset-4 hover:underline">
            Conditions d'utilisation
          </Link>
        </p>
      </div>
    </div>
  );
}

/** Écran affiché pendant une auto-exclusion active : l'application est inaccessible. */
export function SelfExcludedScreen({ until }: { until: string }) {
  return (
    <GateScreen icon={<ShieldAlert className="size-6" />} tone="warning" title="Auto-exclusion en cours">
      <p>
        Vous avez choisi de suspendre l'accès à votre compte jusqu'au {formatDateLong(new Date(until))} à {formatTime(until)}. Cette décision ne peut
        pas être levée avant son terme.
      </p>
      <p>Si le jeu prend trop de place dans votre vie, parlez-en à un proche, à un médecin ou à une association d'aide aux joueurs.</p>
    </GateScreen>
  );
}

/** Compte suspendu par un administrateur : la connexion est aussi bloquée par Supabase Auth. */
export function SuspendedScreen({ reason }: { reason: string | null }) {
  return (
    <GateScreen icon={<Ban className="size-6" />} tone="danger" title="Compte suspendu">
      <p>L'accès à ce compte a été suspendu par l'équipe GermySoft-Technology.</p>
      {reason && <p className="rounded-md border bg-muted/40 px-3 py-2 text-left text-foreground/90">Motif : {reason}</p>}
      <p>Pour toute question, contactez le support à l'adresse indiquée dans les mentions légales.</p>
    </GateScreen>
  );
}

/** Limite quotidienne choisie par l'utilisateur atteinte (temps compté par le serveur sur tous les appareils). */
export function DailyLimitScreen({ limit }: { limit: number }) {
  const { refreshAccount } = useAuth();
  return (
    <GateScreen
      icon={<Timer className="size-6" />}
      tone="warning"
      title="Limite quotidienne atteinte"
      actions={
        <Button variant="ghost" onClick={() => refreshAccount()}>
          <RefreshCw /> Vérifier à nouveau
        </Button>
      }
    >
      <p>
        Vous avez utilisé GermySoft-Predict {limit} minutes aujourd'hui, la limite que vous vous êtes fixée. L'accès reprendra demain à minuit (UTC).
      </p>
      <p>Une limite ne peut être relevée qu'après un délai de réflexion, depuis votre profil.</p>
    </GateScreen>
  );
}

/**
 * Temps d'utilisation : une minute est comptée par le serveur (rg_heartbeat) pour chaque minute d'onglet visible,
 * au plus une fois toutes les 50 secondes quel que soit le nombre d'onglets ou d'appareils.
 * Affiche le rappel choisi et recharge le compte quand la limite est atteinte (l'écran de limite prend alors le relais).
 */
export function UsageReminder() {
  const { session, refreshAccount } = useAuth();
  const userId = session?.mode === "live" ? session.user.id : null;
  const last = useRef<{ minutes: number; reality: number | null; limit: number | null } | null>(null);

  useEffect(() => {
    if (!userId || !supabase) return;
    const client = supabase;
    let stopped = false;
    const beat = async () => {
      if (stopped || document.visibilityState !== "visible") return;
      const { data, error } = await client.rpc("rg_heartbeat");
      if (error || !data || typeof data !== "object" || Array.isArray(data)) return;
      const hb = data as { minutes: number; limit: number | null; reality: number | null; reached: boolean };
      const prev = last.current;
      last.current = { minutes: hb.minutes, reality: hb.reality, limit: hb.limit };
      if (hb.reality && prev && hb.minutes > prev.minutes && hb.minutes % hb.reality === 0) {
        toast.info(`Vous utilisez GermySoft-Predict depuis ${hb.minutes} min aujourd'hui.`, { description: "Pensez à faire une pause." });
      }
      if (hb.reached || (prev && prev.limit !== hb.limit)) await refreshAccount();
    };
    const id = window.setInterval(beat, 60_000);
    return () => {
      stopped = true;
      window.clearInterval(id);
    };
  }, [userId, refreshAccount]);

  return null;
}
