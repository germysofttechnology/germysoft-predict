import { ChevronLeft, ChevronRight, Info, LoaderCircle, Lock, RefreshCw, Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AiComparisonTable, AiProviderCard, AI_DOT } from "@/components/ai/AiPanels";
import { DemoTag, Panel } from "@/components/common/Panel";
import { PageHeader } from "@/components/common/PageHeader";
import { EmptyState, ErrorState, SetupRequiredState } from "@/components/common/states";
import { StatusPill } from "@/components/common/StatusPill";
import { MatchStatusBadge } from "@/components/match/MatchStatusBadge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAiAnalyses, useMatchesOfDay, useProviderStatuses } from "@/hooks/useData";
import { capitalize, formatDateLong, formatDateTime, formatRelative, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/AuthProvider";
import { useDataSource } from "@/providers/DataSourceProvider";
import { AiRequestError, countSuccesses } from "@/services/data/aiView";
import { isSetupRequired } from "@/services/data/DataSource";
import { AI_PROVIDER_LABELS, AI_PROVIDER_ORDER, type MatchAiAnalyses } from "@/types/ai";
import type { MatchInsight } from "@/types/domain";

const toInputValue = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const fromInputValue = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00`) : new Date());

/** Une analyse n'est possible qu'avant le coup d'envoi (marge de 2 minutes, comme côté serveur). */
const isAnalyzable = (i: MatchInsight) => i.match.status === "scheduled" && new Date(i.match.kickoff).getTime() > Date.now() + 120_000;

function ProviderStrip() {
  const { data } = useProviderStatuses();
  const ai = (data ?? []).filter((s) => (AI_PROVIDER_ORDER as string[]).includes(s.id));
  if (!ai.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {ai.map((s) => (
        <div key={s.id} className="flex items-center gap-2 rounded-lg border bg-panel px-3 py-1.5 text-[13px]" title={s.message}>
          <span aria-hidden className={cn("size-2 rounded-full", AI_DOT[s.id as keyof typeof AI_DOT])} />
          <span className="font-medium">{s.name}</span>
          {s.enabled === false ? <span className="text-xs text-muted-foreground">désactivé</span> : <StatusPill state={s.state} />}
        </div>
      ))}
    </div>
  );
}

function MatchList({
  insights,
  analyses,
  selectedId,
  onSelect,
}: {
  insights: MatchInsight[];
  analyses: Record<string, MatchAiAnalyses> | undefined;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <Panel className="overflow-hidden">
      <ul className="divide-y" aria-label="Rencontres du jour">
        {insights.map((i) => {
          const n = countSuccesses(analyses?.[i.match.id]);
          return (
            <li key={i.match.id}>
              <button
                type="button"
                onClick={() => onSelect(i.match.id)}
                aria-current={selectedId === i.match.id ? "true" : undefined}
                className={cn(
                  "w-full px-4 py-3 text-left transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none",
                  selectedId === i.match.id && "bg-primary/[0.07] shadow-[inset_3px_0_0_hsl(var(--primary))]",
                )}
              >
                <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="truncate">
                    {formatTime(i.match.kickoff)} · {i.competition.name}
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    <span className="sr-only">
                      {n} analyse{n > 1 ? "s" : ""} IA sur 3
                    </span>
                    {AI_PROVIDER_ORDER.map((p) => (
                      <span
                        key={p}
                        aria-hidden
                        className={cn("size-1.5 rounded-full", analyses?.[i.match.id]?.providers[p].success ? AI_DOT[p] : "bg-border")}
                      />
                    ))}
                  </span>
                </span>
                <span className="mt-1 block truncate text-sm font-medium">
                  {i.match.home.name} – {i.match.away.name}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

interface Gate {
  allowed: boolean;
  reason: string | null;
}

function useAnalysisGate(insight: MatchInsight): Gate & { quotaText: string | null; canForce: boolean } {
  const { session, account } = useAuth();
  const statuses = useProviderStatuses();
  const isAdmin = session?.user.role === "admin";
  if (session?.mode !== "live") return { allowed: false, reason: "Mode démonstration : aucune IA n'est appelée.", quotaText: null, canForce: false };
  const limit = account?.plan.quotas.ai_analyses_per_day ?? 0;
  const used = account?.usage_today.ai_analyses_per_day ?? 0;
  const quotaText = isAdmin
    ? "Administrateur : sans limite journalière"
    : limit > 0
      ? `${Math.max(0, limit - used)} analyse${limit - used > 1 ? "s" : ""} restante${limit - used > 1 ? "s" : ""} aujourd'hui sur ${limit}`
      : null;
  const enabled = (statuses.data ?? []).filter((s) => (AI_PROVIDER_ORDER as string[]).includes(s.id) && s.enabled);
  if (!isAdmin && limit === 0) return { allowed: false, reason: "Disponible à partir de l'offre Starter.", quotaText, canForce: false };
  if (!isAnalyzable(insight))
    return { allowed: false, reason: "La rencontre a commencé : aucune nouvelle analyse n'est possible.", quotaText, canForce: false };
  if (statuses.data && !enabled.length)
    return { allowed: false, reason: "Aucune IA n'est encore activée par l'administrateur.", quotaText, canForce: false };
  if (!isAdmin && used >= limit)
    return { allowed: false, reason: "Quota journalier atteint : il se renouvelle à minuit UTC.", quotaText, canForce: false };
  return { allowed: true, reason: null, quotaText, canForce: isAdmin };
}

