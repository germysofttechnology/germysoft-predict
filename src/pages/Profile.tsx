import { Download, HeartHandshake, LoaderCircle, Save, ShieldAlert, Trash2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { AccountRequired } from "@/components/common/AccountRequired";
import { PageHeader } from "@/components/common/PageHeader";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { useAuth } from "@/providers/AuthProvider";
import { supabase } from "@/services/supabase/client";
import { capitalize, formatDateLong, formatDateShort, formatDateTime } from "@/lib/format";
import { usePublicSettings } from "@/hooks/useAccountQueries";

const COUNTRIES: [string, string][] = [
  ["CI", "Côte d'Ivoire"],
  ["BF", "Burkina Faso"],
  ["BJ", "Bénin"],
  ["CM", "Cameroun"],
  ["CD", "RD Congo"],
  ["FR", "France"],
  ["GA", "Gabon"],
  ["GH", "Ghana"],
  ["GN", "Guinée"],
  ["ML", "Mali"],
  ["NE", "Niger"],
  ["NG", "Nigeria"],
  ["SN", "Sénégal"],
  ["TG", "Togo"],
  ["BE", "Belgique"],
  ["CA", "Canada"],
  ["CH", "Suisse"],
];

const TIMEZONES = [
  "Africa/Abidjan",
  "Africa/Dakar",
  "Africa/Lagos",
  "Africa/Douala",
  "Africa/Kinshasa",
  "Europe/Paris",
  "Europe/London",
  "America/Montreal",
  "UTC",
];

const PAUSE_DAYS = [1, 3];
const EXCLUSION_DAYS = [7, 30, 90, 180, 365];

export default function Profile() {
  const { session, account, refreshAccount } = useAuth();
  const demo = session?.mode === "demo";

  if (session?.mode !== "live" && !demo) {
    return (
      <div className="space-y-5">
        <PageHeader title="Mon profil" />
        <AccountRequired feature="Le profil personnel" />
      </div>
    );
  }

  if (!account) {
    return (
      <div className="space-y-5">
        <PageHeader title="Mon profil" />
        <div className="panel flex items-center gap-3 p-6 text-sm text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" /> Chargement du compte…
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Mon profil" demo={demo} description="Vos informations personnelles et vos outils de jeu responsable." />
      {demo && (
        <div className="panel p-4 text-sm text-muted-foreground">
          Mode démonstration : profil fictif en lecture seule. Les champs sont désactivés pour ne rien modifier. Les modifications, les limites de jeu
          et l'export ou la suppression du compte sont disponibles sur un compte réel.
        </div>
      )}
      {/* En démo, la fieldset désactive tous les contrôles : aucun appel n'est envoyé. */}
      <fieldset disabled={demo} className="m-0 min-w-0 border-0 p-0">
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.2fr_1fr] [&>*]:min-w-0">
          <ProfileForm />
          <div className="space-y-5">
            <Panel>
              <PanelHeader title="Mon compte" />
              <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2.5 border-t px-5 py-4 text-sm">
                <dt className="text-muted-foreground">Offre</dt>
                <dd>
                  {account.plan.name}
                  {account.subscription?.current_period_end && account.plan.id !== "free" && (
                    <span className="text-muted-foreground"> · jusqu'au {formatDateShort(account.subscription.current_period_end)}</span>
                  )}{" "}
                  <Link to="/abonnements" className="ml-1 text-link underline underline-offset-4 hover:no-underline">
                    Gérer
                  </Link>
                </dd>
                <dt className="text-muted-foreground">Rôle</dt>
                <dd>{session.user.role === "admin" ? "Administrateur" : "Utilisateur"}</dd>
                <dt className="text-muted-foreground">Membre depuis</dt>
                <dd>{capitalize(formatDateLong(new Date(account.profile.created_at)))}</dd>
                <dt className="text-muted-foreground">Majorité confirmée</dt>
                <dd>{account.profile.age_confirmed_at ? "Oui" : "Non"}</dd>
              </dl>
              <p className="border-t px-5 py-3 text-[13px] text-muted-foreground">
                Les prédictions passées et leur règlement se consultent dans l'
                <Link to="/historique" className="text-link underline underline-offset-4 hover:no-underline">
                  Historique
                </Link>
                ; vos paiements et reçus dans{" "}
                <Link to="/abonnements" className="text-link underline underline-offset-4 hover:no-underline">
                  Abonnements
                </Link>
                .
              </p>
            </Panel>
            <ResponsibleGaming onChanged={refreshAccount} />
            <DataRights />
          </div>
        </div>
      </fieldset>
    </div>
  );
}

function ProfileForm() {
  const { session, account, refreshAccount } = useAuth();
  const [name, setName] = useState(account?.profile.display_name ?? "");
  const [country, setCountry] = useState(account?.profile.country ?? "");
  const [timezone, setTimezone] = useState(account?.profile.timezone ?? "Africa/Abidjan");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(account?.profile.display_name ?? "");
    setCountry(account?.profile.country ?? "");
    setTimezone(account?.profile.timezone ?? "Africa/Abidjan");
  }, [account?.profile.display_name, account?.profile.country, account?.profile.timezone]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase || !session) return;
    if (!name.trim()) return toast.error("Le nom ne peut pas être vide.");
    setSaving(true);
    const { error } = await supabase
      .from("profiles")
      .update({ display_name: name.trim().slice(0, 80), country: country || null, timezone })
      .eq("id", session.user.id);
    setSaving(false);
    if (error) return toast.error("Enregistrement impossible", { description: error.message });
    await refreshAccount();
    toast.success("Profil enregistré");
  };

  return (
    <Panel>
      <PanelHeader title="Informations personnelles" />
      <form onSubmit={onSubmit} className="space-y-4 border-t px-5 py-5">
        <div className="space-y-1.5">
          <label htmlFor="p-name" className="text-sm font-medium">
            Nom affiché
          </label>
          <Input id="p-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="p-email" className="text-sm font-medium">
            Adresse e-mail
          </label>
          <Input id="p-email" value={account?.profile.email ?? session?.user.email ?? ""} disabled />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="p-country" className="text-sm font-medium">
              Pays
            </label>
            <Select id="p-country" value={country} onChange={(e) => setCountry(e.target.value)} className="h-10 w-full">
              <option value="">Non renseigné</option>
              {COUNTRIES.map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="p-tz" className="text-sm font-medium">
              Fuseau horaire
            </label>
            <Select id="p-tz" value={timezone} onChange={(e) => setTimezone(e.target.value)} className="h-10 w-full">
              {TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <Button type="submit" disabled={saving}>
          {saving ? <LoaderCircle className="animate-spin" /> : <Save />}
          {saving ? "Enregistrement…" : "Enregistrer"}
        </Button>
      </form>
    </Panel>
  );
}

const durationLabel = (d: number) => (d === 365 ? "1 an" : d === 1 ? "1 jour" : `${d} jours`);
const minutesLabel = (m: number) => (m >= 60 ? `${m / 60} h` : `${m} min`);

function ResponsibleGaming({ onChanged }: { onChanged: () => Promise<void> }) {
  const { session, account } = useAuth();
  const settings = usePublicSettings();
  const cooling = settings.data?.responsibleGaming.coolingOffHours ?? 24;
  const rg = account?.responsible_gaming;
  const [reality, setReality] = useState(String(rg?.reality_check_minutes ?? ""));
  const [limit, setLimit] = useState(String(rg?.daily_session_limit_minutes ?? ""));
  const [days, setDays] = useState("30");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setReality(String(rg?.reality_check_minutes ?? ""));
    setLimit(String(rg?.daily_session_limit_minutes ?? ""));
  }, [rg?.reality_check_minutes, rg?.daily_session_limit_minutes]);

  const current = rg?.daily_session_limit_minutes ?? null;
  const next = limit ? Number(limit) : null;
  const loosening = current !== null && (next === null || next > current);

  const saveLimits = async () => {
    if (!supabase) return;
    setBusy(true);
    const { data, error } = await supabase.rpc("rg_set_limits", { _reality: reality ? Number(reality) : null, _daily: next });
    setBusy(false);
    if (error) return void toast.error("Enregistrement impossible", { description: error.message });
    const r = data as { pending_effective_at?: string | null } | null;
    await onChanged();
    if (r?.pending_effective_at)
      toast.info("Assouplissement programmé", { description: `Il prendra effet le ${formatDateTime(r.pending_effective_at)}.` });
    else toast.success("Limites enregistrées");
  };

  const cancelPending = async () => {
    if (!supabase) return;
    const { error } = await supabase.rpc("rg_cancel_pending");
    if (error) return void toast.error("Annulation impossible", { description: error.message });
    await onChanged();
    toast.success("Assouplissement annulé : votre limite actuelle est conservée");
  };

  const exclude = async () => {
    if (!supabase || !session) return;
    setBusy(true);
    const until = new Date(Date.now() + Number(days) * 86_400_000).toISOString();
    const { error } = await supabase.from("responsible_gaming").update({ self_excluded_until: until }).eq("user_id", session.user.id);
    setBusy(false);
    setConfirmOpen(false);
    if (error) return void toast.error("Enregistrement impossible", { description: error.message });
    await onChanged();
    toast.success(Number(days) <= 3 ? "Pause activée" : "Auto-exclusion activée");
  };

  return (
    <Panel>
      <PanelHeader
        title="Jeu responsable"
        description="Le temps est compté par le serveur, sur tous vos appareils. Les compteurs repartent à zéro à minuit (UTC)."
      />
      <div className="space-y-5 border-t px-5 py-5">
        <p className="text-sm">
          Aujourd'hui : <strong className="tabular">{account?.minutes_today ?? 0} min</strong>
          {current !== null && <span className="text-muted-foreground"> sur une limite de {minutesLabel(current)}</span>}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="rg-reality" className="text-sm font-medium">
              Rappel du temps passé
            </label>
            <Select id="rg-reality" value={reality} onChange={(e) => setReality(e.target.value)} className="h-10 w-full">
              <option value="">Désactivé</option>
              {[15, 30, 60, 120].map((m) => (
                <option key={m} value={m}>
                  Toutes les {m} min
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="rg-limit" className="text-sm font-medium">
              Limite d'utilisation par jour
            </label>
            <Select id="rg-limit" value={limit} onChange={(e) => setLimit(e.target.value)} className="h-10 w-full">
              <option value="">Aucune</option>
              {[30, 60, 120, 240].map((m) => (
                <option key={m} value={m}>
                  {minutesLabel(m)}
                </option>
              ))}
            </Select>
          </div>
        </div>
        {loosening && (
          <p className="text-[13px] text-muted-foreground">
            Relever ou retirer une limite ne prend effet qu'après un délai de réflexion de {cooling} heures. La resserrer est immédiat.
          </p>
        )}
        <Button variant="secondary" disabled={busy} onClick={saveLimits}>
          Enregistrer mes limites
        </Button>

        {rg?.pending_effective_at && (
          <div className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/30 px-4 py-3 text-[13px]">
            <p className="min-w-0 flex-1">
              Changement programmé : limite {rg.pending_daily_limit_minutes ? `portée à ${minutesLabel(rg.pending_daily_limit_minutes)}` : "retirée"}{" "}
              le {formatDateTime(rg.pending_effective_at)}.
            </p>
            <Button variant="ghost" size="sm" onClick={cancelPending}>
              Annuler ce changement
            </Button>
          </div>
        )}

        <div className="rounded-lg border border-warning/30 bg-warning/[0.05] p-4">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 size-5 shrink-0 text-warning" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">Pause et auto-exclusion</p>
              <p className="mt-1 text-[13px] text-muted-foreground">
                Bloquent l'accès à votre compte et tout achat pendant la durée choisie. Une fois activées, elles ne peuvent être ni levées ni
                raccourcies avant leur terme.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Select value={days} onChange={(e) => setDays(e.target.value)} aria-label="Durée de la pause ou de l'auto-exclusion">
                  <optgroup label="Pause">
                    {PAUSE_DAYS.map((d) => (
                      <option key={d} value={d}>
                        {durationLabel(d)}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Auto-exclusion">
                    {EXCLUSION_DAYS.map((d) => (
                      <option key={d} value={d}>
                        {durationLabel(d)}
                      </option>
                    ))}
                  </optgroup>
                </Select>
                <Button variant="outline" className="border-warning/50 text-warning hover:bg-warning/10" onClick={() => setConfirmOpen(true)}>
                  {Number(days) <= 3 ? "Faire une pause" : "M'auto-exclure"}
                </Button>
              </div>
            </div>
          </div>
        </div>

        <p className="flex items-start gap-2 text-[13px] text-muted-foreground">
          <HeartHandshake className="mt-0.5 size-4 shrink-0" />
          <span>
            Si le jeu prend trop de place dans votre vie, parlez-en à un proche ou à un professionnel.{" "}
            <Link to="/jeu-responsable" className="text-link underline underline-offset-4 hover:no-underline">
              Ressources et conseils
            </Link>
          </span>
        </p>
      </div>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="max-w-md p-6">
          <DialogTitle className="text-lg font-semibold">{Number(days) <= 3 ? "Confirmer la pause" : "Confirmer l'auto-exclusion"}</DialogTitle>
          <DialogDescription className="mt-2 text-sm text-muted-foreground">
            Votre compte sera inaccessible pendant {durationLabel(Number(days))}. Vous ne pourrez pas revenir sur cette décision avant la date de fin,
            et aucun achat ne sera possible.
          </DialogDescription>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirmOpen(false)}>
              Annuler
            </Button>
            <Button variant="destructive" disabled={busy} onClick={exclude}>
              Confirmer
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}

/** Export (droit d'accès) et suppression du compte. */
function DataRights() {
  const { session, account, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);

  const exportData = async () => {
    if (!supabase || session?.mode !== "live") return;
    setExporting(true);
    try {
      const [fav, combos, orders, receipts, notifs] = await Promise.all([
        supabase.from("favorites").select("*"),
        supabase.from("saved_combinations").select("*"),
        supabase
          .from("payment_orders")
          .select(
            "reference, plan_id, months, amount_xof, currency, provider, status, payment_method, created_at, paid_at, period_start, period_end",
          ),
        supabase.from("receipts").select("number, issued_at, total_xof, currency, provider, lines"),
        supabase.from("notifications").select("kind, title, body, created_at, read_at").limit(500),
      ]);
      const payload = {
        exported_at: new Date().toISOString(),
        account: { email: session.user.email, profile: account?.profile, plan: account?.plan?.id, subscription: account?.subscription ?? null },
        responsible_gaming: account?.responsible_gaming ?? null,
        favorites: fav.data ?? [],
        saved_combinations: combos.data ?? [],
        payment_orders: orders.data ?? [],
        receipts: receipts.data ?? [],
        notifications: notifs.data ?? [],
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `germysoft-predict-mes-donnees-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      toast.error("Export impossible", { description: (e as Error).message });
    } finally {
      setExporting(false);
    }
  };

  const deleteAccount = async () => {
    if (!supabase || session?.mode !== "live") return;
    setBusy(true);
    // Nouvelle saisie du mot de passe : protège contre une session laissée ouverte
    const { error: authError } = await supabase.auth.signInWithPassword({ email: session.user.email, password });
    if (authError) {
      setBusy(false);
      return void toast.error("Mot de passe incorrect");
    }
    const { data, error } = await supabase.functions.invoke("account", { body: { action: "delete", confirm } });
    if (error) {
      let message = error.message;
      try {
        const ctx = (error as { context?: Response }).context;
        const b = ctx ? await ctx.json() : null;
        if (b?.error) message = b.error;
      } catch {
        /* message d'origine */
      }
      setBusy(false);
      return void toast.error("Suppression impossible", { description: message });
    }
    if ((data as { ok?: boolean })?.ok) {
      toast.success("Votre compte a été supprimé.");
      await signOut();
    }
    setBusy(false);
  };

  return (
    <Panel>
      <PanelHeader title="Mes données" description="Exportez vos données ou supprimez définitivement votre compte." />
      <div className="flex flex-wrap gap-2 border-t px-5 py-4">
        <Button variant="secondary" onClick={exportData} disabled={exporting}>
          {exporting ? <LoaderCircle className="animate-spin" /> : <Download />} Exporter mes données
        </Button>
        <Button variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => setOpen(true)}>
          <Trash2 /> Supprimer mon compte
        </Button>
      </div>
      <p className="border-t px-5 py-3 text-[12px] text-muted-foreground">
        Les commandes payées et les reçus sont conservés pour les obligations comptables, détachés de votre compte.{" "}
        <Link to="/confidentialite" className="underline-offset-4 hover:underline">
          Politique de confidentialité
        </Link>
      </p>

      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent className="max-w-md p-6">
          <DialogTitle className="text-lg font-semibold">Supprimer mon compte</DialogTitle>
          <DialogDescription className="mt-2 text-sm text-muted-foreground">
            Votre profil, vos favoris, vos combinaisons, vos notifications et vos réglages seront supprimés définitivement. Un abonnement en cours est
            perdu, sans remboursement automatique. Impossible pendant une pause ou une auto-exclusion.
          </DialogDescription>
          <div className="mt-5 space-y-3">
            <div className="space-y-1.5">
              <label htmlFor="del-password" className="text-sm font-medium">
                Mot de passe
              </label>
              <Input
                id="del-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="del-confirm" className="text-sm font-medium">
                Saisissez SUPPRIMER pour confirmer
              </label>
              <Input id="del-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
            </div>
          </div>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
              Annuler
            </Button>
            <Button variant="destructive" disabled={busy || confirm !== "SUPPRIMER" || password.length < 6} onClick={deleteAccount}>
              {busy ? <LoaderCircle className="animate-spin" /> : <Trash2 />} Supprimer définitivement
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}
