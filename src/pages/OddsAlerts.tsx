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
import { useOddsAlerts } from "@/hooks/useOddsAlerts";
import { formatDateTime, formatOdds } from "@/lib/format";
import { MAX_ACTIVE_ALERTS, validateAlertThreshold, type AlertDirection } from "@/lib/odds/alerts";
import { SELECTION_LABEL, type AlertSelection, type UserOddsAlert } from "@/services/data/oddsAlerts";
import { isSetupRequired } from "@/services/data/DataSource";
import { useAuth } from "@/providers/AuthProvider";
import type { MatchInsight } from "@/types/domain";

const SELECTIONS: AlertSelection[] = ["home", "draw", "away"];

const DIRECTION_LABEL: Record<AlertDirection, string> = {
  at_least: "atteint ou dépasse",
  at_most: "descend à ou sous",
};

function describe(a: UserOddsAlert): string {
  return `${SELECTION_LABEL[a.selection]} ${DIRECTION_LABEL[a.direction]} ${formatOdds(a.threshold)}`;
}

export default function OddsAlerts() {
  const { session } = useAuth();
  const demo = session?.mode === "demo";
  const mode = session?.mode === "live" ? "live" : demo ? "demo" : null;
  const dashboard = useDashboard();
  const alerts = useOddsAlerts(mode);
  const [matchId, setMatchId] = useState("");
  const [selection, setSelection] = useState<AlertSelection>("home");
  const [direction, setDirection] = useState<AlertDirection>("at_least");
  const [threshold, setThreshold] = useState("");

  const data = dashboard.data && !isSetupRequired(dashboard.data) ? dashboard.data : null;
  const now = Date.now();
  const upcoming = useMemo(
    () => (data?.insights ?? []).filter((i: MatchInsight) => i.match.status === "scheduled" && new Date(i.match.kickoff).getTime() > now),
    [data, now],
  );
  const chosen = upcoming.find((i) => i.match.id === matchId) ?? null;
  const activeCount = alerts.alerts.filter((a) => a.active).length;

  if (mode === null) {
    return (
      <div className="space-y-5">
        <PageHeader title="Alertes de cotes" demo={false} />
        <AccountRequired feature="Les alertes de cotes personnalisées" />
      </div>
    );
  }

  const suggested = (i: MatchInsight | null, s: AlertSelection): string => (i?.odds ? String(i.odds[s]) : "");

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!chosen) return toast.error("Choisissez une rencontre à venir.");
    if (activeCount >= MAX_ACTIVE_ALERTS) return toast.error(`Limite atteinte : ${MAX_ACTIVE_ALERTS} alertes actives au maximum.`);
    const parsed = validateAlertThreshold(threshold);
    if (!parsed.ok) return toast.error(parsed.message);
    alerts.add.mutate(
      {
        matchId,
        selection,
        direction,
        threshold: parsed.value,
        display: { homeName: chosen.match.home.name, awayName: chosen.match.away.name, kickoffAt: chosen.match.kickoff },
      },
      {
        onSuccess: () => toast.success("Alerte enregistrée."),
        onError: (e) => toast.error(e.message),
      },
    );
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Alertes de cotes"
        description="Soyez prévenu quand une cote atteint votre seuil avant le coup d'envoi. Une alerte ne se déclenche qu'une fois."
        demo={demo}
      />

      {dashboard.isError && <ErrorState error={dashboard.error} onRetry={() => dashboard.refetch()} />}
      {dashboard.data && isSetupRequired(dashboard.data) && <SetupRequiredState setup={dashboard.data} />}

      <Panel>
        <PanelHeader
          title="Nouvelle alerte"
          description={`Les cotes sont vérifiées toutes les 10 minutes à partir des cotes enregistrées. ${activeCount} alerte(s) active(s) sur ${MAX_ACTIVE_ALERTS}.`}
        />
        <form onSubmit={submit} className="grid gap-4 px-5 pb-5 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <label htmlFor="alert-match" className="text-sm font-medium">
              Rencontre à venir
            </label>
            <select
              id="alert-match"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={matchId}
              onChange={(e) => {
                setMatchId(e.target.value);
                setThreshold(suggested(upcoming.find((i) => i.match.id === e.target.value) ?? null, selection));
              }}
              required
            >
              <option value="">Choisir une rencontre</option>
              {upcoming.map((i) => (
                <option key={i.match.id} value={i.match.id}>
                  {i.match.home.name} – {i.match.away.name} · {formatDateTime(i.match.kickoff)}
                </option>
              ))}
            </select>
            {upcoming.length === 0 && <p className="text-xs text-muted-foreground">Aucune rencontre à venir n'est disponible pour le moment.</p>}
          </div>

          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">Issue</legend>
            <div className="flex gap-2">
              {SELECTIONS.map((s) => (
                <label key={s} className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-md border border-input px-3 py-2 text-sm has-[:checked]:border-primary focus-within:ring-2 focus-within:ring-ring">
                  <input
                    type="radio"
                    name="alert-selection"
                    className="sr-only"
                    checked={selection === s}
                    onChange={() => {
                      setSelection(s);
                      setThreshold(suggested(chosen, s));
                    }}
                  />
                  <span className="font-medium">{SELECTION_LABEL[s]}</span>
                  {chosen?.odds && <span className="tabular text-muted-foreground">{formatOdds(chosen.odds[s])}</span>}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="space-y-1.5">
            <label htmlFor="alert-direction" className="text-sm font-medium">
              Condition
            </label>
            <select
              id="alert-direction"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={direction}
              onChange={(e) => setDirection(e.target.value as AlertDirection)}
            >
              <option value="at_least">La cote {DIRECTION_LABEL.at_least}…</option>
              <option value="at_most">La cote {DIRECTION_LABEL.at_most}…</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="alert-threshold" className="text-sm font-medium">
              Seuil
            </label>
            <Input id="alert-threshold" inputMode="decimal" value={threshold} onChange={(e) => setThreshold(e.target.value)} placeholder="2,10" required />
          </div>

          <div className="sm:col-span-2">
            <Button type="submit" disabled={alerts.add.isPending || !chosen || activeCount >= MAX_ACTIVE_ALERTS}>
              Créer l'alerte
            </Button>
          </div>
        </form>
      </Panel>

      <Panel>
        <PanelHeader title="Mes alertes" description="Une alerte déclenchée reste visible avec la cote qui l'a fait sonner." />
        <div className="px-5 pb-5">
          {alerts.isLoading && <p className="text-sm text-muted-foreground">Chargement des alertes…</p>}
          {alerts.isError && <ErrorState error={alerts.error} onRetry={() => alerts.add.reset()} />}
          {!alerts.isLoading && !alerts.isError && alerts.alerts.length === 0 && (
            <p className="text-sm text-muted-foreground">Aucune alerte. Créez-en une ci-dessus pour une rencontre à venir.</p>
          )}
          <ul className="divide-y divide-border">
            {alerts.alerts.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-medium">
                    {a.homeName} – {a.awayName}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {describe(a)} · coup d'envoi {formatDateTime(a.kickoffAt)}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  {a.active ? (
                    <Badge variant="cyan">Active</Badge>
                  ) : (
                    <Badge variant="success">
                      Déclenchée{a.triggeredOdds != null ? ` à ${formatOdds(a.triggeredOdds)}` : ""}
                    </Badge>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Supprimer l'alerte ${a.homeName} – ${a.awayName}`}
                    onClick={() => alerts.remove.mutate(a.id, { onError: (e) => toast.error(e.message) })}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          {demo && (
            <p className="mt-3 text-xs text-muted-foreground">
              Démonstration : ces alertes ne sont pas surveillées et aucune notification n'est envoyée.
            </p>
          )}
        </div>
      </Panel>
    </div>
  );
}
