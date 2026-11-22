import { Ban, CircleCheck, CircleDashed, CircleX, FlaskConical, TriangleAlert } from "lucide-react";
import type { ProviderState } from "@/types/domain";
import { Badge } from "@/components/ui/badge";

const MAP: Record<ProviderState, { label: string; variant: "success" | "warning" | "danger" | "neutral" | "cyan"; icon: typeof CircleCheck }> = {
  connected: { label: "Connecté", variant: "success", icon: CircleCheck },
  unavailable: { label: "Indisponible", variant: "warning", icon: TriangleAlert },
  error: { label: "Erreur", variant: "danger", icon: CircleX },
  missing_config: { label: "Configuration manquante", variant: "neutral", icon: CircleDashed },
  disabled: { label: "Désactivé", variant: "neutral", icon: Ban },
  demo: { label: "Démo locale", variant: "cyan", icon: FlaskConical },
};

export function StatusPill({ state }: { state: ProviderState }) {
  const { label, variant, icon: Icon } = MAP[state];
  return (
    <Badge variant={variant} className="whitespace-nowrap">
      <Icon /> {label}
    </Badge>
  );
}
