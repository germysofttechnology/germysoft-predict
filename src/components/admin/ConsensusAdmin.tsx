import { LoaderCircle, RefreshCw, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ConsensusMethodPanel } from "@/components/consensus/ConsensusPanels";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { ErrorState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useConsensusMethod } from "@/hooks/useData";
import { supabase } from "@/services/supabase/client";
import type { ConsensusSettings } from "@/types/consensus";

const FIELDS: { key: keyof ConsensusSettings; label: string; hint: string; min: number; max: number; step: number }[] = [
  {
    key: "minPairedMatches",
    label: "Rencontres minimales",
    hint: "Rencontres réglées en commun avec le moteur avant d'utiliser la performance d'une IA.",
    min: 5,
    max: 1000,
    step: 1,
  },
  {
    key: "priorStrength",
    label: "Force de l'a priori",
    hint: "Rétrécissement n/(n + k) de l'écart mesuré vers « poids égaux ».",
    min: 0,
    max: 1000,
    step: 1,
  },
  { key: "tau", label: "Température τ", hint: "Un écart de log loss égal à τ divise le poids par e (≈ 2,7).", min: 0.01, max: 0.5, step: 0.01 },
  {
    key: "floorWeight",
    label: "Poids minimal",
    hint: "Plancher avant normalisation (0 à 0,2) : aucune source n'est ignorée.",
    min: 0,
    max: 0.2,
    step: 0.01,
  },
  {
    key: "divergencePoints",
    label: "Seuil de divergence (pts)",
    hint: "Écart à partir duquel une source est signalée et son explication affichée.",
    min: 2,
    max: 30,
    step: 1,
  },
  {
    key: "windowDays",
    label: "Fenêtre de mesure (jours)",
    hint: "Rencontres réglées prises en compte pour la performance.",
    min: 30,
    max: 730,
    step: 1,
  },
];

/** Administration du consensus : réglages de la méthode et recalcul immédiat. */
export function ConsensusAdmin() {
  const qc = useQueryClient();
  const method = useConsensusMethod();
  const [form, setForm] = useState<ConsensusSettings | null>(null);
  const [busy, setBusy] = useState<"save" | "recompute" | null>(null);
  useEffect(() => {
    if (method.data) setForm(method.data.settings);
  }, [method.data]);

  if (method.isLoading || (!form && !method.isError)) return <Skeleton className="h-72" />;
  if (method.isError || !method.data || !form) return <ErrorState error={method.error} onRetry={() => method.refetch()} />;

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["consensus-method"] }),
      qc.invalidateQueries({ queryKey: ["matches-of-day"] }),
      qc.invalidateQueries({ queryKey: ["dashboard"] }),
    ]);

  const run = async (kind: "save" | "recompute") => {
    if (!supabase) return;
    setBusy(kind);
    try {
      if (kind === "save") {
        const { error } = await supabase.rpc("admin_set_consensus_settings", { _settings: { ...form } });
        if (error) throw new Error(error.message);
        toast.success("Réglages du consensus enregistrés", { description: "Ils s'appliquent au prochain recalcul." });
      } else {
        const { data, error } = await supabase.rpc("admin_recompute_consensus", {});
        if (error) throw new Error(error.message);
        const r = (data ?? {}) as Record<string, number>;
        toast.success("Consensus recalculé", {
          description: `${r.matches ?? 0} rencontre(s) à venir avec analyse IA, ${r.updated ?? 0} mise(s) à jour, ${r.predictions_inserted ?? 0} prédiction(s) enregistrée(s).`,
        });
      }
      await refresh();
    } catch (e) {
      toast.error(kind === "save" ? "Réglages refusés" : "Recalcul impossible", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };

  const dirty = JSON.stringify(form) !== JSON.stringify(method.data.settings);

  return (
    <div className="space-y-5">
      <Panel>
        <PanelHeader
          title="Consensus"
          description="Recalculé automatiquement après chaque exécution du moteur et chaque analyse IA ; performance des sources mesurée chaque nuit à 03:35 UTC."
        />
        <div className="grid gap-4 border-t px-5 py-4 text-sm sm:grid-cols-2 xl:grid-cols-3">
          {FIELDS.map((f) => (
            <label key={f.key} className="block">
              <span className="font-medium">{f.label}</span>
              <Input
                type="number"
                min={f.min}
                max={f.max}
                step={f.step}
                className="mt-1.5 h-9"
                value={form[f.key]}
                onChange={(e) => setForm((s) => (s ? { ...s, [f.key]: Number(e.target.value) } : s))}
              />
              <span className="mt-1 block text-xs text-muted-foreground">{f.hint}</span>
            </label>
          ))}
        </div>
        <div className="flex flex-wrap gap-2 border-t px-5 py-3">
          <Button size="sm" onClick={() => run("save")} disabled={!dirty || busy !== null}>
            {busy === "save" ? <LoaderCircle className="animate-spin" /> : <Save />} Enregistrer
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => run("recompute")}
            disabled={busy !== null || dirty}
            title={dirty ? "Enregistrez d'abord les réglages" : undefined}
          >
            {busy === "recompute" ? <LoaderCircle className="animate-spin" /> : <RefreshCw />} Recalculer maintenant
          </Button>
        </div>
      </Panel>
      <ConsensusMethodPanel method={method.data} isDemo={false} />
    </div>
  );
}