function AnalysisAction({ insight, analyses }: { insight: MatchInsight; analyses: MatchAiAnalyses | undefined }) {
  const source = useDataSource();
  const qc = useQueryClient();
  const { refreshAccount } = useAuth();
  const gate = useAnalysisGate(insight);
  const [running, setRunning] = useState(false);
  const hasAny = countSuccesses(analyses) > 0;

  const run = async (force: boolean) => {
    setRunning(true);
    try {
      const r = await source.requestAiAnalysis(insight.match.id, { force });
      const ok = r.providers.filter((p) => p.status === "success").map((p) => AI_PROVIDER_LABELS[p.provider]);
      const failed = r.providers.filter((p) => p.status === "error");
      if (r.status === "cached")
        toast.info("Analyse récente déjà disponible", { description: "Aucun quota consommé : les résultats affichés sont à jour." });
      else if (r.status === "failed")
        toast.error("Aucune IA n'a fourni d'analyse valide", {
          description: `${failed.map((f) => `${AI_PROVIDER_LABELS[f.provider]} : ${f.error}`).join(" ")}${r.quotaRefunded ? " Votre quota a été rendu." : ""}`,
        });
      else
        toast.success(`Analyse terminée : ${ok.join(", ")}`, {
          description: failed.length ? `En échec : ${failed.map((f) => AI_PROVIDER_LABELS[f.provider]).join(", ")}.` : undefined,
        });
    } catch (e) {
      const reason = e instanceof AiRequestError ? e.reason : null;
      toast.error(reason === "plan_required" ? "Offre Starter requise" : "Analyse impossible", {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setRunning(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["ai-analyses"] }),
        qc.invalidateQueries({ queryKey: ["matches-of-day"] }),
        qc.invalidateQueries({ queryKey: ["dashboard"] }),
        qc.invalidateQueries({ queryKey: ["provider-statuses"] }),
        refreshAccount(),
      ]);
    }
  };

  return (
    <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-4">
      <Button onClick={() => run(false)} disabled={!gate.allowed || running}>
        {running ? <LoaderCircle className="animate-spin" /> : <Sparkles />}
        {running ? "Analyse en cours…" : hasAny ? "Actualiser l'analyse IA" : "Lancer l'analyse IA"}
      </Button>
      {gate.canForce && hasAny && (
        <Button variant="secondary" onClick={() => run(true)} disabled={running} title="Ignore le cache et interroge à nouveau les IA activées">
          <RefreshCw /> Forcer une nouvelle analyse
        </Button>
      )}
      <p className="text-[13px] text-muted-foreground">
        {running
          ? "Les IA activées sont interrogées en parallèle ; cela peut prendre jusqu'à deux minutes."
          : [gate.reason ?? gate.quotaText, gate.allowed && hasAny ? "Une analyse récente est réutilisée sans consommer de quota." : null]
              .filter(Boolean)
              .map((t) => (t!.endsWith(".") ? t : `${t}.`))
              .join(" ")}
      </p>
    </div>
  );
}

