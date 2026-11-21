import type { OneXTwo } from "@/types/domain";
import { formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Motif central de GermySoft-Predict : la répartition 1X2 d'un match
 * (domicile · nul · extérieur) en une seule barre segmentée.
 */
export function ProbabilityBar({
  p,
  size = "md",
  showLabels = false,
  animate = false,
  className,
}: {
  p: OneXTwo;
  size?: "xs" | "sm" | "md" | "lg";
  showLabels?: boolean;
  animate?: boolean;
  className?: string;
}) {
  const h = { xs: "h-1", sm: "h-1.5", md: "h-2", lg: "h-3" }[size];
  const label = `Domicile ${formatPercent(p.home)}, nul ${formatPercent(p.draw)}, extérieur ${formatPercent(p.away)}`;
  return (
    <div className={cn("w-full", className)}>
      <div
        className={cn("flex w-full gap-[2px] overflow-hidden rounded-full", h, animate && "origin-left animate-bar-grow")}
        role="img"
        aria-label={label}
        title={label}
      >
        <div className="rounded-l-full bg-outcome-home" style={{ width: `${p.home * 100}%` }} />
        <div className="bg-outcome-draw" style={{ width: `${p.draw * 100}%` }} />
        <div className="rounded-r-full bg-outcome-away" style={{ width: `${p.away * 100}%` }} />
      </div>
      {showLabels && (
        <div className="mt-1.5 flex justify-between text-[11px] tabular text-muted-foreground">
          <span>
            <span className="font-medium text-foreground">{formatPercent(p.home)}</span> dom.
          </span>
          <span>
            nul <span className="font-medium text-foreground">{formatPercent(p.draw)}</span>
          </span>
          <span>
            ext. <span className="font-medium text-foreground">{formatPercent(p.away)}</span>
          </span>
        </div>
      )}
    </div>
  );
}

export function ProbabilityLegend({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-3 text-xs text-muted-foreground", className)}>
      <span className="flex items-center gap-1.5">
        <span className="size-2 rounded-full bg-outcome-home" /> Domicile
      </span>
      <span className="flex items-center gap-1.5">
        <span className="size-2 rounded-full bg-outcome-draw" /> Nul
      </span>
      <span className="flex items-center gap-1.5">
        <span className="size-2 rounded-full bg-outcome-away" /> Extérieur
      </span>
    </div>
  );
}
