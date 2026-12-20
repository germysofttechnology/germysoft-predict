import { Cpu, LoaderCircle, Play, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { EmptyState, ErrorState } from "@/components/common/states";
import { StatusPill } from "@/components/common/StatusPill";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime, formatDecimal, formatRelative, formatSigned } from "@/lib/format";
import { cn } from "@/lib/utils";
import { runEngineJob } from "@/services/sync";
import { supabase } from "@/services/supabase/client";
import type { Database } from "@/services/supabase/types";
import type { ValidationReport } from "@engine/types.ts";

type EngineRun = Database["public"]["Tables"]["engine_runs"]["Row"] & { competition: { code: string; name: string } | null };

function db() {
  if (!supabase) throw new Error("Supabase n'est pas configuré sur ce déploiement.");
  return supabase;
}

interface EngineSettingsForm {
  simulations: number;
  halfLifeDays: number;
  minTeamMatches: number;
  priorMatches: number;
  horizonDays: number;
}

const DEFAULTS: EngineSettingsForm = { simulations: 10000, halfLifeDays: 180, minTeamMatches: 6, priorMatches: 4, horizonDays: 4 };

const RUN_STATUS: Record<EngineRun["status"], { label: string; variant: "success" | "warning" | "danger" | "neutral" }> = {
  success: { label: "Réussie", variant: "success" },
  partial: { label: "Partielle", variant: "warning" },
  failed: { label: "Échec", variant: "danger" },
  skipped: { label: "Sans données", variant: "neutral" },
};

function useEngineState() {
  return useQuery({
    queryKey: ["admin", "engine"],
    enabled: Boolean(supabase),
    queryFn: async () => {
      const horizonStart = new Date().toISOString();
      const [status, models, runs, comps] = await Promise.all([
        db().from("provider_status").select("*").eq("id", "germysoft-stats").single(),
        db().from("engine_models").select("*").order("sort_order"),
        db().from("engine_runs").select("*, competition:competitions(code, name)").order("created_at", { ascending: false }).limit(15),
        db().from("competitions").select("id, code, name, active").eq("active", true).order("priority"),
      ]);
      for (const r of [status, models, runs, comps]) if (r.error) throw new Error(r.error.message);
      const settings = { ...DEFAULTS, ...((status.data!.settings ?? {}) as Partial<EngineSettingsForm>) };
      const horizonEnd = new Date(Date.now() + settings.horizonDays * 86_400_000).toISOString();
      // Volume d'historique et rencontres à venir par compétition
      const counts = await Promise.all(
        (comps.data ?? []).map(async (c) => {
          const [hist, next] = await Promise.all([
            db().from("matches").select("id", { count: "exact", head: true }).eq("competition_id", c.id).eq("status", "finished"),
            db()
              .from("matches")
              .select("id", { count: "exact", head: true })
              .eq("competition_id", c.id)
              .eq("status", "scheduled")
              .gt("kickoff_at", horizonStart)
              .lte("kickoff_at", horizonEnd),
          ]);
          return { ...c, history: hist.count ?? 0, upcoming: next.count ?? 0 };
        }),
      );
      return { status: status.data!, settings, models: models.data ?? [], runs: (runs.data ?? []) as unknown as EngineRun[], competitions: counts };
    },
  });
}

