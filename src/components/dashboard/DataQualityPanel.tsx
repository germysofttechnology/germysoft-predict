import type { DashboardData } from "@/types/domain";
import { DATA_FIELD_LABELS } from "@/types/domain";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { formatPercent, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";

export function DataQualityPanel({ quality }: { quality: DashboardData["dataQuality"] }) {
  const tone = quality.averageScore >= 75 ? "text-success" : quality.averageScore >= 55 ? "text-warning" : "text-destructive";
  return (
    <Panel>
      <PanelHeader
        title="Qualité des données"
        description={quality.lastSyncAt ? `Dernière synchronisation ${formatRelative(quality.lastSyncAt)}` : "Jamais synchronisé"}
      />
      <div className="border-t px-5 pb-5 pt-4">
        <div className="flex items-baseline gap-2">
          <span className={cn("text-[32px] font-semibold leading-none tracking-tight tabular", tone)}>{quality.averageScore}</span>
          <span className="text-sm text-muted-foreground">/ 100 en moyenne sur les matchs du jour</span>
        </div>
        <ul className="mt-5 space-y-2.5">
          {quality.coverage.map((c) => (
            <li key={c.field}>
              <div className="flex items-center justify-between text-[13px]">
                <span className="text-muted-foreground">{DATA_FIELD_LABELS[c.field]}</span>
                <span className="tabular">{formatPercent(c.coverage)}</span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className={cn("h-full rounded-full", c.coverage >= 0.8 ? "bg-cyan" : c.coverage >= 0.5 ? "bg-signal" : "bg-warning")}
                  style={{ width: `${c.coverage * 100}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-[12px] text-muted-foreground">Part des matchs pour lesquels la source fournit chaque donnée. Rien n'est extrapolé.</p>
      </div>
    </Panel>
  );
}
