import { LoaderCircle, MailCheck, PlugZap, RefreshCw, Radio, Save, Send } from "lucide-react";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { ErrorState } from "@/components/common/states";
import { StatusPill } from "@/components/common/StatusPill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { formatRelative } from "@/lib/format";
import { type AlertSettings, parseAlertSettings } from "@/lib/stats/valueBets";
import { runEmailJob, runSync } from "@/services/sync";
import { supabase } from "@/services/supabase/client";
import type { ProviderState } from "@/types/domain";

interface LiveSettings {
  enabled: boolean;
  intervalMinutes: number;
  dailyBudget: number;
}
interface EmailSettings {
  from: string | null;
  appUrl: string | null;
}
interface Overview {
  value_active: number;
  value_flagged: number;
  value_detected_7d: number;
  notifications_24h: Record<string, number>;
  emails_24h: Record<string, number>;
  live_runs_today: number;
  live_last_run: { started_at: string; status: string; items: number; error: string | null } | null;
  live_matches: number;
}

function db() {
  if (!supabase) throw new Error("Supabase n'est pas configuré sur ce déploiement.");
  return supabase;
}

function useAlertsAdmin() {
  return useQuery({
    queryKey: ["alerts-admin"],
    enabled: Boolean(supabase),
    queryFn: async () => {
      const [settings, overview, resend] = await Promise.all([
        db().from("app_settings").select("key, value").in("key", ["alerts", "live", "email"]),
        db().rpc("admin_alerts_overview", {}),
        db().from("provider_status").select("state, message, last_checked_at, last_error").eq("id", "resend").maybeSingle(),
      ]);
      if (settings.error) throw new Error(settings.error.message);
      if (overview.error) throw new Error(overview.error.message);
      if (resend.error) throw new Error(resend.error.message);
      const byKey = Object.fromEntries((settings.data ?? []).map((r) => [r.key, r.value as Record<string, unknown>]));
      const live = byKey.live ?? {};
      const email = byKey.email ?? {};
      return {
        alerts: parseAlertSettings(byKey.alerts),
        live: {
          enabled: live.enabled !== false,
          intervalMinutes: typeof live.intervalMinutes === "number" ? live.intervalMinutes : 10,
          dailyBudget: typeof live.dailyBudget === "number" ? live.dailyBudget : 24,
        } satisfies LiveSettings,
        email: {
          from: typeof email.from === "string" ? email.from : null,
          appUrl: typeof email.appUrl === "string" ? email.appUrl : null,
        } satisfies EmailSettings,
        overview: overview.data as unknown as Overview,
        resend: resend.data,
      };
    },
  });
}

