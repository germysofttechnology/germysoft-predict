import { CircleCheck, CircleDot, Circle } from "lucide-react";
import type { NavItem } from "@/config/navigation";
import { ROADMAP } from "@/config/roadmap";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * Page d'un module pas encore opérationnel : on décrit honnêtement ce qu'il
 * fera et ce dont il dépend, sans bouton factice ni donnée simulée.
 */
export default function ModulePage({ item }: { item: NavItem }) {
  const Icon = item.icon;
  return (
    <div className="space-y-5">
      <div className="flex items-start gap-4">
        <div className="grid size-11 shrink-0 place-items-center rounded-lg border bg-panel">
          <Icon className="size-5 text-primary" />
        </div>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{item.label}</h1>
            <Badge variant="neutral">Prévu en phase {item.phase}</Badge>
          </div>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{item.description}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[1fr_minmax(320px,0.8fr)]">
        <Panel>
          <PanelHeader title="Pour fonctionner avec des données réelles, ce module a besoin de" />
          <ul className="divide-y border-t">
            {item.requires.map((r) => (
              <li key={r} className="flex items-start gap-3 px-5 py-3 text-sm">
                <Circle className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                {r}
              </li>
            ))}
          </ul>
          <p className="border-t px-5 py-4 text-[13px] text-muted-foreground">
            Tant que ces éléments ne sont pas en place, ce module n'affiche ni résultat simulé ni bouton sans effet.
          </p>
        </Panel>

        <Panel>
          <PanelHeader title="Feuille de route" description="Développement par phases successives" />
          <ol className="border-t px-5 py-4">
            {ROADMAP.map((r, idx) => {
              const current = r.phase === item.phase;
              return (
                <li key={r.phase} className="relative flex gap-3 pb-3 last:pb-0">
                  {idx < ROADMAP.length - 1 && <span className="absolute left-[7px] top-5 h-[calc(100%-12px)] w-px bg-border" aria-hidden />}
                  {r.status === "done" ? (
                    <CircleCheck className="relative mt-0.5 size-[15px] shrink-0 text-success" />
                  ) : r.status === "next" ? (
                    <CircleDot className="relative mt-0.5 size-[15px] shrink-0 text-primary" />
                  ) : (
                    <Circle className="relative mt-0.5 size-[15px] shrink-0 text-muted-foreground/60" />
                  )}
                  <span className={cn("text-[13px]", current ? "font-semibold text-foreground" : "text-muted-foreground")}>
                    Phase {r.phase} : {r.title}
                    {current && <span className="ml-1.5 text-primary">(ce module)</span>}
                  </span>
                </li>
              );
            })}
          </ol>
        </Panel>
      </div>
    </div>
  );
}
