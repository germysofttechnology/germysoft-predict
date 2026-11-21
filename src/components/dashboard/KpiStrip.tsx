import type { DashboardData } from "@/types/domain";
import { cn } from "@/lib/utils";

export function KpiStrip({ summary }: { summary: DashboardData["summary"] }) {
  const items = [
    { label: "Matchs du jour", value: summary.matchesToday, hint: "toutes compétitions suivies" },
    { label: "Matchs analysés", value: summary.matchesAnalyzed, hint: `sur ${summary.matchesToday} programmés` },
    { label: "Prédictions disponibles", value: summary.predictionsAvailable, hint: "1X2, Over 2,5 et BTTS" },
    { label: "Opportunités Value Bet", value: summary.valueBets, hint: "EV estimée ≥ 3 %, matchs à venir", tone: "text-success" },
    {
      label: "Analyses en cours",
      value: summary.analysesRunning,
      hint: "dans la file de calcul",
      tone: summary.analysesRunning ? "text-cyan" : undefined,
    },
  ];
  return (
    <section
      className="grid grid-cols-2 gap-px overflow-hidden rounded-panel border bg-border sm:grid-cols-6 lg:grid-cols-5"
      aria-label="Indicateurs du jour"
    >
      {items.map((it, i) => (
        <div
          key={it.label}
          className={cn("bg-panel px-5 py-4", i < 3 ? "sm:col-span-2 lg:col-span-1" : "sm:col-span-3 lg:col-span-1", i === 4 && "col-span-2")}
        >
          <p className="text-[13px] text-muted-foreground">{it.label}</p>
          <p className={cn("mt-1 text-[28px] font-semibold leading-none tracking-tight tabular", it.tone)}>{it.value}</p>
          <p className="mt-1.5 text-[12px] text-muted-foreground/80">{it.hint}</p>
        </div>
      ))}
    </section>
  );
}