const KIND_LABELS: Record<string, string> = { odds: "cotes", match: "matchs", analysis: "analyses", system: "service", account: "compte" };
const EMAIL_LABELS: Record<string, string> = {
  pending: "en attente",
  sending: "en cours",
  sent: "envoyés",
  failed: "en échec",
  skipped: "abandonnés",
};
const summary = (o: Record<string, number>, labels: Record<string, string>) =>
  Object.entries(o).length
    ? Object.entries(o)
        .map(([k, n]) => `${n} ${labels[k] ?? k}`)
        .join(", ")
    : "aucun";

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[12px] text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-lg font-semibold tabular">{value}</p>
      {hint && <p className="text-[12px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Administration des value bets, du direct et des notifications par e-mail. */
export function AlertsAdmin() {
  const qc = useQueryClient();
  const q = useAlertsAdmin();
  const [alerts, setAlerts] = useState<AlertSettings | null>(null);
  const [live, setLive] = useState<LiveSettings | null>(null);
  const [email, setEmail] = useState<EmailSettings | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (q.data) {
      setAlerts(q.data.alerts);
      setLive(q.data.live);
      setEmail(q.data.email);
    }
  }, [q.data]);

  if (q.isLoading || (!alerts && !q.isError)) return <Skeleton className="h-96" />;
  if (q.isError || !q.data || !alerts || !live || !email) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const o = q.data.overview;

  const act = async (id: string, fn: () => Promise<string>) => {
    setBusy(id);
    try {
      toast.success(await fn());
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["alerts-admin"] }),
        qc.invalidateQueries({ queryKey: ["value-bets"] }),
        qc.invalidateQueries({ queryKey: ["email-delivery"] }),
      ]);
    } catch (e) {
      toast.error("Action refusée", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };
  const rpc = async (fn: "admin_set_alert_settings" | "admin_set_live_settings" | "admin_set_email_settings", settings: object) => {
    const { error } = await db().rpc(fn, { _settings: settings as never });
    if (error) throw new Error(error.message);
  };

  const pct = (k: keyof AlertSettings) => Math.round(alerts[k] * 1000) / 10;
  const setPct = (k: keyof AlertSettings, v: string) => setAlerts((s) => (s ? { ...s, [k]: Number(v) / 100 } : s));
  const alertsDirty = JSON.stringify(alerts) !== JSON.stringify(q.data.alerts);
  const liveDirty = JSON.stringify(live) !== JSON.stringify(q.data.live);
  const emailDirty = JSON.stringify(email) !== JSON.stringify(q.data.email);

  return (
    <div className="space-y-5">
      <Panel>
        <PanelHeader title="Vue d'ensemble" description="Mesures réelles de la base ; rien n'est estimé." />
        <div className="grid gap-4 border-t px-5 py-4 sm:grid-cols-2 xl:grid-cols-4">
          <Stat
            label="Value bets actifs"
            value={String(o.value_active)}
            hint={`${o.value_flagged} avec avertissement, ${o.value_detected_7d} détectés en 7 jours`}
          />
          <Stat
            label="Notifications (24 h)"
            value={String(Object.values(o.notifications_24h).reduce((a, b) => a + b, 0))}
            hint={summary(o.notifications_24h, KIND_LABELS)}
          />
          <Stat label="E-mails (24 h)" value={String(o.emails_24h.sent ?? 0)} hint={summary(o.emails_24h, EMAIL_LABELS)} />
          <Stat
            label="Direct aujourd'hui"
            value={`${o.live_runs_today} / ${q.data.live.dailyBudget}`}
            hint={
              o.live_last_run
                ? `Dernière synchronisation ${formatRelative(o.live_last_run.started_at)} (${o.live_last_run.status}). ${o.live_matches} match(s) en cours.`
                : `Aucune synchronisation en direct. ${o.live_matches} match(s) en cours.`
            }
          />
        </div>
      </Panel>

      <Panel>
        <PanelHeader title="Value bets et alertes de cotes" description="Recalculés après chaque exécution du moteur et chaque relevé de cotes." />
        <div className="grid gap-4 border-t px-5 py-4 text-sm sm:grid-cols-2 xl:grid-cols-3">
          {(
            [
              ["valueMinEv", "Espérance minimale (%)", "Seuil d'affichage d'un value bet.", 0, 50, 0.5],
              ["valueNotifyMinEv", "Espérance pour notifier (%)", "Seuil des alertes envoyées aux abonnés Premium et plus.", 0, 50, 0.5],
              [
                "valueMaxEdge",
                "Écart maximal avec le marché (pts)",
                "Au-delà, le signal est marqué « écart inhabituel » et n'est pas notifié.",
                3,
                50,
                1,
              ],
              ["oddsMovePoints", "Mouvement de cote notifié (pts)", "Variation de la probabilité sans marge du 1X2 depuis l'ouverture.", 1, 30, 1],
            ] as const
          ).map(([k, label, hint, min, max, step]) => (
            <label key={k} className="block">
              <span className="font-medium">{label}</span>
              <Input
                type="number"
                min={min}
                max={max}
                step={step}
                className="mt-1.5 h-9"
                value={pct(k)}
                onChange={(e) => setPct(k, e.target.value)}
              />
              <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>
            </label>
          ))}
          <label className="block">
            <span className="font-medium">Qualité des données minimale</span>
            <Input
              type="number"
              min={0}
              max={100}
              step={1}
              className="mt-1.5 h-9"
              value={alerts.valueMinDataQuality}
              onChange={(e) => setAlerts((s) => (s ? { ...s, valueMinDataQuality: Number(e.target.value) } : s))}
            />
            <span className="mt-1 block text-xs text-muted-foreground">En dessous (sur 100), le signal est marqué « données incomplètes ».</span>
          </label>
        </div>
        <div className="flex flex-wrap gap-2 border-t px-5 py-3">
          <Button
            size="sm"
            disabled={!alertsDirty || busy !== null}
            onClick={() => act("alerts", async () => (await rpc("admin_set_alert_settings", alerts), "Réglages des alertes enregistrés"))}
          >
            {busy === "alerts" ? <LoaderCircle className="animate-spin" /> : <Save />} Enregistrer
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy !== null || alertsDirty}
            title={alertsDirty ? "Enregistrez d'abord les réglages" : undefined}
            onClick={() =>
              act("recompute", async () => {
                const { data, error } = await db().rpc("admin_recompute_value_bets", {});
                if (error) throw new Error(error.message);
                const r = (data ?? {}) as { matches?: number; signals?: number };
                return `Value bets recalculés : ${r.signals ?? 0} signal(aux) sur ${r.matches ?? 0} rencontre(s) à venir.`;
              })
            }
          >
            {busy === "recompute" ? <LoaderCircle className="animate-spin" /> : <RefreshCw />} Recalculer maintenant
          </Button>
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title="Matchs en direct"
          description="La tâche planifiée (toutes les 5 minutes) n'appelle le fournisseur que si un match se joue, après l'intervalle et dans le budget du jour."
        />
        <div className="grid gap-4 border-t px-5 py-4 text-sm sm:grid-cols-3">
          <label className="flex items-center gap-3">
            <input
              type="checkbox"
              className="size-4 accent-[hsl(var(--primary))]"
              checked={live.enabled}
              onChange={(e) => setLive({ ...live, enabled: e.target.checked })}
            />
            <span>
              <span className="block font-medium">Synchronisation en direct</span>
              <span className="block text-xs text-muted-foreground">Sinon, seuls les résultats horaires mettent les scores à jour.</span>
            </span>
          </label>
          <label className="block">
            <span className="font-medium">Intervalle (minutes)</span>
            <Input
              type="number"
              min={2}
              max={60}
              step={1}
              className="mt-1.5 h-9"
              value={live.intervalMinutes}
              onChange={(e) => setLive({ ...live, intervalMinutes: Number(e.target.value) })}
            />
          </label>
          <label className="block">
            <span className="font-medium">Requêtes par jour</span>
            <Input
              type="number"
              min={0}
              max={2000}
              step={1}
              className="mt-1.5 h-9"
              value={live.dailyBudget}
              onChange={(e) => setLive({ ...live, dailyBudget: Number(e.target.value) })}
            />
            <span className="mt-1 block text-xs text-muted-foreground">
              API-Football gratuit : 100 requêtes par jour, dont environ 60 déjà utilisées par le calendrier et les résultats.
            </span>
          </label>
        </div>
        <div className="flex flex-wrap gap-2 border-t px-5 py-3">
          <Button
            size="sm"
            disabled={!liveDirty || busy !== null}
            onClick={() => act("live", async () => (await rpc("admin_set_live_settings", live), "Réglages du direct enregistrés"))}
          >
            {busy === "live" ? <LoaderCircle className="animate-spin" /> : <Save />} Enregistrer
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy !== null}
            onClick={() =>
              act("live-now", async () => {
                const r = await runSync("live");
                if (r.skipped) return `Synchronisation non lancée : ${String(r.reason ?? "aucun fournisseur actif")}`;
                return `Direct synchronisé : ${Number(r.live ?? 0)} match(s) en cours, ${Number(r.updated ?? 0)} mis à jour.`;
              })
            }
          >
            {busy === "live-now" ? <LoaderCircle className="animate-spin" /> : <Radio />} Synchroniser maintenant
          </Button>
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title="Notifications par e-mail"
          description="Envoi par Resend, toutes les 10 minutes, aux utilisateurs qui l'ont activé. La clé RESEND_API_KEY se place dans Supabase Secrets."
          action={<StatusPill state={(q.data.resend?.state ?? "missing_config") as ProviderState} />}
        />
        <div className="grid gap-4 border-t px-5 py-4 text-sm sm:grid-cols-2">
          <label className="block">
            <span className="font-medium">Expéditeur</span>
            <Input
              className="mt-1.5 h-9"
              placeholder="GermySoft-Predict <alertes@votre-domaine.ci>"
              value={email.from ?? ""}
              onChange={(e) => setEmail({ ...email, from: e.target.value.trim() ? e.target.value : null })}
            />
            <span className="mt-1 block text-xs text-muted-foreground">Le domaine doit être vérifié dans Resend.</span>
          </label>
          <label className="block">
            <span className="font-medium">Adresse de l'application</span>
            <Input
              className="mt-1.5 h-9"
              placeholder="https://predict.votre-domaine.ci"
              value={email.appUrl ?? ""}
              onChange={(e) => setEmail({ ...email, appUrl: e.target.value.trim() ? e.target.value.trim() : null })}
            />
            <span className="mt-1 block text-xs text-muted-foreground">
              Pour les liens « Voir dans GermySoft-Predict » ; sans adresse, les e-mails n'ont pas de lien.
            </span>
          </label>
          <p className="text-[13px] text-muted-foreground sm:col-span-2">
            {q.data.resend?.message ?? "Aucun test de connexion."}
            {q.data.resend?.last_checked_at && ` Dernier test réussi ${formatRelative(q.data.resend.last_checked_at)}.`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 border-t px-5 py-3">
          <Button
            size="sm"
            disabled={!emailDirty || busy !== null}
            onClick={() => act("email", async () => (await rpc("admin_set_email_settings", email), "Réglages des e-mails enregistrés"))}
          >
            {busy === "email" ? <LoaderCircle className="animate-spin" /> : <Save />} Enregistrer
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy !== null || emailDirty}
            onClick={() => act("email-health", async () => String((await runEmailJob("health")).message ?? "Test terminé."))}
          >
            {busy === "email-health" ? <LoaderCircle className="animate-spin" /> : <PlugZap />} Tester la connexion
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy !== null || emailDirty}
            onClick={() => act("email-test", async () => String((await runEmailJob("test")).message ?? "E-mail envoyé."))}
          >
            {busy === "email-test" ? <LoaderCircle className="animate-spin" /> : <Send />} M'envoyer un e-mail d'essai
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy !== null}
            onClick={() =>
              act("email-dispatch", async () => {
                const r = await runEmailJob("dispatch");
                if (r.state === "missing_config") return String(r.message);
                return `${Number(r.sent ?? 0)} envoyé(s), ${Number(r.failed ?? 0)} en échec${Number(r.deferred ?? 0) ? `, ${r.deferred} reporté(s)` : ""}.`;
              })
            }
          >
            {busy === "email-dispatch" ? <LoaderCircle className="animate-spin" /> : <MailCheck />} Envoyer les e-mails en attente
          </Button>
        </div>
      </Panel>
    </div>
  );
}