function PlanGate() {
  return (
    <Panel className="px-6 py-10">
      <EmptyState icon={Lock} title="Analyses IA réservées aux offres Starter et supérieures">
        Les analyses de GPT, Claude et DeepSeek, avec leurs facteurs, risques et données manquantes, sont incluses à partir de l'offre Starter (5
        analyses par jour).{" "}
        <Link to="/abonnements" className="font-medium text-link underline underline-offset-4 hover:no-underline">
          Voir les offres
        </Link>
      </EmptyState>
    </Panel>
  );
}

function AiMatchView({ insight, analyses, isDemo }: { insight: MatchInsight; analyses: MatchAiAnalyses | undefined; isDemo: boolean }) {
  return (
    <div className="min-w-0 space-y-5">
      <Panel className="px-5 py-5">
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
          <span>{insight.competition.name}</span>
          <span aria-hidden>/</span>
          <span className="tabular">{formatDateTime(insight.match.kickoff)}</span>
          <MatchStatusBadge status={insight.match.status} />
          {isDemo && <DemoTag />}
        </div>
        <h2 className="mt-2 text-xl font-semibold tracking-tight sm:text-2xl">
          {insight.match.home.name} <span className="font-normal text-muted-foreground">–</span> {insight.match.away.name}
        </h2>
        <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
          {analyses?.lastRunAt
            ? isDemo
              ? "Exemple fictif : aucune IA n'a été appelée. Les analyses réelles ont exactement cette forme."
              : `Dernière analyse ${formatRelative(analyses.lastRunAt)}. Chaque IA reçoit le même contexte, tiré uniquement des données en base.`
            : "Aucune analyse IA pour cette rencontre. Chaque IA recevra le même contexte, tiré uniquement des données en base (moteur, classement, forme, cotes)."}
        </p>
        <AnalysisAction insight={insight} analyses={analyses} />
      </Panel>

      <AiComparisonTable insight={insight} analyses={analyses} />

      <div className="grid gap-5 xl:grid-cols-3 [&>*]:min-w-0">
        {AI_PROVIDER_ORDER.map((p) => (
          <AiProviderCard
            key={p}
            provider={p}
            slot={analyses?.providers[p] ?? { success: null, lastError: null }}
            fictional={Boolean(analyses?.fictional)}
          />
        ))}
      </div>

      <p className="flex gap-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" />
        Ces analyses sont produites par des modèles d'IA à partir des seules données disponibles ; elles peuvent se tromper et ne constituent pas un
        conseil de mise. Chaque réponse est validée par un schéma JSON strict : probabilités cohérentes, aucune formulation de certitude. Aucun
        résultat n'est certain.
      </p>
    </div>
  );
}

