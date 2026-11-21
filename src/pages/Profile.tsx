import { HeartHandshake, LoaderCircle, Save, ShieldAlert } from "lucide-react";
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
import { capitalize, formatDateLong } from "@/lib/format";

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

const EXCLUSION_DAYS = [7, 30, 90, 180, 365];

export default function Profile() {
  const { session, account, refreshAccount } = useAuth();

  if (session?.mode !== "live") {
    return (
      <div className="space-y-5">
        <PageHeader title="Mon profil" demo={session?.mode === "demo"} />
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
      <PageHeader title="Mon profil" description="Vos informations personnelles et vos outils de jeu responsable." />
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.2fr_1fr] [&>*]:min-w-0">
        <ProfileForm />
        <div className="space-y-5">
          <Panel>
            <PanelHeader title="Mon compte" />
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2.5 border-t px-5 py-4 text-sm">
              <dt className="text-muted-foreground">Offre</dt>
              <dd>
                {account.plan.name}{" "}
                <Link to="/abonnements" className="ml-1 text-primary underline-offset-4 hover:underline">
                  Voir les offres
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
              Votre historique personnel d'analyses apparaîtra ici avec le module Historique (phase 9).
            </p>
          </Panel>
          <ResponsibleGaming onChanged={refreshAccount} />
        </div>
      </div>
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

function ResponsibleGaming({ onChanged }: { onChanged: () => Promise<void> }) {
  const { session, account } = useAuth();
  const rg = account?.responsible_gaming;
  const [reality, setReality] = useState(String(rg?.reality_check_minutes ?? ""));
  const [limit, setLimit] = useState(String(rg?.daily_session_limit_minutes ?? ""));
  const [days, setDays] = useState("30");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const save = async (patch: {
    reality_check_minutes?: number | null;
    daily_session_limit_minutes?: number | null;
    self_excluded_until?: string;
  }) => {
    if (!supabase || !session) return false;
    setBusy(true);
    const { error } = await supabase.from("responsible_gaming").update(patch).eq("user_id", session.user.id);
    setBusy(false);
    if (error) {
      toast.error("Enregistrement impossible", { description: error.message });
      return false;
    }
    await onChanged();
    return true;
  };

  return (
    <Panel>
      <PanelHeader title="Jeu responsable" description="Fixez vos limites. Elles s'appliquent sur tous vos appareils." />
      <div className="space-y-5 border-t px-5 py-5">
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
                  {m >= 60 ? `${m / 60} h` : `${m} min`}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <Button
          variant="secondary"
          disabled={busy}
          onClick={async () => {
            const ok = await save({
              reality_check_minutes: reality ? Number(reality) : null,
              daily_session_limit_minutes: limit ? Number(limit) : null,
            });
            if (ok) toast.success("Limites enregistrées");
          }}
        >
          Enregistrer mes limites
        </Button>

        <div className="rounded-lg border border-warning/30 bg-warning/[0.05] p-4">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 size-5 shrink-0 text-warning" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">Auto-exclusion</p>
              <p className="mt-1 text-[13px] text-muted-foreground">
                Bloque l'accès à votre compte pendant la durée choisie. Une fois activée, elle ne peut être ni levée ni raccourcie avant son terme.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Select value={days} onChange={(e) => setDays(e.target.value)} aria-label="Durée de l'auto-exclusion">
                  {EXCLUSION_DAYS.map((d) => (
                    <option key={d} value={d}>
                      {d === 365 ? "1 an" : `${d} jours`}
                    </option>
                  ))}
                </Select>
                <Button variant="outline" className="border-warning/50 text-warning hover:bg-warning/10" onClick={() => setConfirmOpen(true)}>
                  M'auto-exclure
                </Button>
              </div>
            </div>
          </div>
        </div>

        <p className="flex items-start gap-2 text-[13px] text-muted-foreground">
          <HeartHandshake className="mt-0.5 size-4 shrink-0" />
          Si le jeu prend trop de place dans votre vie, parlez-en à un proche, à un médecin ou à une association d'aide aux joueurs.
        </p>
      </div>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="max-w-md p-6">
          <DialogTitle className="text-lg font-semibold">Confirmer l'auto-exclusion</DialogTitle>
          <DialogDescription className="mt-2 text-sm text-muted-foreground">
            Votre compte sera inaccessible pendant {Number(days) === 365 ? "1 an" : `${days} jours`}. Vous ne pourrez pas revenir sur cette décision
            avant la date de fin.
          </DialogDescription>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirmOpen(false)}>
              Annuler
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={async () => {
                const until = new Date(Date.now() + Number(days) * 86_400_000).toISOString();
                const ok = await save({ self_excluded_until: until });
                setConfirmOpen(false);
                if (ok) toast.success("Auto-exclusion activée");
              }}
            >
              Confirmer l'auto-exclusion
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}
