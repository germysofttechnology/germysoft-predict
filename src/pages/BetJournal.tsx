import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Trash2 } from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { AccountRequired } from "@/components/common/AccountRequired";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { ErrorState, SetupRequiredState } from "@/components/common/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDashboard } from "@/hooks/useData";
import { useBetJournal } from "@/hooks/useBetJournal";
import { useOddsAlerts } from "@/hooks/useOddsAlerts";
import { buildIcs, type CalendarEvent } from "@/lib/calendar/ics";
import { formatDateTime, formatDecimal, formatOdds, formatPercent } from "@/lib/format";
import { journalSummary, settleBet } from "@/lib/stats/journal";
import { selectionLabel, type SettlementStatus } from "@/lib/stats/settlement";
import { isSetupRequired } from "@/services/data/DataSource";
import { validateNewEntry, type JournalEntry, type MatchSnapshot } from "@/services/data/journal";
import { useAuth } from "@/providers/AuthProvider";
import type { MatchInsight } from "@/types/domain";

type Selection = "home" | "draw" | "away";
const SELECTIONS: { id: Selection; label: string; key: "home" | "draw" | "away" }[] = [
  { id: "home", label: "1", key: "home" },
  { id: "draw", label: "X", key: "draw" },
  { id: "away", label: "2", key: "away" },
];

const STATUS_BADGE: Record<SettlementStatus, { label: string; variant: "cyan" | "success" | "danger" | "neutral" }> = {
  unsettled: { label: "En attente", variant: "cyan" },
  won: { label: "Gagnée", variant: "success" },
  lost: { label: "Perdue", variant: "danger" },
  void: { label: "Remboursée", variant: "neutral" },
};

const signed = (x: number) => `${x > 0 ? "+" : ""}${formatDecimal(x, 2)}`;

function snapshotOf(i: MatchInsight): MatchSnapshot {
  return {
    homeName: i.match.home.name,
    awayName: i.match.away.name,
    kickoffAt: i.match.kickoff,
    facts: {
      status: i.match.status,
      home: i.match.score?.home ?? null,
      away: i.match.score?.away ?? null,
      decidedIn: null,
      regularHome: null,
      regularAway: null,
      competitionKind: "league",
    },
  };
}