function RunDetail({ run, onClose }: { run: EngineRun | null; onClose: () => void }) {
  const v = (run?.validation ?? {}) as Partial<ValidationReport>;
  const q = (run?.quality ?? {}) as { received?: number; kept?: number; rejected?: Record<string, number>; teams?: number };
  return (
    <Dialog open={Boolean(run)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl p-6">
        {run && (
          <>
            <DialogTitle className="text-lg font-semibold">
              {run.competition?.name ?? "Compétition"} : exécution du {formatDateTime(run.created_at)}
            </DialogTitle>
            <DialogDescription className="mt-1 text-sm text-muted-foreground">
              {run.engine_version}, déclenchée {run.trigger === "manual" ? "manuellement" : "par la planification"}.
            </DialogDescription>
            <div className="mt-5 space-y-5 text-sm">
              <section>
                <h3 className="font-medium">Contrôle qualité des données</h3>
                <p className="mt-1 text-muted-foreground">
                  {q.kept ?? 0} matchs retenus sur {q.received ?? 0} reçus, {q.teams ?? 0} équipes.
                  {q.rejected && Object.keys(q.rejected).length > 0 && (
                    <>
                      {" "}
                      Écartés :{" "}
                      {Object.entries(q.rejected)
                        .map(([k, n]) => `${k} (${n})`)
                        .join(", ")}
                      .
                    </>
                  )}
                </p>
              </section>
              <section>
                <h3 className="font-medium">Validation hors échantillon</h3>
                {v.available ? (
                  <>
                    <p className="mt-1 text-muted-foreground">
                      {v.method}. {v.scoredMatches} matchs évalués. {v.passed ? "Moteur validé." : `Non validé : ${v.reason ?? ""}`}
                    </p>
                    <table className="mt-3 w-full">
                      <thead>
                        <tr className="text-xs text-muted-foreground">
                          <th className="pb-1.5 text-left font-normal">Modèle</th>
                          <th className="pb-1.5 text-right font-normal">Log loss</th>
                          <th className="pb-1.5 text-right font-normal">Brier</th>
                          <th className="pb-1.5 text-right font-normal">Poids</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(v.models ?? []).map((m) => (
                          <tr key={m.id} className={cn("border-t", !m.eligible && "text-muted-foreground")}>
                            <td className="py-1.5">
                              {m.label}
                              {!m.eligible && <span className="ml-1 text-xs">(écarté)</span>}
                            </td>
                            <td className="py-1.5 text-right tabular">{Number.isFinite(m.logLoss) ? formatDecimal(m.logLoss, 3) : "–"}</td>
                            <td className="py-1.5 text-right tabular">{Number.isFinite(m.brier) ? formatDecimal(m.brier, 3) : "–"}</td>
                            <td className="py-1.5 text-right tabular">{m.weight ? `${Math.round(m.weight * 100)} %` : "–"}</td>
                          </tr>
                        ))}
                        {v.baseline && (
                          <tr className="border-t text-muted-foreground">
                            <td className="py-1.5">Référence (fréquences de base)</td>
                            <td className="py-1.5 text-right tabular">{formatDecimal(v.baseline.logLoss, 3)}</td>
                            <td className="py-1.5 text-right tabular">{formatDecimal(v.baseline.brier, 3)}</td>
                            <td className="py-1.5 text-right tabular">{v.baselineWeight ? `${Math.round(v.baselineWeight * 100)} %` : "–"}</td>
                          </tr>
                        )}
                        {v.ensemble && (
                          <tr className="border-t font-medium">
                            <td className="py-1.5">Ensemble (validation croisée)</td>
                            <td className="py-1.5 text-right tabular">{formatDecimal(v.ensemble.logLoss, 3)}</td>
                            <td className="py-1.5 text-right tabular">{formatDecimal(v.ensemble.brier, 3)}</td>
                            <td className="py-1.5 text-right tabular">T = {formatDecimal(v.temperature ?? 1, 2)}</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </>
                ) : (
                  <p className="mt-1 text-muted-foreground">{v.reason ?? "Validation indisponible."}</p>
                )}
              </section>
              <section>
                <h3 className="font-medium">Résultat</h3>
                <p className="mt-1 text-muted-foreground">
                  {run.fixtures_published}/{run.fixtures_total} rencontres publiées, {run.predictions_inserted} prédictions enregistrées.
                  {run.error && <span className="text-destructive"> Erreur : {run.error}</span>}
                </p>
              </section>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function EngineAdmin() {
  const qc = useQueryClient();
  const { data, isLoading, isError, error, refetch } = useEngineState();
  const [form, setForm] = useState<EngineSettingsForm>(DEFAULTS);
  const [busy, setBusy] = useState<string | null>(null);
  const [detail, setDetail] = useState<EngineRun | null>(null);

  useEffect(() => {
    if (data) setForm(data.settings);
  }, [data]);

  if (isLoading)
    return (
      <div className="space-y-4">
        <Skeleton className="h-28" />
        <Skeleton className="h-64" />
      </div>
    );
  if (isError || !data) return <ErrorState error={error} onRetry={() => refetch()} />;

  const refresh = () => qc.invalidateQueries({ queryKey: ["admin", "engine"] });

  const saveSettings = async () => {
    setBusy("settings");
    try {
      const { error: e } = await db().rpc("admin_set_engine_settings", { _settings: { ...form } });
      if (e) throw new Error(e.message);
      toast.success("Paramètres du moteur enregistrés");
      refresh();
    } catch (e) {
      toast.error("Paramètres refusés", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };

  const toggleModel = async (id: string, enabled: boolean) => {
    setBusy(`model:${id}`);
    try {
      const { error: e } = await db().rpc("admin_set_engine_model", { _id: id, _enabled: enabled });
      if (e) throw new Error(e.message);
      toast.success(enabled ? "Modèle réactivé" : "Modèle désactivé");
      refresh();
    } catch (e) {
      toast.error("Modification refusée", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };

  const run = async (codes: string[]) => {
    setBusy(codes.length === 1 ? `run:${codes[0]}` : "run:all");
    try {
      for (const code of codes) {
        const r = await runEngineJob({ job: "run", competition: code });
        const v = r.validation as { passed?: boolean; reason?: string | null } | undefined;
        const msg = `${r.published ?? 0}/${r.fixtures ?? 0} rencontres publiées, ${r.history ?? 0} matchs d'historique`;
        if (v?.passed) toast.success(`Moteur exécuté : ${code}`, { description: msg });
        else toast.info(`Moteur exécuté : ${code}`, { description: `${msg}. ${v?.reason ?? ""}` });
      }
    } catch (e) {
      toast.error("Exécution impossible", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
      refresh();
    }
  };

  const field = (key: keyof EngineSettingsForm, label: string, help: string, props: { min: number; max: number; step?: number }) => (
    <label className="block text-sm">
      <span className="font-medium">{label}</span>
      <Input
        type="number"
        className="mt-1.5 h-9"
        value={form[key]}
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        onChange={(e) => setForm((f) => ({ ...f, [key]: Number(e.target.value) }))}
      />
      <span className="mt-1 block text-xs text-muted-foreground">{help}</span>
    </label>
  );

  const runnable = data.competitions.filter((c) => c.upcoming > 0);

  return (
    <div className="space-y-5">
      <Panel>
        <PanelHeader
          title="Moteur statistique GermySoft"
          description="Indépendant des IA : il apprend uniquement sur l'historique des résultats, valide chaque modèle hors échantillon et s'abstient quand les données ne suffisent pas."
          action={<StatusPill state={data.status.state} />}
        />
        <div className="grid gap-px border-t bg-border sm:grid-cols-3">
          <div className="bg-panel px-5 py-3">
            <p className="text-[12px] text-muted-foreground">Dernière exécution</p>
            <p className="text-sm font-medium">{data.status.last_checked_at ? formatRelative(data.status.last_checked_at) : "Jamais"}</p>
          </div>
          <div className="bg-panel px-5 py-3">
            <p className="text-[12px] text-muted-foreground">Durée de calcul</p>
            <p className="text-sm font-medium tabular">{data.status.last_latency_ms != null ? `${data.status.last_latency_ms} ms` : "–"}</p>
          </div>
          <div className="bg-panel px-5 py-3">
            <p className="text-[12px] text-muted-foreground">Message</p>
            <p className="text-sm">{data.status.last_error ?? data.status.message ?? "–"}</p>
          </div>
        </div>
      </Panel>

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1.25fr_1fr] [&>*]:min-w-0">
        <Panel>
          <PanelHeader
            title="Exécution par compétition"
            description={`Rencontres programmées dans les ${data.settings.horizonDays} prochains jours. Il faut au moins 210 matchs terminés pour valider le moteur.`}
            action={
              <Button size="sm" disabled={!runnable.length || busy !== null} onClick={() => run(runnable.map((c) => c.code))}>
                {busy === "run:all" ? <LoaderCircle className="animate-spin" /> : <Play />} Tout exécuter
              </Button>
            }
          />
          <div tabIndex={0} className="overflow-x-auto border-t">
            <table className="w-full min-w-[520px] text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th className="px-5 py-2 text-left font-normal">Compétition</th>
                  <th className="py-2 text-right font-normal">Historique</th>
                  <th className="py-2 text-right font-normal">À venir</th>
                  <th className="px-5 py-2 text-right font-normal">
                    <span className="sr-only">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.competitions.map((c) => (
                  <tr key={c.id} className="border-t">
                    <td className="px-5 py-2.5">{c.name}</td>
                    <td className={cn("py-2.5 text-right tabular", c.history < 210 && "text-muted-foreground")}>{c.history}</td>
                    <td className="py-2.5 text-right tabular">{c.upcoming}</td>
                    <td className="px-5 py-2.5 text-right">
                      <Button size="sm" variant="secondary" disabled={!c.upcoming || busy !== null} onClick={() => run([c.code])}>
                        {busy === `run:${c.code}` ? <LoaderCircle className="animate-spin" /> : <Play />} Exécuter
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t px-5 py-3 text-[12px] text-muted-foreground">
            L'historique s'importe depuis l'onglet Données sportives (« Importer l'historique »). Le moteur ne consomme aucun quota de fournisseur.
          </p>
        </Panel>

        <Panel>
          <PanelHeader title="Paramètres" description="Appliqués à la prochaine exécution. Les valeurs sont vérifiées côté serveur." />
          <div className="grid gap-4 border-t p-5 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="font-medium">Simulations par rencontre</span>
              <Select
                className="mt-1.5 h-9 w-full"
                value={form.simulations}
                onChange={(e) => setForm((f) => ({ ...f, simulations: Number(e.target.value) }))}
              >
                {[10000, 50000, 100000].map((n) => (
                  <option key={n} value={n}>
                    {n.toLocaleString("fr-FR")}
                  </option>
                ))}
              </Select>
              <span className="mt-1 block text-xs text-muted-foreground">Tirages Monte-Carlo ; plus de tirages réduit l'erreur de simulation.</span>
            </label>
            {field("halfLifeDays", "Demi-vie (jours)", "Un match de cet âge pèse moitié moins qu'un match récent.", { min: 30, max: 1000 })}
            {field("minTeamMatches", "Matchs minimum par équipe", "En dessous, la rencontre n'est pas publiée.", { min: 3, max: 30 })}
            {field("priorMatches", "Force de l'a priori", "En matchs équivalents : rapproche les équipes peu connues de la moyenne.", {
              min: 0.5,
              max: 20,
              step: 0.5,
            })}
            {field("horizonDays", "Horizon (jours)", "Rencontres analysées à chaque exécution.", { min: 1, max: 7 })}
          </div>
          <div className="flex justify-end border-t px-5 py-3">
            <Button size="sm" onClick={saveSettings} disabled={busy !== null}>
              {busy === "settings" ? <LoaderCircle className="animate-spin" /> : <Save />} Enregistrer
            </Button>
          </div>
        </Panel>
      </div>

      <Panel>
        <PanelHeader title="Registre des modèles" description="Un modèle désactivé n'est plus entraîné ni pris en compte dans l'ensemble." />
        <ul className="divide-y border-t">
          {data.models.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {m.label} <span className="font-normal text-muted-foreground">· {m.family}</span>
                </p>
                <p className="text-[13px] text-muted-foreground">{m.description}</p>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={m.enabled ? "success" : "neutral"}>{m.enabled ? "Actif" : "Désactivé"}</Badge>
                {m.toggleable && (
                  <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => toggleModel(m.id, !m.enabled)}>
                    {busy === `model:${m.id}` && <LoaderCircle className="animate-spin" />}
                    {m.enabled ? "Désactiver" : "Activer"}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel>
        <PanelHeader title="Dernières exécutions" description="Cliquez sur une ligne pour voir la validation de chaque modèle." />
        {data.runs.length ? (
          <div tabIndex={0} className="overflow-x-auto border-t">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th className="px-5 py-2 text-left font-normal">Date</th>
                  <th className="py-2 text-left font-normal">Compétition</th>
                  <th className="py-2 text-left font-normal">Statut</th>
                  <th className="py-2 text-right font-normal">Historique</th>
                  <th className="py-2 text-right font-normal">Gain de log loss</th>
                  <th className="px-5 py-2 text-right font-normal">Publiées</th>
                </tr>
              </thead>
              <tbody>
                {data.runs.map((r) => {
                  const v = r.validation as Partial<ValidationReport>;
                  const gain = v.ensemble && v.baseline ? (1 - v.ensemble.logLoss / v.baseline.logLoss) * 100 : null;
                  const st = RUN_STATUS[r.status];
                  return (
                    <tr
                      key={r.id}
                      className="cursor-pointer border-t hover:bg-muted/50"
                      onClick={() => setDetail(r)}
                      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setDetail(r)}
                      tabIndex={0}
                    >
                      <td className="px-5 py-2.5 tabular">{formatDateTime(r.created_at)}</td>
                      <td className="py-2.5">{r.competition?.name ?? "–"}</td>
                      <td className="py-2.5">
                        <Badge variant={st.variant}>{st.label}</Badge>
                      </td>
                      <td className="py-2.5 text-right tabular">{(r.quality as { kept?: number }).kept ?? 0}</td>
                      <td className="py-2.5 text-right tabular">{gain != null ? formatSigned(gain, 1, " %") : "–"}</td>
                      <td className="px-5 py-2.5 text-right tabular">
                        {r.fixtures_published}/{r.fixtures_total}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="border-t">
            <EmptyState icon={Cpu} title="Aucune exécution pour l'instant">
              Le moteur tourne automatiquement après les synchronisations ; vous pouvez aussi le lancer ci-dessus.
            </EmptyState>
          </div>
        )}
      </Panel>

      <RunDetail run={detail} onClose={() => setDetail(null)} />
    </div>
  );
}
