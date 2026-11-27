import { LoaderCircle, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { ErrorState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime, formatRelative } from "@/lib/format";
import { supabase } from "@/services/supabase/client";
import { STATUS_LABELS, type PredictionStatus } from "@/types/history";

interface Overview {
  predictions: Record<string, Partial<Record<PredictionStatus, number>>>;
  value: Partial<Record<PredictionStatus, number>>;
  awaiting_result: number;
  unsettled: { match_id: string; title: string; kickoff_at: string; note: string | null; count: number }[];
  last_sweep: { lastSweepAt: string; matches: number; rows: number } | null;
}

const ORDER: PredictionStatus[] = ["pending", "won", "lost", "void", "unsettled"];

function db() {
  if (!supabase) throw new Error("Supabase n'est pas configuré sur ce déploiement.");
  return supabase;
}

function Counts({ label, counts }: { label: string; counts: Partial<Record<PredictionStatus, number>> | undefined }) {
  return (
    <div className="bg-panel px-5 py-3">
      <p className="text-[12px] text-muted-foreground">{label}</p>
      <dl className="mt-1 grid grid-cols-5 gap-2 text-[13px]">
        {ORDER.map((s) => (
          <div key={s}>
            <dt className="text-[11px] text-muted-foreground">{STATUS_LABELS[s]}</dt>
            <dd className="font-semibold tabular">{counts?.[s] ?? 0}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function SettlementAdmin() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["settlement-admin"],
    enabled: Boolean(supabase),
    queryFn: async () => {
      const { data, error } = await db().rpc("admin_settlement_overview", {});
      if (error) throw new Error(error.message);
      return data as unknown as Overview;
    },
  });

  const sweep = async () => {
    setBusy(true);
    try {
      const { data: r, error: e } = await db().rpc("admin_settle_now", {});
      if (e) throw new Error(e.message);
      const res = r as unknown as { matches: number; rows: number };
      toast.success(`Règlement effectué : ${res.rows} ligne(s) sur ${res.matches} rencontre(s).`);
      await qc.invalidateQueries({ queryKey: ["settlement-admin"] });
      await qc.invalidateQueries({ queryKey: ["history"] });
      await qc.invalidateQueries({ queryKey: ["performance"] });
    } catch (err) {
      toast.error("Action refusée", { description: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) return <Skeleton className="h-64" />;
  if (isError) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!data) return null;
  return (
    <div className="space-y-5">
      <Panel>
        <PanelHeader
          title="Règlement des prédictions"
          description="Automatique dès qu'un résultat officiel est importé, puis balayage chaque nuit à 03:40 UTC. Une prédiction réglée ne change plus."
          action={
            <Button variant="outline" size="sm" onClick={sweep} disabled={busy}>
              {busy ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> : <RefreshCw className="size-3.5" aria-hidden />} Régler
              maintenant
            </Button>
          }
        />
        <div className="grid gap-px border-t bg-border lg:grid-cols-3">
          <Counts label="Moteur statistique" counts={data.predictions.engine} />
          <Counts label="Consensus" counts={data.predictions.consensus} />
          <Counts label="Value bets" counts={data.value} />
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-1 border-t px-5 py-3 text-[13px] text-muted-foreground">
          <span>
            Rencontres commencées depuis plus de 3 h sans résultat importé :{" "}
            <span className="font-medium text-foreground tabular">{data.awaiting_result}</span>
          </span>
          <span>
            Dernier balayage :{" "}
            {data.last_sweep ? (
              <span title={formatDateTime(data.last_sweep.lastSweepAt)}>
                {formatRelative(data.last_sweep.lastSweepAt)} ({data.last_sweep.rows} ligne(s) sur {data.last_sweep.matches} rencontre(s))
              </span>
            ) : (
              "jamais"
            )}
          </span>
        </div>
      </Panel>
      <Panel className="overflow-hidden">
        <PanelHeader
          title="Prédictions non réglées"
          description="Résultat incomplet chez le fournisseur (score du temps réglementaire absent, compétition à élimination directe…). Elles seront réglées dès que la donnée arrivera ; rien n'est deviné."
        />
        {data.unsettled.length === 0 ? (
          <p className="border-t px-5 py-6 text-sm text-muted-foreground">Aucune.</p>
        ) : (
          <ul className="divide-y border-t text-[13px]">
            {data.unsettled.map((u) => (
              <li key={u.match_id} className="px-5 py-2.5">
                <p className="font-medium">
                  {u.title}{" "}
                  <span className="font-normal text-muted-foreground">
                    · {formatDateTime(u.kickoff_at)} · {u.count} prédiction(s)
                  </span>
                </p>
                <p className="text-muted-foreground">{u.note}</p>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
