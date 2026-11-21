import { CircleAlert, Plug, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { SetupRequired } from "@/services/data/DataSource";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

export function EmptyState({
  icon: Icon,
  title,
  children,
  className,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-10 text-center", className)}>
      <div className="mb-3 grid size-10 place-items-center rounded-full border bg-muted">
        <Icon className="size-5 text-muted-foreground" />
      </div>
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 max-w-sm text-sm text-muted-foreground">{children}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  const message = error instanceof Error ? error.message : "Erreur inconnue.";
  return (
    <div role="alert" className={cn("flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4", className)}>
      <CircleAlert className="mt-0.5 size-5 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">Le chargement des données a échoué.</p>
        <p className="mt-0.5 break-words text-sm text-muted-foreground">{message}</p>
      </div>
      {onRetry && (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          Réessayer
        </Button>
      )}
    </div>
  );
}

export function SetupRequiredState({ setup, className }: { setup: SetupRequired; className?: string }) {
  return (
    <div className={cn("rounded-panel border border-dashed bg-panel/60 p-6 sm:p-8", className)}>
      <div className="flex items-start gap-4">
        <div className="grid size-10 shrink-0 place-items-center rounded-full border border-warning/30 bg-warning/10">
          <Plug className="size-5 text-warning" />
        </div>
        <div className="min-w-0">
          <p className="font-semibold">Configuration requise</p>
          <p className="mt-1 text-sm text-muted-foreground">{setup.reason}</p>
          <ol className="mt-4 space-y-2 text-sm">
            {setup.steps.map((s, i) => (
              <li key={s} className="flex gap-3">
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-muted text-[11px] font-medium tabular">{i + 1}</span>
                <span className="text-muted-foreground">{s}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}
