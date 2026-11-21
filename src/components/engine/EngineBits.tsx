import { CircleCheck, CircleDashed, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { EngineAnalysis, UncertaintyLevel } from "@/types/engine";
import { FIXTURE_STATUS_LABELS } from "@/types/engine";

const UNCERTAINTY_VARIANT: Record<UncertaintyLevel, "success" | "warning" | "danger"> = {
  faible: "success",
  modérée: "warning",
  élevée: "danger",
};

export function UncertaintyBadge({ level }: { level: UncertaintyLevel }) {
  return <Badge variant={UNCERTAINTY_VARIANT[level]}>Incertitude {level}</Badge>;
}

export function EngineStatusBadge({ analysis }: { analysis: EngineAnalysis | null | undefined }) {
  if (!analysis) {
    return (
      <Badge variant="neutral" className="shrink-0 whitespace-nowrap">
        <CircleDashed /> Non analysée
      </Badge>
    );
  }
  if (analysis.status === "published") {
    return (
      <Badge variant="success" className="shrink-0 whitespace-nowrap">
        <CircleCheck /> {FIXTURE_STATUS_LABELS.published}
      </Badge>
    );
  }
  return (
    <Badge variant="warning" className="shrink-0 whitespace-nowrap">
      <ShieldAlert /> {FIXTURE_STATUS_LABELS[analysis.status]}
    </Badge>
  );
}

/** Teinte de la matrice des scores : opacité proportionnelle à la probabilité. */
export function heat(p: number, max: number): string {
  const a = max > 0 ? Math.min(1, p / max) : 0;
  return `hsl(var(--primary) / ${(0.06 + a * 0.84).toFixed(3)})`;
}
