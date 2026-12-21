import { useMemo } from "react";
import { PageHeader } from "@/components/common/PageHeader";
import { AccountRequired } from "@/components/common/AccountRequired";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { ErrorState } from "@/components/common/states";
import { useBetJournal } from "@/hooks/useBetJournal";
import { useOddsAlerts } from "@/hooks/useOddsAlerts";
import { formatDateShort, formatDecimal, formatPercent } from "@/lib/format";
import { buildWeeklyReport } from "@/lib/report/weekly";
import { useAuth } from "@/providers/AuthProvider";

const signed = (x: number) => `${x > 0 ? "+" : ""}${formatDecimal(x, 2)}`;

export default function WeeklyReport() {
  const { session } = useAuth();
  const demo = session?.mode === "demo";
  const mode = session?.mode === "live" ? "live" : demo ? "demo" : null;
  const journal = useBetJournal(mode);
  const alerts = useOddsAlerts(mode);

  const report = useMemo(() => buildWeeklyReport(journal.entries, alerts.alerts, new Date()), [journal.entries, alerts.alerts]);

  if (mode === null) {
    return (
      <div className="space-y-5">
        <PageHeader title="Rapport hebdomadaire" demo={false} />
        <AccountRequired feature="Le rapport hebdomadaire" />
      </div>
    );
  }

  const j = report.journal;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Rapport hebdomadaire"
        description={`Période du ${formatDateShort(report.windowStart.toISOString())} au ${formatDateShort(report.windowEnd.toISOString())}. Résultats mesurés à la date de ce rapport.`}
        demo={demo}
      />

      {(journal.isError || alerts.isError) && <ErrorState error={journal.error ?? alerts.error} onRetry={() => { journal.add.reset(); alerts.add.reset(); }} />}

      <Panel>
        <PanelHeader title="Journal de paris" description="Sélections saisies pendant les 7 derniers jours. Aucun pari n'est placé." />
        <div className="space-y-3 px-5 pb-5">
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-xs text-muted-foreground">Sélections</dt>
              <dd className="font-semibold tabular">{j.count}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">En attente</dt>
              <dd className="font-semibold tabular">{j.pending}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Gagnées / perdues</dt>
              <dd className="font-semibold tabular">
                {j.won} / {j.lost}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Résultat net mesuré</dt>
              <dd className="font-semibold tabular">
                {signed(j.net)}
                {j.roi != null && <span className="ml-2 text-xs font-normal text-muted-foreground">({formatPercent(j.roi, 1)} des mises)</span>}
              </dd>
            </div>
          </dl>
          {j.count === 0 && <p className="text-sm text-muted-foreground">Aucune sélection saisie cette semaine.</p>}
        </div>
      </Panel>

      <Panel>
        <PanelHeader title="Alertes de cotes" description="Alertes déclenchées pendant la période, et alertes encore en attente." />
        <dl className="grid grid-cols-2 gap-3 px-5 pb-5 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">Déclenchées</dt>
            <dd className="font-semibold tabular">{report.alertsTriggered}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Actives</dt>
            <dd className="font-semibold tabular">{report.alertsActive}</dd>
          </div>
        </dl>
      </Panel>

      <Panel>
        <PanelHeader title="Envoi par e-mail" description="Non disponible pour le moment." />
        <p className="px-5 pb-5 text-sm text-muted-foreground">
          L'envoi automatique de ce rapport n'est pas encore activé : la configuration de l'envoi d'e-mails doit d'abord être testée avec un domaine vérifié.
        </p>
      </Panel>

      {demo && <p className="text-xs text-muted-foreground">Démonstration : les données affichées proviennent de la session en mémoire.</p>}
    </div>
  );
}
