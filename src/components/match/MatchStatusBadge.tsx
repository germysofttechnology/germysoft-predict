import type { MatchStatus } from "@/types/domain";
import { Badge } from "@/components/ui/badge";

export function MatchStatusBadge({ status }: { status: MatchStatus }) {
  if (status === "live")
    return (
      <Badge variant="danger">
        <span className="relative flex size-1.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-destructive opacity-60" />
          <span className="relative inline-flex size-1.5 rounded-full bg-destructive" />
        </span>
        En cours
      </Badge>
    );
  if (status === "finished") return <Badge variant="neutral">Terminé</Badge>;
  if (status === "postponed") return <Badge variant="warning">Reporté</Badge>;
  return <Badge variant="primary">À venir</Badge>;
}
