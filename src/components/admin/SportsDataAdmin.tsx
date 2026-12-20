import { CalendarClock, History, Link2, LoaderCircle, Play, PlugZap, Save } from "lucide-react";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { StatusPill } from "@/components/common/StatusPill";
import { ErrorState } from "@/components/common/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { supabase } from "@/services/supabase/client";
import { runSync, SECRET_NAMES, type SyncJob } from "@/services/sync";
import { formatDateTime, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";

const JOB_LABELS: Record<SyncJob, string> = {
  health: "Test de connexion",
  "map-competitions": "Association des compétitions",
  fixtures: "Calendrier (7 jours)",
  results: "Résultats",
  standings: "Classements",
  odds: "Cotes",
  history: "Historique des saisons",
  live: "Matchs en direct",
};

const SCHEDULE = [
  ["Calendrier des 7 prochains jours", "chaque nuit à 03:10 (UTC)"],
  ["Classements", "chaque nuit à 03:40 (UTC)"],
  ["Scores et statuts", "toutes les heures, de 10 h à 1 h (UTC)"],
  ["Matchs en direct", "pendant les matchs uniquement, selon l'intervalle et le budget de l'onglet « Alertes et direct »"],
  ["Cotes", "chaque jour à 09:20 (UTC)"],
  ["Historique des saisons (2 compétitions)", "chaque nuit à 02:40 (UTC)"],
  ["Moteur statistique", "04:15, 10:15 et 16:15 (UTC)"],
];

function db() {
  if (!supabase) throw new Error("Supabase n'est pas configuré.");
  return supabase;
}

export function SportsDataAdmin() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [report, setReport] = useState<{ title: string; data: Record<string, unknown> } | null>(null);

  const providers = useQuery({
    queryKey: ["admin", "providers"],
    queryFn: async () => {
      const { data, error } = await db().from("provider_status").select("*").in("kind", ["sports_data", "odds"]).order("kind", { ascending: false });
      if (error) throw new Error(error.message);
      return data;
    },
  });
  const competitions = useQuery({
    queryKey: ["admin", "competitions"],
    queryFn: async () => {
      const { data, error } = await db().from("competitions").select("id, code, name, country, provider_refs, active").order("priority");
      if (error) throw new Error(error.message);
      return data;
    },
  });
  const runs = useQuery({
    queryKey: ["admin", "sync-runs"],
    queryFn: async () => {
      const { data, error } = await db().from("sync_runs").select("*").order("started_at", { ascending: false }).limit(12);
      if (error) throw new Error(error.message);
      return data;
    },
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["admin"] });
  const active = providers.data?.find((p) => p.kind === "sports_data" && p.enabled);
  const odds = providers.data?.find((p) => p.id === "the-odds-api");

  const exec = async (key: string, job: SyncJob, extra: Record<string, unknown> = {}) => {
    setBusy(key);
    try {
      const data = await runSync(job, extra);
      if (data.skipped) toast.info(JOB_LABELS[job], { description: String(data.reason ?? "Tâche sautée.") });
      else toast.success(`${JOB_LABELS[job]} terminé`);
      setReport({ title: JOB_LABELS[job], data });
      queryClient.invalidateQueries();
    } catch (e) {
      toast.error(`${JOB_LABELS[job]} : échec`, { description: e instanceof Error ? e.message : String(e) });
      refresh();
    } finally {
      setBusy(null);
    }
  };

  const activate = async (id: string | null) => {
    setBusy(`activate-${id}`);
    const { error } = await db().rpc("admin_set_active_sports_provider", { _provider: id });
    setBusy(null);
    if (error) return toast.error("Activation impossible", { description: error.message });
    toast.success(id ? "Source de données activée" : "Source de données désactivée");
    refresh();
  };

  const toggleOdds = async (enabled: boolean) => {
    const { error } = await db().rpc("admin_set_provider_enabled", { _provider: "the-odds-api", _enabled: enabled });
    if (error) return toast.error("Modification impossible", { description: error.message });
    refresh();
  };

  return (
    <div className="space-y-5">
      <Panel>
        <PanelHeader
          title="Fournisseurs"
          description="Un seul fournisseur de données sportives actif à la fois. Les clés restent dans les secrets Supabase."
        />
        {providers.isError ? (
          <ErrorState error={providers.error} className="m-5" />
        ) : (
          <ul className="divide-y border-t">
            {(providers.data ?? []).map((p) => (
              <li key={p.id} className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">{p.name}</p>
                    <StatusPill state={p.state} />
                    {p.enabled && <Badge variant="primary">{p.kind === "odds" ? "Activé" : "Source active"}</Badge>}
                  </div>
                  <p className="mt-1 text-[13px] text-muted-foreground">
                    {p.last_error ?? p.message}
                    {p.last_checked_at && <span className="text-muted-foreground"> Testé {formatRelative(p.last_checked_at)}.</span>}
                  </p>
                  <p className="mt-1 text-[12px] text-muted-foreground">
                    Secret : <code className="rounded bg-muted px-1 py-0.5 text-[11px]">{SECRET_NAMES[p.id]}</code>
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => exec(`health-${p.id}`, "health", { provider: p.id })}>
                    {busy === `health-${p.id}` ? <LoaderCircle className="animate-spin" /> : <PlugZap />} Tester la connexion
                  </Button>
                  {p.kind === "sports_data" ? (
                    <Button
                      variant={p.enabled ? "ghost" : "default"}
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => activate(p.enabled ? null : p.id)}
                    >
                      {p.enabled ? "Désactiver" : "Utiliser comme source"}
                    </Button>
                  ) : (
                    <Button variant={p.enabled ? "ghost" : "default"} size="sm" disabled={busy !== null} onClick={() => toggleOdds(!p.enabled)}>
                      {p.enabled ? "Désactiver" : "Activer les cotes"}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.3fr_1fr] [&>*]:min-w-0">
        <Panel>
          <PanelHeader
            title="Synchronisation manuelle"
            description={active ? `Source active : ${active.name}` : "Activez d'abord un fournisseur de données sportives."}
          />
          <div className="grid gap-2 border-t p-5 sm:grid-cols-2">
            {(
              [
                ["map", "map-competitions", "Associer les compétitions", Link2, !active],
                ["fixtures", "fixtures", "Synchroniser le calendrier", CalendarClock, !active],
                ["results", "results", "Mettre à jour les résultats", Play, !active],
                ["standings", "standings", "Mettre à jour les classements", Play, !active],
                ["history", "history", "Importer l'historique (2 compétitions)", History, !active],
                ["map-odds", "map-competitions", "Associer les compétitions (cotes)", Link2, !odds?.enabled],
                ["odds", "odds", "Récupérer les cotes", Play, !odds?.enabled],
              ] as const
            ).map(([key, job, label, Icon, disabled]) => (
              <Button
                key={key}
                variant="secondary"
                className="justify-start"
                disabled={disabled || busy !== null}
                onClick={() => exec(key, job, key === "map-odds" ? { provider: "the-odds-api" } : {})}
              >
                {busy === key ? <LoaderCircle className="animate-spin" /> : <Icon />}
                {label}
              </Button>
            ))}
          </div>
          <p className="border-t px-5 py-3 text-[12px] text-muted-foreground">
            Chaque action consomme le quota du fournisseur. L'association ne retient qu'une correspondance exacte ; les autres se renseignent
            ci-dessous.
          </p>
        </Panel>

        <Panel>
          <PanelHeader title="Tâches planifiées" description="Sans effet tant qu'aucun fournisseur n'est activé." />
          <ul className="divide-y border-t">
            {SCHEDULE.map(([job, when]) => (
              <li key={job} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                <span>{job}</span>
                <span className="text-[12px] text-muted-foreground">{when}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <CompetitionMapping
        competitions={competitions.data ?? []}
        providers={[active?.id, odds?.enabled ? "the-odds-api" : undefined].filter((x): x is string => Boolean(x))}
        onSaved={refresh}
        error={competitions.error}
      />

      <Panel>
        <PanelHeader title="Historique des synchronisations" />
        {runs.data?.length ? (
          <div tabIndex={0} className="scrollbar-thin overflow-x-auto border-t">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="py-2.5 pl-5 pr-3 font-normal">Début</th>
                  <th className="px-3 py-2.5 font-normal">Fournisseur</th>
                  <th className="px-3 py-2.5 font-normal">Tâche</th>
                  <th className="px-3 py-2.5 font-normal">Statut</th>
                  <th className="px-3 py-2.5 text-right font-normal">Éléments</th>
                  <th className="py-2.5 pl-3 pr-5 font-normal">Erreur</th>
                </tr>
              </thead>
              <tbody>
                {runs.data.map((r) => (
                  <tr key={r.id} className="border-t">
                    <td className="py-2.5 pl-5 pr-3 tabular text-muted-foreground">{formatDateTime(r.started_at)}</td>
                    <td className="px-3 py-2.5">{r.provider_id}</td>
                    <td className="px-3 py-2.5">{JOB_LABELS[r.job as SyncJob] ?? r.job}</td>
                    <td className="px-3 py-2.5">
                      <Badge
                        variant={r.status === "success" ? "success" : r.status === "failed" ? "danger" : r.status === "running" ? "cyan" : "warning"}
                      >
                        {{ success: "Réussie", failed: "Échec", running: "En cours", partial: "Partielle" }[r.status] ?? r.status}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular">{r.items_processed}</td>
                    <td className="max-w-[280px] truncate py-2.5 pl-3 pr-5 text-[12px] text-muted-foreground" title={r.error ?? ""}>
                      {r.error ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="border-t px-5 py-6 text-sm text-muted-foreground">Aucune synchronisation exécutée pour l'instant.</p>
        )}
      </Panel>

      <Dialog open={Boolean(report)} onOpenChange={(o) => !o && setReport(null)}>
        <DialogContent className="max-w-2xl p-6">
          <DialogTitle className="text-lg font-semibold">{report?.title}</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-muted-foreground">Compte rendu renvoyé par le serveur.</DialogDescription>
          <pre className="scrollbar-thin mt-4 max-h-[60vh] overflow-auto rounded-lg border bg-background p-4 text-[12px] leading-relaxed">
            {JSON.stringify(report?.data, null, 2)}
          </pre>
        </DialogContent>
      </Dialog>
    </div>
  );
}

type CompetitionRow = { id: string; code: string; name: string; country: string | null; provider_refs: unknown; active: boolean };

function CompetitionMapping({
  competitions,
  providers,
  onSaved,
  error,
}: {
  competitions: CompetitionRow[];
  providers: string[];
  onSaved: () => void;
  error: unknown;
}) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const refs = (c: CompetitionRow) => (c.provider_refs && typeof c.provider_refs === "object" ? (c.provider_refs as Record<string, string>) : {});

  const save = async (c: CompetitionRow, provider: string) => {
    const key = `${c.id}:${provider}`;
    setSaving(key);
    const { error: err } = await db().rpc("admin_set_competition_ref", {
      _competition_id: c.id,
      _provider: provider,
      _external_id: draft[key] ?? "",
    });
    setSaving(null);
    if (err) return toast.error("Enregistrement impossible", { description: err.message });
    toast.success(`${c.name} : correspondance enregistrée`);
    setDraft((d) => {
      const n = { ...d };
      delete n[key];
      return n;
    });
    onSaved();
  };

  return (
    <Panel>
      <PanelHeader
        title="Correspondance des compétitions"
        description={
          providers.length ? "Identifiant de chaque compétition chez le fournisseur." : "Activez un fournisseur pour renseigner les correspondances."
        }
      />
      {Boolean(error) && <ErrorState error={error} className="m-5" />}
      {providers.length > 0 && (
        <div tabIndex={0} className="scrollbar-thin overflow-x-auto border-t">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-2.5 pl-5 pr-3 font-normal">Compétition</th>
                {providers.map((p) => (
                  <th key={p} className="px-3 py-2.5 font-normal">
                    {p}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {competitions.map((c) => (
                <tr key={c.id} className="border-t">
                  <td className="py-2.5 pl-5 pr-3">
                    <p className="font-medium">{c.name}</p>
                    <p className="text-[12px] text-muted-foreground">{c.country}</p>
                  </td>
                  {providers.map((p) => {
                    const key = `${c.id}:${p}`;
                    const current = refs(c)[p] ?? "";
                    const value = draft[key] ?? current;
                    const dirty = draft[key] !== undefined && draft[key] !== current;
                    return (
                      <td key={p} className="px-3 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <Input
                            value={value}
                            onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
                            placeholder="Non associée"
                            className={cn("h-8 w-40 text-[13px]", !current && !dirty && "border-dashed")}
                            aria-label={`Identifiant ${p} pour ${c.name}`}
                          />
                          {dirty && (
                            <Button
                              size="icon"
                              variant="secondary"
                              className="size-8"
                              onClick={() => save(c, p)}
                              aria-label="Enregistrer"
                              disabled={saving === key}
                            >
                              {saving === key ? <LoaderCircle className="animate-spin" /> : <Save />}
                            </Button>
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