export default function AiPredictions() {
  const source = useDataSource();
  const { session } = useAuth();
  const isDemo = source.kind === "demo";
  const planLocked = session?.mode === "live" && session.user.role === "free";
  const [params, setParams] = useSearchParams();
  const date = useMemo(() => fromInputValue(params.get("date")), [params]);
  const { data, isLoading, isError, error, refetch } = useMatchesOfDay(date);
  const insights = useMemo(() => (data && !isSetupRequired(data) ? data : []), [data]);
  const ai = useAiAnalyses(insights, !planLocked);
  const selectedId = params.get("match");
  const selected = insights.find((i) => i.match.id === selectedId) ?? null;

  const update = (next: { date?: Date; match?: string | null }) => {
    const p = new URLSearchParams(params);
    if (next.date) p.set("date", toInputValue(next.date));
    if (next.match === null) p.delete("match");
    else if (next.match) p.set("match", next.match);
    setParams(p, { replace: true });
  };

  // Sélection par défaut : première rencontre analysée, sinon la première à venir
  useEffect(() => {
    if (!insights.length || selected) return;
    const first = insights.find((i) => countSuccesses(ai.data?.[i.match.id]) > 0) ?? insights.find(isAnalyzable) ?? insights[0];
    update({ match: first.match.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [insights, selected, ai.data]);

  const shift = (n: number) => update({ date: new Date(date.getFullYear(), date.getMonth(), date.getDate() + n), match: null });
  const analyzed = insights.filter((i) => countSuccesses(ai.data?.[i.match.id]) > 0).length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Prédictions IA"
        demo={isDemo}
        description="Analyses structurées de GPT, Claude et DeepSeek pour chaque rencontre, comparées au moteur statistique et au marché. Les IA ne voient que les données en base et doivent signaler ce qui manque."
      />
      <ProviderStrip />

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="icon" onClick={() => shift(-1)} aria-label="Jour précédent">
          <ChevronLeft />
        </Button>
        <Input
          type="date"
          value={toInputValue(date)}
          onChange={(e) => e.target.value && update({ date: fromInputValue(e.target.value), match: null })}
          className="h-9 w-auto"
          aria-label="Date"
        />
        <Button variant="secondary" size="icon" onClick={() => shift(1)} aria-label="Jour suivant">
          <ChevronRight />
        </Button>
        <p className="ml-1 text-sm text-muted-foreground">
          {capitalize(formatDateLong(date))}
          {insights.length > 0 &&
            !planLocked &&
            ` · ${analyzed} rencontre${analyzed > 1 ? "s" : ""} analysée${analyzed > 1 ? "s" : ""} sur ${insights.length}`}
        </p>
      </div>

      {isLoading && (
        <div className="grid gap-5 lg:grid-cols-[300px_1fr]">
          <Skeleton className="h-96" />
          <Skeleton className="h-96" />
        </div>
      )}
      {isError && <ErrorState error={error} onRetry={() => refetch()} />}
      {ai.isError && <ErrorState error={ai.error} onRetry={() => ai.refetch()} />}
      {data && isSetupRequired(data) && <SetupRequiredState setup={data} />}
      {data && !isSetupRequired(data) && !insights.length && (
        <div className="panel">
          <EmptyState icon={Sparkles} title="Aucune rencontre pour cette date">
            Choisissez une autre date ou attendez la prochaine synchronisation du calendrier.
          </EmptyState>
        </div>
      )}
      {insights.length > 0 && planLocked && <PlanGate />}
      {insights.length > 0 && !planLocked && (
        <div className="grid items-start gap-5 lg:grid-cols-[300px_1fr]">
          <label className="block lg:hidden">
            <span className="sr-only">Rencontre</span>
            <Select className="h-10 w-full" value={selected?.match.id ?? ""} onChange={(e) => update({ match: e.target.value })}>
              {insights.map((i) => (
                <option key={i.match.id} value={i.match.id}>
                  {formatTime(i.match.kickoff)} {i.match.home.name} – {i.match.away.name} ({countSuccesses(ai.data?.[i.match.id])}/3 IA)
                </option>
              ))}
            </Select>
          </label>
          <div className="hidden lg:sticky lg:top-20 lg:block">
            <MatchList insights={insights} analyses={ai.data} selectedId={selected?.match.id ?? null} onSelect={(id) => update({ match: id })} />
          </div>
          {selected && !ai.isLoading ? (
            <AiMatchView insight={selected} analyses={ai.data?.[selected.match.id]} isDemo={isDemo} />
          ) : (
            <Skeleton className="h-96" />
          )}
        </div>
      )}
    </div>
  );
}