export default function BetJournal() {
  const { session } = useAuth();
  const demo = session?.mode === "demo";
  const mode = session?.mode === "live" ? "live" : demo ? "demo" : null;
  const dashboard = useDashboard();
  const journal = useBetJournal(mode);
  const alerts = useOddsAlerts(mode);
  const [matchId, setMatchId] = useState("");
  const [selection, setSelection] = useState<Selection>("home");
  const [odds, setOdds] = useState("");
  const [stake, setStake] = useState("");
  const [note, setNote] = useState("");

  const data = dashboard.data && !isSetupRequired(dashboard.data) ? dashboard.data : null;
  const now = Date.now();
  const upcoming = useMemo(
    () => (data?.insights ?? []).filter((i) => i.match.status === "scheduled" && new Date(i.match.kickoff).getTime() > now),
    [data, now],
  );
  const chosen = upcoming.find((i) => i.match.id === matchId) ?? null;

  const settled = journal.entries.map((e) => ({
    entry: e,
    result: settleBet({ market: e.market, selection: e.selection, odds: e.odds, stake: e.stake, facts: e.facts }),
  }));
  const summary = journalSummary(settled.map((x) => ({ status: x.result.status, stake: x.entry.stake, net: x.result.net })));

  const exportCalendar = () => {
    const nowMs = Date.now();
    const events: CalendarEvent[] = [
      ...journal.entries
        .filter((e) => new Date(e.kickoffAt).getTime() > nowMs)
        .map((e) => ({
          uid: `journal-${e.id}`,
          start: e.kickoffAt,
          summary: `${e.homeName} – ${e.awayName}`,
          description: `Sélection enregistrée au journal : ${e.selection}, cote ${e.odds}. Aucun pari n'est placé depuis GermySoft-Predict.`,
        })),
      ...alerts.alerts
        .filter((a) => new Date(a.kickoffAt).getTime() > nowMs)
        .map((a) => ({
          uid: `alerte-${a.id}`,
          start: a.kickoffAt,
          summary: `${a.homeName} – ${a.awayName}`,
          description: `Alerte de cote suivie dans GermySoft-Predict (seuil ${a.threshold}).`,
        })),
    ];
    if (events.length === 0) return toast.error("Aucune rencontre à venir à exporter.");
    const blob = new Blob([buildIcs(events, new Date())], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "germysoft-predict-rencontres.ics";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast.success(`${events.length} rencontre(s) exportée(s).`);
  };

  if (mode === null) {
    return (
      <div className="space-y-5">
        <PageHeader title="Journal de paris" demo={false} />
        <AccountRequired feature="Le journal de paris personnel" />
      </div>
    );
  }

  const pickMatch = (id: string) => {
    setMatchId(id);
    const i = upcoming.find((x) => x.match.id === id);
    setOdds(i?.odds ? String(i.odds[selection]) : "");
  };
  const pickSelection = (s: Selection) => {
    setSelection(s);
    if (chosen?.odds) setOdds(String(chosen.odds[s]));
  };

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!chosen) return toast.error("Choisissez une rencontre à venir.");
    const entry = { matchId, selection, odds: Number(odds.replace(",", ".")), stake: Number(stake.replace(",", ".")), note: note.trim() || null };
    const problem = validateNewEntry(entry);
    if (problem) return toast.error(problem);
    journal.add.mutate(
      { entry, snapshot: snapshotOf(chosen) },
      {
        onSuccess: () => {
          toast.success("Sélection ajoutée au journal.");
          setStake("");
          setNote("");
        },
        onError: (e) => toast.error(e.message),
      },
    );
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Journal de paris"
        description="Notez vos sélections et suivez leur résultat mesuré. Aucun pari n'est placé depuis cette page."
        demo={demo}
      />

      {dashboard.isError && <ErrorState error={dashboard.error} onRetry={() => dashboard.refetch()} />}
      {dashboard.data && isSetupRequired(dashboard.data) && <SetupRequiredState setup={dashboard.data} />}

      <Panel>
        <PanelHeader title="Résumé" description="Résultat net mesuré sur les sélections réglées. Une espérance n'est jamais un gain." />
        <div className="space-y-3 px-5 pb-5">
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-xs text-muted-foreground">Sélections</dt>
              <dd className="font-semibold tabular">{summary.count}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">En attente</dt>
              <dd className="font-semibold tabular">{summary.pending}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Gagnées / perdues</dt>
              <dd className="font-semibold tabular">
                {summary.won} / {summary.lost}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Résultat net mesuré</dt>
              <dd className="font-semibold tabular">
                {signed(summary.net)}
                {summary.roi != null && (
                  <span className="ml-2 text-xs font-normal text-muted-foreground">({formatPercent(summary.roi, 1)} des mises)</span>
                )}
              </dd>
            </div>
          </dl>
        </div>
      </Panel>

      <Panel>
        <PanelHeader title="Nouvelle sélection" description="Matchs à venir uniquement. La cote est pré-remplie avec la cote observée, modifiable." />
        <div className="space-y-3 px-5 pb-5">
          {upcoming.length === 0 ? (
            <p className="text-sm text-muted-foreground">Aucun match à venir à noter pour le moment.</p>
          ) : (
            <form className="grid grid-cols-1 gap-3 sm:grid-cols-2" onSubmit={submit}>
              <label className="grid min-w-0 gap-1 text-sm sm:col-span-2">
                <span className="text-xs text-muted-foreground">Rencontre</span>
                <select className="h-9 w-full min-w-0 rounded-md border bg-background px-2" value={matchId} onChange={(e) => pickMatch(e.target.value)} required>
                  <option value="">Choisir une rencontre</option>
                  {upcoming.map((i) => (
                    <option key={i.match.id} value={i.match.id}>
                      {i.match.home.name} – {i.match.away.name} ({formatDateTime(i.match.kickoff)})
                    </option>
                  ))}
                </select>
              </label>
              <fieldset className="grid gap-1 text-sm sm:col-span-2">
                <legend className="text-xs text-muted-foreground">Issue</legend>
                <div className="flex gap-2">
                  {SELECTIONS.map((s) => (
                    <label
                      key={s.id}
                      className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10"
                    >
                      <input
                        type="radio"
                        name="selection"
                        value={s.id}
                        checked={selection === s.id}
                        onChange={() => pickSelection(s.id)}
                        className="sr-only"
                      />
                      <span className="font-semibold">{s.label}</span>
                      {chosen?.odds && <span className="tabular text-muted-foreground">{formatOdds(chosen.odds[s.key])}</span>}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="grid gap-1 text-sm">
                <span className="text-xs text-muted-foreground">Cote</span>
                <Input inputMode="decimal" value={odds} onChange={(e) => setOdds(e.target.value)} placeholder="2.10" required />
              </label>
              <label className="grid gap-1 text-sm">
                <span className="text-xs text-muted-foreground">Mise (montant saisi, sans devise)</span>
                <Input inputMode="decimal" value={stake} onChange={(e) => setStake(e.target.value)} placeholder="5000" required />
              </label>
              <label className="grid gap-1 text-sm sm:col-span-2">
                <span className="text-xs text-muted-foreground">Note (facultative, 240 caractères)</span>
                <Input value={note} maxLength={240} onChange={(e) => setNote(e.target.value)} />
              </label>
              <div className="sm:col-span-2 flex items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">Une entrée ne peut être ajoutée ou supprimée qu'avant le coup d'envoi.</p>
                <Button type="submit" disabled={journal.add.isPending}>
                  Ajouter au journal
                </Button>
              </div>
            </form>
          )}
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title="Calendrier"
          description="Exportez les rencontres à venir de vos sélections et alertes vers votre agenda (fichier .ics)."
        />
        <div className="px-5 pb-5">
          <Button variant="outline" onClick={exportCalendar} disabled={journal.isLoading || alerts.isLoading}>
            Exporter mes rencontres (.ics)
          </Button>
        </div>
      </Panel>

      <Panel>
        <PanelHeader title="Sélections enregistrées" />
        <div className="space-y-3 px-5 pb-5">
          {journal.isLoading && <p className="text-sm text-muted-foreground">Chargement du journal…</p>}
          {journal.isError && <ErrorState error={journal.error} />}
          {!journal.isLoading && !journal.isError && settled.length === 0 && (
            <p className="text-sm text-muted-foreground">Aucune sélection enregistrée.</p>
          )}
          {settled.length > 0 && (
            <ul className="divide-y" aria-label="Sélections enregistrées">
              {settled.map(({ entry, result }) => (
                <JournalRowView
                  key={entry.id}
                  entry={entry}
                  status={result.status}
                  net={result.net}
                  onRemove={() => journal.remove.mutate(entry.id, { onError: (e) => toast.error(e.message) })}
                />
              ))}
            </ul>
          )}
        </div>
      </Panel>
    </div>
  );
}

function JournalRowView({
  entry,
  status,
  net,
  onRemove,
}: {
  entry: JournalEntry;
  status: SettlementStatus;
  net: number | null;
  onRemove: () => void;
}) {
  const badge = STATUS_BADGE[status];
  const locked = new Date(entry.kickoffAt).getTime() <= Date.now();
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">
          {entry.homeName} – {entry.awayName}
        </p>
        <p className="text-xs text-muted-foreground">
          {selectionLabel(entry.market, entry.selection)} · cote <span className="tabular">{formatOdds(entry.odds)}</span> · mise{" "}
          <span className="tabular">{formatDecimal(entry.stake, 2)}</span> · {formatDateTime(entry.kickoffAt)}
        </p>
        {entry.note && <p className="mt-0.5 text-xs text-muted-foreground">{entry.note}</p>}
      </div>
      <Badge variant={badge.variant}>{badge.label}</Badge>
      <span className="w-24 text-right text-sm font-semibold tabular" aria-label="Résultat net">
        {net == null ? "—" : signed(net)}
      </span>
      <Button
        variant="ghost"
        size="sm"
        onClick={onRemove}
        disabled={locked}
        aria-label={locked ? "Suppression verrouillée : coup d'envoi passé" : "Supprimer cette sélection"}
      >
        <Trash2 />
      </Button>
    </li>
  );
}
