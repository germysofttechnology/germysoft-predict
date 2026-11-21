import { TrendingDown, TrendingUp } from "lucide-react";
import type { OddsAlert } from "@/types/domain";
import { SELECTION_LABELS } from "@/types/domain";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { formatOdds, formatRelative, formatSigned } from "@/lib/format";
import { cn } from "@/lib/utils";

export function OddsAlertsPanel({ alerts, onSelect }: { alerts: OddsAlert[]; onSelect: (matchId: string) => void }) {
  return (
    <Panel className="flex flex-col">
      <PanelHeader title="Variations de cotes" description="Mouvements d'au moins 5 % depuis l'ouverture" />
      {alerts.length ? (
        <ul className="flex-1 divide-y border-t">
          {alerts.slice(0, 6).map((a) => {
            const down = a.changePct < 0;
            return (
              <li key={a.id}>
                <button
                  type="button"
                  onClick={() => onSelect(a.matchId)}
                  className="flex w-full items-start gap-3 px-5 py-3 text-left transition-colors hover:bg-muted/40"
                >
                  <span
                    className={cn(
                      "mt-0.5 grid size-7 shrink-0 place-items-center rounded-md",
                      down ? "bg-cyan/10 text-cyan" : "bg-warning/10 text-warning",
                    )}
                  >
                    {down ? <TrendingDown className="size-4" /> : <TrendingUp className="size-4" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{a.label}</span>
                    <span className="block text-[12px] text-muted-foreground">
                      {SELECTION_LABELS[a.selection]}, relevé {formatRelative(a.observedAt)}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-sm tabular">
                      {formatOdds(a.from)} <span className="text-muted-foreground">à</span> {formatOdds(a.to)}
                    </span>
                    <span className={cn("block text-[12px] font-medium tabular", down ? "text-cyan" : "text-warning")}>
                      {formatSigned(a.changePct, 1, " %")}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="border-t px-5 py-8 text-sm text-muted-foreground">Aucun mouvement significatif depuis l'ouverture.</p>
      )}
    </Panel>
  );
}
