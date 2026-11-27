import { KeyRound, Moon, Sun } from "lucide-react";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { supabase } from "@/services/supabase/client";
import type { NotificationPrefs } from "@/services/account";
import { cn } from "@/lib/utils";

const PREF_LABELS: Record<keyof NotificationPrefs, { title: string; hint: string }> = {
  odds_alerts: {
    title: "Cotes et value bets",
    hint: "Mouvements de cotes sur les rencontres et équipes suivies ; value bets (offres Premium et plus) sur vos favoris. Suspendu pendant une auto-exclusion.",
  },
  match_updates: { title: "Rencontres suivies", hint: "Coup d'envoi et score final ; buts pour les rencontres suivies individuellement." },
  analysis_done: { title: "Analyses terminées", hint: "Quand une analyse IA que vous avez demandée est disponible." },
  email: { title: "Recevoir aussi par e-mail", hint: "En plus des notifications dans l'application." },
};
const PREF_ORDER: (keyof NotificationPrefs)[] = ["odds_alerts", "match_updates", "analysis_done", "email"];

function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50",
        checked ? "border-primary bg-primary" : "bg-muted",
      )}
    >
      <span className={cn("inline-block size-4 rounded-full bg-white shadow transition-transform", checked ? "translate-x-6" : "translate-x-1")} />
    </button>
  );
}

export default function Settings() {
  const { theme, setTheme } = useTheme();
  const { session, account, refreshAccount } = useAuth();
  const navigate = useNavigate();
  const isLive = session?.mode === "live";
  const stored = account?.profile.notification_prefs;
  const prefs: NotificationPrefs = { odds_alerts: true, analysis_done: true, match_updates: true, email: false, ...(stored ?? {}) };
  const emailStatus = useQuery({
    queryKey: ["email-delivery"],
    enabled: Boolean(supabase && isLive),
    queryFn: async () => {
      const { data, error } = await supabase!.from("provider_status").select("state, message").eq("id", "resend").maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
  });
  const emailReady = emailStatus.data?.state === "connected";
  const [saving, setSaving] = useState<keyof NotificationPrefs | null>(null);

  const updatePref = async (key: keyof NotificationPrefs, value: boolean) => {
    if (!supabase || !session || !isLive) return;
    setSaving(key);
    const { error } = await supabase
      .from("profiles")
      .update({ notification_prefs: { ...prefs, [key]: value } })
      .eq("id", session.user.id);
    setSaving(null);
    if (error) return toast.error("Enregistrement impossible", { description: error.message });
    await refreshAccount();
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Paramètres" demo={session?.mode === "demo"} />
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2 [&>*]:min-w-0">
        <Panel>
          <PanelHeader title="Apparence" />
          <div className="grid grid-cols-2 gap-3 border-t p-5">
            {(
              [
                ["dark", "Sombre", Moon],
                ["light", "Clair", Sun],
              ] as const
            ).map(([value, label, Icon]) => (
              <button
                key={value}
                type="button"
                onClick={() => setTheme(value)}
                aria-pressed={theme === value}
                className={cn(
                  "flex items-center gap-3 rounded-lg border px-4 py-3 text-left text-sm transition-colors hover:bg-muted/60",
                  theme === value && "border-primary bg-accent",
                )}
              >
                <Icon className="size-4" />
                <span className="font-medium">{label}</span>
              </button>
            ))}
          </div>
          <p className="border-t px-5 py-3 text-[13px] text-muted-foreground">Langue : français. L'anglais est prévu dans une version ultérieure.</p>
        </Panel>

        <Panel>
          <PanelHeader
            title="Notifications"
            description={isLive ? "Enregistrées sur votre compte." : "Disponibles avec un compte : la démo n'enregistre rien."}
          />
          <ul className="divide-y border-t">
            {PREF_ORDER.map((k) => {
              const emailBlocked = k === "email" && isLive && !emailReady && !prefs.email;
              return (
                <li key={k} className="flex items-center justify-between gap-4 px-5 py-3.5">
                  <div>
                    <p className="text-sm font-medium">{PREF_LABELS[k].title}</p>
                    <p className="text-[13px] text-muted-foreground">
                      {PREF_LABELS[k].hint}
                      {k === "email" &&
                        isLive &&
                        !emailReady &&
                        " L'envoi par e-mail n'est pas encore configuré par l'administrateur : vos notifications restent dans l'application."}
                    </p>
                  </div>
                  <Toggle
                    checked={Boolean(prefs[k])}
                    onChange={(v) => updatePref(k, v)}
                    label={PREF_LABELS[k].title}
                    disabled={!isLive || saving === k || emailBlocked}
                  />
                </li>
              );
            })}
          </ul>
        </Panel>

        {isLive && (
          <Panel>
            <PanelHeader title="Sécurité" />
            <div className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-4">
              <p className="text-sm text-muted-foreground">Modifiez le mot de passe de votre compte.</p>
              <Button variant="secondary" onClick={() => navigate("/reinitialisation")}>
                <KeyRound /> Changer le mot de passe
              </Button>
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}
