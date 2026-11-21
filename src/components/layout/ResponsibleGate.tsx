import { LogOut, ShieldAlert, Timer } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { LogoMark } from "@/components/brand/Logo";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/providers/AuthProvider";
import { capitalize, formatDateLong, formatTime } from "@/lib/format";
import { safeStorage } from "@/lib/utils";

/** Écran affiché pendant une auto-exclusion active : l'application est inaccessible. */
export function SelfExcludedScreen({ until }: { until: string }) {
  const { signOut } = useAuth();
  const d = new Date(until);
  return (
    <div className="grid min-h-screen place-items-center px-5">
      <div className="max-w-md text-center">
        <LogoMark className="mx-auto size-12" />
        <div className="mx-auto mt-8 grid size-12 place-items-center rounded-full border border-warning/30 bg-warning/10">
          <ShieldAlert className="size-6 text-warning" />
        </div>
        <h1 className="mt-4 text-xl font-semibold">Auto-exclusion en cours</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Vous avez choisi de suspendre l'accès à votre compte jusqu'au {formatDateLong(d)} à {formatTime(until)}. Cette décision ne peut pas être
          levée avant son terme.
        </p>
        <p className="mt-4 text-sm text-muted-foreground">
          Si le jeu prend trop de place dans votre vie, parlez-en à un proche, à un médecin ou à une association d'aide aux joueurs.
        </p>
        <Button variant="secondary" className="mt-8" onClick={() => signOut()}>
          <LogOut /> Se déconnecter
        </Button>
      </div>
    </div>
  );
}

/**
 * Rappels de temps et limite quotidienne choisis par l'utilisateur (profil › jeu responsable).
 * Le temps est compté par minute d'onglet visible, par jour et par compte.
 */
export function UsageReminder() {
  const { session, account, signOut } = useAuth();
  const [limitReached, setLimitReached] = useState(false);
  const rg = account?.responsible_gaming;
  const reality = rg?.reality_check_minutes ?? null;
  const limit = rg?.daily_session_limit_minutes ?? null;
  const userId = session?.mode === "live" ? session.user.id : null;
  const limitRef = useRef(limit);
  limitRef.current = limit;

  useEffect(() => {
    if (!userId || (!reality && !limit)) return;
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      const day = new Date().toISOString().slice(0, 10);
      const key = `gsp-usage-${userId}-${day}`;
      const minutes = Number(safeStorage.get(key) ?? "0") + 1;
      safeStorage.set(key, String(minutes));
      if (reality && minutes % reality === 0) {
        toast.info(`Vous utilisez GermySoft-Predict depuis ${minutes} min aujourd'hui.`, { description: "Pensez à faire une pause." });
      }
      const lim = limitRef.current;
      if (lim && minutes >= lim && safeStorage.get(`${key}-limit-shown`) !== "1") {
        safeStorage.set(`${key}-limit-shown`, "1");
        setLimitReached(true);
      }
    };
    const id = window.setInterval(tick, 60_000);
    return () => window.clearInterval(id);
  }, [userId, reality, limit]);

  return (
    <Dialog open={limitReached} onOpenChange={setLimitReached}>
      <DialogContent className="max-w-md p-6">
        <div className="grid size-10 place-items-center rounded-full border border-warning/30 bg-warning/10">
          <Timer className="size-5 text-warning" />
        </div>
        <DialogTitle className="mt-4 text-lg font-semibold">Limite quotidienne atteinte</DialogTitle>
        <DialogDescription className="mt-2 text-sm text-muted-foreground">
          Vous avez atteint la limite de {limit} minutes que vous vous êtes fixée pour {capitalize(formatDateLong(new Date()).split(" ")[0])}. Nous
          vous conseillons de vous arrêter pour aujourd'hui.
        </DialogDescription>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setLimitReached(false)}>
            Continuer
          </Button>
          <Button onClick={() => signOut()}>
            <LogOut /> Me déconnecter
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
