import { ExternalLink, LoaderCircle, Save, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { ErrorState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { type LegalInfo, LEGAL_LABELS } from "@/services/billing";
import { supabase } from "@/services/supabase/client";
import type { Json } from "@/services/supabase/types";

function db() {
  if (!supabase) throw new Error("Supabase n'est pas configuré.");
  return supabase;
}

const FIELDS: (keyof LegalInfo)[] = [
  "companyName",
  "legalForm",
  "capital",
  "rccm",
  "taxId",
  "address",
  "city",
  "phone",
  "email",
  "director",
  "host",
  "dataProtection",
];
/** Informations attendues avant d'ouvrir le service au public (mentions légales, reçus, contact). */
const REQUIRED: (keyof LegalInfo)[] = ["companyName", "legalForm", "rccm", "taxId", "address", "email", "director", "host"];

export function SettingsAdmin() {
  const qc = useQueryClient();
  const settings = useQuery({
    queryKey: ["admin", "settings"],
    queryFn: async () => {
      const { data, error } = await db().from("app_settings").select("key, value").in("key", ["legal", "responsible_gaming", "email"]);
      if (error) throw new Error(error.message);
      const map = Object.fromEntries((data ?? []).map((r) => [r.key, r.value as Record<string, unknown>]));
      return {
        legal: (map.legal ?? {}) as LegalInfo,
        rg: (map.responsible_gaming ?? {}) as { coolingOffHours?: number; helpText?: string | null },
        appUrl: (map.email?.appUrl as string | null | undefined) ?? null,
      };
    },
  });
  const done = () => {
    void qc.invalidateQueries({ queryKey: ["admin", "settings"] });
    void qc.invalidateQueries({ queryKey: ["public-settings"] });
  };

  if (settings.isLoading) return <Skeleton className="h-96 rounded-panel" />;
  if (settings.isError || !settings.data) return <ErrorState error={settings.error} onRetry={() => settings.refetch()} />;
  return (
    <div className="space-y-5">
      <LegalForm initial={settings.data.legal} onSaved={done} />
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2 [&>*]:min-w-0">
        <RgForm initial={settings.data.rg} onSaved={done} />
        <AppUrlForm initial={settings.data.appUrl} onSaved={done} />
      </div>
    </div>
  );
}

function LegalForm({ initial, onSaved }: { initial: LegalInfo; onSaved: () => void }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(FIELDS.map((k) => [k, initial[k] ?? ""])));
  const [saving, setSaving] = useState(false);
  const missing = REQUIRED.filter((k) => !values[k]?.trim());

  useEffect(() => setValues(Object.fromEntries(FIELDS.map((k) => [k, initial[k] ?? ""]))), [initial]);

  const save = async () => {
    const changed = Object.fromEntries(
      FIELDS.filter((k) => (values[k]?.trim() || null) !== (initial[k] ?? null)).map((k) => [k, values[k].trim() || null]),
    );
    if (Object.keys(changed).length === 0) return void toast.info("Aucune modification");
    setSaving(true);
    const { error } = await db().rpc("admin_set_legal_settings", { _settings: changed as unknown as Json });
    setSaving(false);
    if (error) return void toast.error("Enregistrement impossible", { description: error.message });
    toast.success("Informations légales enregistrées");
    onSaved();
  };

  return (
    <Panel>
      <PanelHeader
        title="Identité de l'éditeur"
        description="Affichée sur les mentions légales, les conditions, la politique de confidentialité et chaque nouveau reçu. Un champ vide apparaît « Non renseigné »."
        action={
          <Button asChild variant="ghost" size="sm">
            <Link to="/mentions-legales" target="_blank">
              <ExternalLink /> Voir la page
            </Link>
          </Button>
        }
      />
      {missing.length > 0 && (
        <p className="mx-5 mb-3 flex items-start gap-2 rounded-md border border-warning/30 bg-warning/[0.06] px-3 py-2 text-[13px]">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />À compléter avant l'ouverture au public :{" "}
          {missing.map((k) => LEGAL_LABELS[k]).join(", ")}.
        </p>
      )}
      <div className="grid gap-3 border-t p-5 sm:grid-cols-2 xl:grid-cols-3">
        {FIELDS.map((k) => (
          <label key={k} className="space-y-1 text-[13px]">
            <span className="text-muted-foreground">{LEGAL_LABELS[k]}</span>
            <Input
              value={values[k]}
              onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
              maxLength={k === "address" || k === "host" || k === "dataProtection" ? 300 : 120}
            />
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3">
        <p className="text-[12px] text-muted-foreground">
          Les textes des pages légales sont des modèles : faites-les valider par un conseil juridique avant l'ouverture au public.
        </p>
        <Button onClick={save} disabled={saving}>
          {saving ? <LoaderCircle className="animate-spin" /> : <Save />} Enregistrer
        </Button>
      </div>
    </Panel>
  );
}

function RgForm({ initial, onSaved }: { initial: { coolingOffHours?: number; helpText?: string | null }; onSaved: () => void }) {
  const [hours, setHours] = useState(String(initial.coolingOffHours ?? 24));
  const [help, setHelp] = useState(initial.helpText ?? "");
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    const { error } = await db().rpc("admin_set_rg_settings", {
      _settings: { coolingOffHours: Number(hours), helpText: help.trim() || null } as unknown as Json,
    });
    setSaving(false);
    if (error) return void toast.error("Enregistrement impossible", { description: error.message });
    toast.success("Réglages de jeu responsable enregistrés");
    onSaved();
  };
  return (
    <Panel>
      <PanelHeader
        title="Jeu responsable"
        description="Le délai de réflexion s'applique quand un utilisateur relève ou retire sa limite quotidienne."
      />
      <div className="space-y-3 border-t p-5">
        <label className="block space-y-1 text-[13px]">
          <span className="text-muted-foreground">Délai de réflexion (heures, 24 à 168)</span>
          <Input type="number" min={24} max={168} value={hours} onChange={(e) => setHours(e.target.value)} className="w-40" />
        </label>
        <label className="block space-y-1 text-[13px]">
          <span className="text-muted-foreground">Ressources d'aide (page Jeu responsable)</span>
          <textarea
            value={help}
            onChange={(e) => setHelp(e.target.value)}
            rows={4}
            maxLength={1000}
            placeholder="Coordonnées vérifiées d'une structure d'aide aux joueurs. Laissez vide pour un conseil général."
            className="w-full rounded-md border border-input bg-background/60 px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-ring"
          />
        </label>
      </div>
      <div className="flex justify-end border-t px-5 py-3">
        <Button onClick={save} disabled={saving}>
          {saving ? <LoaderCircle className="animate-spin" /> : <Save />} Enregistrer
        </Button>
      </div>
    </Panel>
  );
}

function AppUrlForm({ initial, onSaved }: { initial: string | null; onSaved: () => void }) {
  const [url, setUrl] = useState(initial ?? "");
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    const { error } = await db().rpc("admin_set_email_settings", {
      _settings: { appUrl: url.trim().replace(/\/+$/, "") || null } as unknown as Json,
    });
    setSaving(false);
    if (error) return void toast.error("Enregistrement impossible", { description: error.message });
    toast.success("Adresse de l'application enregistrée");
    onSaved();
  };
  return (
    <Panel>
      <PanelHeader
        title="Adresse de l'application"
        description="Utilisée pour les liens des e-mails et pour le retour après paiement : seul un retour vers cette adresse est accepté."
      />
      <div className="border-t p-5">
        <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://predict.exemple.ci" aria-label="Adresse de l'application" />
      </div>
      <div className="flex justify-end border-t px-5 py-3">
        <Button onClick={save} disabled={saving}>
          {saving ? <LoaderCircle className="animate-spin" /> : <Save />} Enregistrer
        </Button>
      </div>
    </Panel>
  );
}
