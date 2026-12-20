import { ArrowUpDown, Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { MatchInsight } from "@/types/domain";
import { ProbabilityBar } from "@/components/brand/ProbabilityBar";
import { MatchStatusBadge } from "@/components/match/MatchStatusBadge";
import { EmptyState } from "@/components/common/states";
import { Input, Select } from "@/components/ui/input";
import { formatOdds, formatPercent, formatSigned, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";

type SortKey = "kickoff" | "ev" | "quality";
type StatusFilter = "upcoming" | "all" | "live" | "finished";

export function MatchesTable({
  insights,
  onSelect,
  initialQuery = "",
  limit,
  defaultStatus = "upcoming",
}: {
  insights: MatchInsight[];
  onSelect: (i: MatchInsight) => void;
  initialQuery?: string;
  limit?: number;
  defaultStatus?: StatusFilter;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [competition, setCompetition] = useState("all");
  const [status, setStatus] = useState<StatusFilter>(defaultStatus);
  const [valueOnly, setValueOnly] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "kickoff", dir: 1 });

  const competitions = useMemo(() => {
    const m = new Map<string, string>();
    insights.forEach((i) => m.set(i.competition.id, i.competition.name));
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [insights]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = insights.filter((i) => {
      if (competition !== "all" && i.competition.id !== competition) return false;
      if (status === "upcoming" && i.match.status !== "scheduled") return false;
      if (status === "live" && i.match.status !== "live") return false;
      if (status === "finished" && i.match.status !== "finished") return false;
      if (valueOnly && !i.bestValue) return false;
      if (q && ![i.match.home.name, i.match.away.name, i.competition.name].some((s) => s.toLowerCase().includes(q))) return false;
      return true;
    });
    const val = (i: MatchInsight) =>
      sort.key === "kickoff"
        ? new Date(i.match.kickoff).getTime()
        : sort.key === "ev"
          ? (i.bestValue?.expectedValue ?? -1)
          : i.match.dataQuality.score;
    return filtered.sort((a, b) => (val(a) - val(b)) * sort.dir);
  }, [insights, query, competition, status, valueOnly, sort]);

  const shown = limit ? rows.slice(0, limit) : rows;

  const SortHeader = ({ k, children, className }: { k: SortKey; children: string; className?: string }) => (
    <th className={cn("px-3 py-2.5 font-normal", className)} aria-sort={sort.key === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        className="inline-flex items-center gap-1 hover:text-foreground"
        onClick={() => setSort((s) => ({ key: k, dir: s.key === k ? ((s.dir * -1) as 1 | -1) : k === "kickoff" ? 1 : -1 }))}
      >
        {children}
        <ArrowUpDown className={cn("size-3", sort.key === k ? "text-foreground" : "opacity-40")} />
      </button>
    </th>
  );

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
        <div className="relative min-w-[180px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrer par équipe"
            className="h-9 pl-8"
            aria-label="Filtrer par équipe"
          />
        </div>
        <Select value={competition} onChange={(e) => setCompetition(e.target.value)} aria-label="Compétition">
          <option value="all">Toutes les compétitions</option>
          {competitions.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
        <Select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} aria-label="Statut">
          <option value="upcoming">À venir</option>
          <option value="live">En cours</option>
          <option value="finished">Terminés</option>
          <option value="all">Tous</option>
        </Select>
        <label className="flex h-9 cursor-pointer items-center gap-2 rounded-md border border-input px-2.5 text-sm text-muted-foreground has-[:checked]:border-success/40 has-[:checked]:text-success">
          <input type="checkbox" checked={valueOnly} onChange={(e) => setValueOnly(e.target.checked)} className="accent-[#16A34A]" />
          EV+ uniquement
        </label>
      </div>

      {shown.length ? (
        <>
          {/* Mobile : cartes */}
          <ul className="divide-y border-t md:hidden">
            {shown.map((i) => (
              <li key={i.match.id}>
                <button type="button" onClick={() => onSelect(i)} className="w-full px-5 py-3.5 text-left transition-colors active:bg-muted/50">
                  <div className="flex items-center justify-between gap-3 text-[12px] text-muted-foreground">
                    <span className="truncate">
                      <span className="font-medium tabular text-foreground">{formatTime(i.match.kickoff)}</span> {i.competition.name}
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {i.match.status !== "scheduled" && <MatchStatusBadge status={i.match.status} />}
                      <QualityScore score={i.match.dataQuality.score} />
                    </span>
                  </div>
                  <p className="mt-1 text-sm font-medium">
                    {i.match.home.name} <ScoreSep insight={i} /> {i.match.away.name}
                  </p>
                  <div className="mt-2">
                    <ProbCell insight={i} labels />
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[12px] tabular text-muted-foreground">
                    <span>
                      {i.odds
                        ? `Cotes ${formatOdds(i.odds.home)} / ${formatOdds(i.odds.draw)} / ${formatOdds(i.odds.away)}`
                        : "Cotes non disponibles"}
                    </span>
                    {i.bestValue && <span className="font-medium text-success">EV {formatSigned(i.bestValue.expectedValue * 100, 1, " %")}</span>}
                  </div>
                </button>
              </li>
            ))}
          </ul>
          <div tabIndex={0} className="scrollbar-thin hidden overflow-x-auto border-t md:block">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <SortHeader k="kickoff" className="pl-5">
                    Heure
                  </SortHeader>
                  <th className="px-3 py-2.5 font-normal">Match</th>
                  <th className="w-[180px] px-3 py-2.5 font-normal">Probabilités 1X2</th>
                  <th className="py-2.5 pl-3 pr-1 text-right font-normal">1</th>
                  <th className="px-1 py-2.5 text-right font-normal">X</th>
                  <th className="py-2.5 pl-1 pr-3 text-right font-normal">2</th>
                  <SortHeader k="ev" className="text-right">
                    EV max
                  </SortHeader>
                  <SortHeader k="quality" className="pr-5 text-right">
                    Données
                  </SortHeader>
                </tr>
              </thead>
              <tbody>
                {shown.map((i) => (
                  <tr
                    key={i.match.id}
                    onClick={() => onSelect(i)}
                    onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onSelect(i))}
                    tabIndex={0}
                    className="cursor-pointer border-t transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-inset"
                  >
                    <td className="py-3 pl-5 pr-3 align-top">
                      <div className="font-medium tabular">{formatTime(i.match.kickoff)}</div>
                      {i.match.status !== "scheduled" && (
                        <div className="mt-1">
                          <MatchStatusBadge status={i.match.status} />
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-medium">
                        {i.match.home.name} <ScoreSep insight={i} /> {i.match.away.name}
                      </div>
                      <div className="text-xs text-muted-foreground">{i.competition.name}</div>
                    </td>
                    <td className="px-3 py-3">
                      <ProbCell insight={i} />
                    </td>
                    {i.odds ? (
                      <>
                        <td className="py-3 pl-3 pr-1 text-right tabular">{formatOdds(i.odds.home)}</td>
                        <td className="px-1 py-3 text-right tabular">{formatOdds(i.odds.draw)}</td>
                        <td className="py-3 pl-1 pr-3 text-right tabular">{formatOdds(i.odds.away)}</td>
                      </>
                    ) : (
                      <td colSpan={3} className="px-3 py-3 text-right text-xs text-muted-foreground">
                        Cotes non disponibles
                      </td>
                    )}
                    <td className="px-3 py-3 text-right tabular">
                      {i.bestValue ? (
                        <span className="font-medium text-success">{formatSigned(i.bestValue.expectedValue * 100, 1, " %")}</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="py-3 pl-3 pr-5 text-right">
                      <QualityScore score={i.match.dataQuality.score} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="border-t">
          <EmptyState icon={Search} title="Aucun match ne correspond à ces filtres">
            Élargissez la compétition ou le statut, ou effacez la recherche.
          </EmptyState>
        </div>
      )}
      {limit && rows.length > limit && (
        <p className="border-t px-5 py-3 text-[13px] text-muted-foreground">
          {limit} matchs affichés sur {rows.length}.
        </p>
      )}
    </div>
  );
}

function ScoreSep({ insight }: { insight: MatchInsight }) {
  const sc = insight.match.score;
  if (sc && sc.home != null && sc.away != null) {
    return (
      <span className="mx-1 rounded bg-muted px-1.5 py-0.5 text-[13px] font-semibold tabular">
        {sc.home} - {sc.away}
      </span>
    );
  }
  return <span className="font-normal text-muted-foreground">–</span>;
}

/** Probabilités du modèle ; à défaut, probabilités implicites du marché clairement étiquetées. */
function ProbCell({ insight: i, labels = false }: { insight: MatchInsight; labels?: boolean }) {
  const p = i.stats?.probabilities ?? i.marketProbabilities;
  if (!p)
    return <span className="text-xs text-muted-foreground">{i.statsNote ? "Probabilités en attente de données" : "Données insuffisantes"}</span>;
  const isMarket = !i.stats;
  return (
    <div title={isMarket ? "Probabilités implicites du marché, marge du bookmaker retirée" : "Estimation du modèle statistique"}>
      <ProbabilityBar p={p} size="sm" showLabels={labels} className={isMarket ? "opacity-70" : undefined} />
      {!labels && (
        <div className="mt-1 flex justify-between text-[11px] tabular text-muted-foreground">
          <span>{formatPercent(p.home)}</span>
          <span>{formatPercent(p.draw)}</span>
          <span>{formatPercent(p.away)}</span>
        </div>
      )}
      {isMarket && <p className="mt-0.5 text-[10px] text-muted-foreground">Marché sans marge</p>}
    </div>
  );
}

export function QualityScore({ score }: { score: number }) {
  const tone = score >= 75 ? "bg-success" : score >= 55 ? "bg-warning" : "bg-destructive";
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] tabular" title={`Qualité des données : ${score}/100`}>
      <span className={cn("size-1.5 rounded-full", tone)} />
      {score}
    </span>
  );
}
