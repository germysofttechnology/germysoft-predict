import { useEffect, useMemo, useRef, useState } from "react";
import type { MatchInsight } from "@/types/domain";
import { ProbabilityBar, ProbabilityLegend } from "@/components/brand/ProbabilityBar";
import { formatDateLong, formatTime, capitalize } from "@/lib/format";
import { cn } from "@/lib/utils";

const PX_PER_HOUR = 200;
const CHIP_W = 158;
const CHIP_H = 96;
const LANE_H = 108;

/**
 * Programme du jour : frise horaire où chaque match est placé à son heure
 * de coup d'envoi, avec sa répartition 1X2 estimée.
 */
export function SlateTimeline({ insights, onSelect }: { insights: MatchInsight[]; onSelect: (i: MatchInsight) => void }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  const scrollRef = useRef<HTMLDivElement>(null);

  const layout = useMemo(() => {
    if (!insights.length) return null;
    const hours = insights.map((i) => {
      const d = new Date(i.match.kickoff);
      return d.getHours() + d.getMinutes() / 60;
    });
    const start = Math.max(0, Math.floor(Math.min(...hours)) - 1);
    const end = Math.min(24, Math.ceil(Math.max(...hours)) + 2);
    const chipHours = (CHIP_W + 10) / PX_PER_HOUR;
    const laneEnds: number[] = [];
    const items = insights.map((ins, idx) => {
      const h = hours[idx];
      let lane = laneEnds.findIndex((e) => e <= h);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(0);
      }
      laneEnds[lane] = h + chipHours;
      return { ins, x: (h - start) * PX_PER_HOUR, lane };
    });
    return { start, end, items, lanes: laneEnds.length, width: (end - start) * PX_PER_HOUR + CHIP_W };
  }, [insights]);

  const nowHour = now.getHours() + now.getMinutes() / 60;
  const nowX = layout && nowHour >= layout.start && nowHour <= layout.end ? (nowHour - layout.start) * PX_PER_HOUR : null;

  // Centre la frise sur l'heure courante au premier rendu
  useEffect(() => {
    if (scrollRef.current && nowX !== null) {
      // Aligne le bord gauche sur une graduation horaire avant « maintenant » (1 h sur mobile, 2 h sur grand écran)
      const hoursBefore = scrollRef.current.clientWidth >= 900 ? 2 : 1;
      scrollRef.current.scrollLeft = Math.max(0, (Math.floor(nowHour) - hoursBefore - layout!.start) * PX_PER_HOUR);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout]);

  const competitions = new Set(insights.map((i) => i.competition.id)).size;
  const upcoming = insights.filter((i) => i.match.status === "scheduled").length;

  return (
    <section className="panel overflow-hidden" aria-labelledby="slate-title">
      <div className="flex flex-col gap-3 px-5 pb-4 pt-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[13px] text-muted-foreground">{capitalize(formatDateLong(now))}</p>
          <h2 id="slate-title" className="mt-1 text-xl font-semibold tracking-tight sm:text-[22px]">
            {insights.length} matchs aujourd'hui, {upcoming} encore à jouer
          </h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            {competitions} compétitions. Touchez un match pour voir le détail des probabilités.
          </p>
        </div>
        <ProbabilityLegend />
      </div>

      {layout ? (
        <div ref={scrollRef} className="scrollbar-thin overflow-x-auto border-t bg-background/40">
          <div className="relative" style={{ width: layout.width, height: layout.lanes * LANE_H + 44 }}>
            {/* Graduations horaires */}
            {Array.from({ length: layout.end - layout.start + 1 }, (_, i) => layout.start + i).map((h) => (
              <div key={h} className="absolute bottom-0 top-0" style={{ left: (h - layout.start) * PX_PER_HOUR + 16 }}>
                <div className="h-full w-px bg-border/60" />
                <span className="absolute left-1.5 top-2 text-[11px] tabular text-muted-foreground">{String(h).padStart(2, "0")}h</span>
              </div>
            ))}

            {/* Repère « maintenant » */}
            {nowX !== null && (
              <div className="pointer-events-none absolute bottom-0 top-0 z-10" style={{ left: nowX + 16 }}>
                <div className="h-full w-[2px] bg-warning/80" />
                <span className="absolute -left-[1px] top-1.5 whitespace-nowrap rounded-sm bg-warning px-1.5 py-px text-[10px] font-semibold text-[#0B1220]">
                  {formatTime(now.toISOString())}
                </span>
              </div>
            )}

            {layout.items.map(({ ins, x, lane }) => {
              const done = ins.match.status === "finished";
              const live = ins.match.status === "live";
              return (
                <button
                  key={ins.match.id}
                  type="button"
                  onClick={() => onSelect(ins)}
                  className={cn(
                    "absolute flex flex-col overflow-hidden rounded-lg border bg-panel px-3 py-2.5 text-left transition-colors hover:border-primary/60 hover:bg-panel-raised focus-visible:z-20",
                    done && "opacity-55 hover:opacity-100",
                    live && "border-destructive/50",
                  )}
                  style={{ left: x + 16, top: 34 + lane * LANE_H, width: CHIP_W, height: CHIP_H }}
                  aria-label={`${ins.match.home.name} contre ${ins.match.away.name}, ${formatTime(ins.match.kickoff)}, ${ins.competition.name}`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="font-medium tabular text-foreground">{formatTime(ins.match.kickoff)}</span>
                      <span className="truncate">{ins.competition.name}</span>
                    </span>
                    {live && <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-destructive" title="En cours" />}
                    {!live && ins.bestValue && ins.match.status === "scheduled" && (
                      <span
                        className="shrink-0 rounded-sm bg-success/15 px-1 text-[10px] font-semibold text-success"
                        title="Écart favorable estimé (EV positive)"
                      >
                        EV+
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-[13px] font-semibold">
                    <span className="truncate">{ins.match.home.shortName}</span>
                    <span className="font-normal text-muted-foreground">
                      {ins.match.score && ins.match.score.home != null ? (
                        <span className="tabular font-semibold text-foreground">
                          {ins.match.score.home}-{ins.match.score.away}
                        </span>
                      ) : (
                        "–"
                      )}
                    </span>
                    <span className="truncate">{ins.match.away.shortName}</span>
                  </div>
                  <div className="mt-2">
                    {ins.stats ? (
                      <ProbabilityBar p={ins.stats.probabilities} size="sm" />
                    ) : ins.marketProbabilities ? (
                      <div title="Probabilités implicites du marché, marge retirée">
                        <ProbabilityBar p={ins.marketProbabilities} size="xs" className="opacity-70" />
                        <p className="mt-1 text-[10px] text-muted-foreground">Marché sans marge</p>
                      </div>
                    ) : (
                      <p className="text-[10px] text-muted-foreground">
                        {ins.statsNote ? "Probabilités en attente de données" : "Données insuffisantes"}
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <p className="border-t px-5 py-8 text-sm text-muted-foreground">Aucun match programmé aujourd'hui.</p>
      )}
    </section>
  );
}
