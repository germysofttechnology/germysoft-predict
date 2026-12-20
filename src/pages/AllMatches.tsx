import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useMatchesOfDay } from "@/hooks/useData";
import { useCompetitions } from "@/hooks/useAccountQueries";
import { useDataSource } from "@/providers/DataSourceProvider";
import { isSetupRequired } from "@/services/data/DataSource";
import { supabase } from "@/services/supabase/client";
import type { MatchInsight } from "@/types/domain";
import { MatchesTable } from "@/components/dashboard/MatchesTable";
import { MatchDetailDialog } from "@/components/match/MatchDetailDialog";
import { PageHeader } from "@/components/common/PageHeader";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { EmptyState, ErrorState, SetupRequiredState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { capitalize, formatDateLong, formatRelative } from "@/lib/format";

const toInputValue = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export default function AllMatches() {
  const source = useDataSource();
  const [date, setDate] = useState(() => new Date());
  const [selected, setSelected] = useState<MatchInsight | null>(null);
  const { data, isLoading, isError, error, refetch } = useMatchesOfDay(date);
  const shift = (n: number) => setDate((d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
  const isToday = toInputValue(date) === toInputValue(new Date());

  return (
    <div className="space-y-5">
      <PageHeader
        title="Tous les matchs"
        demo={source.kind === "demo"}
        description="Calendrier, résultats et classements des compétitions suivies."
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="icon" onClick={() => shift(-1)} aria-label="Jour précédent">
          <ChevronLeft />
        </Button>
        <Input
          type="date"
          value={toInputValue(date)}
          onChange={(e) => e.target.value && setDate(new Date(`${e.target.value}T12:00:00`))}
          className="h-9 w-auto"
          aria-label="Date"
        />
        <Button variant="secondary" size="icon" onClick={() => shift(1)} aria-label="Jour suivant">
          <ChevronRight />
        </Button>
        {!isToday && (
          <Button variant="ghost" size="sm" onClick={() => setDate(new Date())}>
            Aujourd'hui
          </Button>
        )}
        <p className="ml-1 text-sm text-muted-foreground">{capitalize(formatDateLong(date))}</p>
      </div>

      {isLoading && (
        <div className="panel space-y-3 p-5">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-11 w-full" />
          ))}
        </div>
      )}
      {isError && <ErrorState error={error} onRetry={() => refetch()} />}
      {data && isSetupRequired(data) && <SetupRequiredState setup={data} />}
      {data &&
        !isSetupRequired(data) &&
        (data.length ? (
          <Panel className="pt-4">
            <MatchesTable key={toInputValue(date)} insights={data} onSelect={setSelected} defaultStatus="all" />
          </Panel>
        ) : (
          <div className="panel">
            <EmptyState icon={CalendarDays} title="Aucun match synchronisé pour cette date">
              Le calendrier couvre la veille et les 7 prochains jours des compétitions associées au fournisseur.
            </EmptyState>
          </div>
        ))}

      <StandingsPanel />
      <MatchDetailDialog insight={selected} onOpenChange={(o) => !o && setSelected(null)} />
    </div>
  );
}

function StandingsPanel() {
  const source = useDataSource();
  const competitions = useCompetitions();
  const [competitionId, setCompetitionId] = useState<string>("");
  const compId = competitionId || competitions.data?.[0]?.id || "";

  const standings = useQuery({
    queryKey: ["standings", compId],
    enabled: Boolean(supabase && compId && source.kind === "live"),
    queryFn: async () => {
      const { data, error } = await supabase!
        .from("standings")
        .select(
          "season, group_name, position, played, won, drawn, lost, goals_for, goals_against, points, form, updated_at, source, team:teams(name)",
        )
        .eq("competition_id", compId)
        .order("season", { ascending: false })
        .order("group_name")
        .order("position");
      if (error) throw new Error(error.message);
      const latest = data?.[0]?.season;
      return (data ?? []).filter((r) => r.season === latest);
    },
  });

  if (source.kind !== "live") {
    return (
      <Panel>
        <PanelHeader title="Classements" />
        <p className="border-t px-5 py-6 text-sm text-muted-foreground">
          Les classements proviennent du fournisseur de données réel : ils ne sont pas simulés en démonstration.
        </p>
      </Panel>
    );
  }

  const rows = standings.data ?? [];
  return (
    <Panel>
      <PanelHeader
        title="Classement"
        description={rows[0] ? `Saison ${rows[0].season}, mis à jour ${formatRelative(rows[0].updated_at)} (${rows[0].source})` : undefined}
        action={
          <Select value={compId} onChange={(e) => setCompetitionId(e.target.value)} aria-label="Compétition">
            {(competitions.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        }
      />
      {standings.isLoading ? (
        <div className="space-y-2 border-t p-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
      ) : standings.isError ? (
        <ErrorState error={standings.error} className="m-5" />
      ) : rows.length ? (
        <div tabIndex={0} className="scrollbar-thin overflow-x-auto border-t">
          <table className="w-full min-w-[620px] text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                {["#", "Équipe", "J", "G", "N", "P", "BP", "BC", "Diff.", "Pts", "Forme"].map((h, i) => (
                  <th key={h} className={i === 1 ? "px-3 py-2.5 text-left font-normal" : "px-2 py-2.5 text-right font-normal"}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, idx) => {
                const team = (r.team as unknown as { name: string } | null)?.name ?? "—";
                const groupChanged = idx === 0 || rows[idx - 1].group_name !== r.group_name;
                return (
                  <Fragment key={`${r.group_name}-${team}`}>
                    {r.group_name && groupChanged && (
                      <tr className="border-t bg-muted/40">
                        <td colSpan={11} className="px-3 py-1.5 text-xs font-medium">
                          {r.group_name}
                        </td>
                      </tr>
                    )}
                    <tr className="border-t tabular">
                      <td className="px-2 py-2 text-right text-muted-foreground">{r.position ?? "—"}</td>
                      <td className="px-3 py-2 font-medium">{team}</td>
                      <td className="px-2 py-2 text-right">{r.played ?? "—"}</td>
                      <td className="px-2 py-2 text-right">{r.won ?? "—"}</td>
                      <td className="px-2 py-2 text-right">{r.drawn ?? "—"}</td>
                      <td className="px-2 py-2 text-right">{r.lost ?? "—"}</td>
                      <td className="px-2 py-2 text-right">{r.goals_for ?? "—"}</td>
                      <td className="px-2 py-2 text-right">{r.goals_against ?? "—"}</td>
                      <td className="px-2 py-2 text-right">{r.goals_for != null && r.goals_against != null ? r.goals_for - r.goals_against : "—"}</td>
                      <td className="px-2 py-2 text-right font-semibold">{r.points ?? "—"}</td>
                      <td className="px-2 py-2 text-right text-xs text-muted-foreground">{r.form ?? "—"}</td>
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="border-t px-5 py-6 text-sm text-muted-foreground">Aucun classement synchronisé pour cette compétition.</p>
      )}
    </Panel>
  );
}
