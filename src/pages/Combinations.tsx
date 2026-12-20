import { BookmarkPlus, FlaskConical, Layers, LoaderCircle, Star, Trash2, Wand2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  CombinationMetrics,
  ComboDisclaimer,
  ComboWarnings,
  CorrelationBadges,
  DayNav,
  fromDayValue,
  LegRows,
  pctSmart,
  SaveCombinationDialog,
  toDayValue,
} from "@/components/combos/ComboPanels";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { PageHeader } from "@/components/common/PageHeader";
import { EmptyState, ErrorState, SetupRequiredState } from "@/components/common/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useComboModels, useMatchesOfDay, useSavedCombinations } from "@/hooks/useData";
import { formatDateTime, formatOdds, formatPercent, formatRelative, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/AuthProvider";
import { useDataSource } from "@/providers/DataSourceProvider";
import { isSelfExcluded } from "@/services/account";
import { combinability, ComboRequestError, type GenerateResponse, quotaSentence, quotaView } from "@/services/data/combosView";
import { isSetupRequired } from "@/services/data/DataSource";
import { type Combination, encodeLegs, FAMILY_LABELS, GENERATOR_LIMITS, type MarketFamily, MAX_MATCHES, type Objective } from "@combos/index.ts";
import type { MatchInsight } from "@/types/domain";

const FAMILIES = Object.keys(FAMILY_LABELS) as MarketFamily[];
const OBJECTIVES: { id: Objective; label: string; hint: string }[] = [
  { id: "probability", label: "Probabilité la plus haute", hint: "Les combinaisons les plus probables selon le modèle, cotées ou non." },
  { id: "expected_value", label: "Meilleure espérance", hint: "Probabilité du modèle × cote observée. Uniquement des sélections cotées." },
  { id: "target_odds", label: "Cote visée", hint: "Cote combinée au moins égale à la cible, la plus probable d'abord." },
];
const MODES = [
  { id: "auto", label: "Automatique" },
  { id: "exhaustive", label: "Exhaustif" },
  { id: "optimized", label: "Optimisé" },
] as const;

interface FormState {
  families: MarketFamily[];
  minLegs: number;
  maxLegs: number;
  minLegPct: number;
  maxLegPct: number;
  minComboPct: number;
  objective: Objective;
  targetOdds: number;
  mode: (typeof MODES)[number]["id"];
  allowSameMatch: boolean;
  limit: number;
}

const DEFAULTS: FormState = {
  families: ["1X2", "DC", "OU", "BTTS"],
  minLegs: 2,
  maxLegs: 4,
  minLegPct: 30,
  maxLegPct: 90,
  minComboPct: 0,
  objective: "probability",
  targetOdds: 3,
  mode: "auto",
  allowSameMatch: false,
  limit: 10,
};

function Field({ label, htmlFor, children, hint }: { label: string; htmlFor?: string; children: React.ReactNode; hint?: string }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block text-[13px] font-medium">
        {label}
      </label>
      {children}
      {hint && <p className="mt-1 text-[12px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function PercentField({
  id,
  label,
  value,
  min,
  max,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  return (
    <Field label={label} htmlFor={id}>
      <div className="relative">
        <Input
          id={id}
          type="number"
          min={min}
          max={max}
          step={1}
          className="h-9 pr-8 tabular"
          value={value}
          onChange={(e) => onChange(Math.min(max, Math.max(min, Math.round(Number(e.target.value)) || min)))}
        />
        <span className="pointer-events-none absolute right-3 top-2 text-sm text-muted-foreground">%</span>
      </div>
    </Field>
  );
}

function MatchPicker({
  insights,
  selected,
  onToggle,
  onAll,
  onNone,
}: {
  insights: MatchInsight[];
  selected: Set<string>;
  onToggle: (id: string) => void;
  onAll: () => void;
  onNone: () => void;
}) {
  const eligible = insights.filter((i) => combinability(i).ok).length;
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium">
          Rencontres{" "}
          <span className="font-normal text-muted-foreground">
            ({selected.size} sur {eligible} utilisable{eligible > 1 ? "s" : ""})
          </span>
        </span>
        <span className="flex gap-1">
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2" onClick={onAll}>
            Toutes
          </Button>
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2" onClick={onNone}>
            Aucune
          </Button>
        </span>
      </div>
      <ul className="max-h-[22rem] divide-y overflow-y-auto rounded-md border" tabIndex={0} aria-label="Rencontres à combiner">
        {insights.map((i) => {
          const c = combinability(i);
          const id = `m-${i.match.id}`;
          const p = i.stats?.probabilities;
          return (
            <li key={i.match.id}>
              <label htmlFor={id} className={cn("flex gap-3 px-3 py-2.5", c.ok ? "cursor-pointer hover:bg-muted/50" : "opacity-60")}>
                <input
                  id={id}
                  type="checkbox"
                  className="mt-1 size-4 shrink-0 accent-[hsl(var(--primary))]"
                  checked={selected.has(i.match.id)}
                  disabled={!c.ok}
                  onChange={() => onToggle(i.match.id)}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {i.match.home.name} – {i.match.away.name}
                  </span>
                  <span className="block truncate text-[12px] text-muted-foreground">
                    <span className="tabular">{formatTime(i.match.kickoff)}</span> {i.competition.name}
                    {c.ok && p ? (
                      <span className="tabular">
                        {" "}
                        · 1 {formatPercent(p.home)} · N {formatPercent(p.draw)} · 2 {formatPercent(p.away)}
                      </span>
                    ) : (
                      !c.ok && ` · ${c.reason}`
                    )}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ResultCard({ c, rank, date, onSave }: { c: Combination; rank: number; date: Date; onSave: () => void }) {
  const legs = encodeLegs(c.legs.map((l) => l.spec));
  return (
    <Panel className="px-5 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-[15px] font-semibold">Combinaison {rank}</h3>
        <span className="text-[15px] text-muted-foreground">
          {c.legs.length} sélections, {c.matches} rencontre{c.matches > 1 ? "s" : ""}
        </span>
        {c.sameMatch && <Badge variant="cyan">Sélections corrélées</Badge>}
        {c.minDataQuality != null && c.minDataQuality < 50 && <Badge variant="warning">Données incomplètes</Badge>}
      </div>
      <div className="mt-2">
        <LegRows combination={c} />
      </div>
      <div className="mt-3 border-t pt-3">
        <CombinationMetrics combination={c} />
      </div>
      {(c.correlations.length > 0 || c.warnings.length > 0) && (
        <div className="mt-3 space-y-2">
          <CorrelationBadges combination={c} />
          <ComboWarnings combination={c} />
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button asChild variant="secondary" size="sm">
          <Link to={`/simulateur?date=${toDayValue(date)}&legs=${encodeURIComponent(legs)}`}>
            <FlaskConical /> Simuler
          </Link>
        </Button>
        <Button variant="ghost" size="sm" onClick={onSave}>
          <BookmarkPlus /> Enregistrer
        </Button>
      </div>
    </Panel>
  );
}

function SavedList() {
  const source = useDataSource();
  const qc = useQueryClient();
  const { session } = useAuth();
  const live = session?.mode === "live";
  const saved = useSavedCombinations(live);

  const remove = async (id: string) => {
    try {
      await source.deleteSavedCombination(id);
      toast.success("Combinaison supprimée");
    } catch (e) {
      toast.error("Suppression impossible", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      await Promise.all([qc.invalidateQueries({ queryKey: ["saved-combinations"] }), qc.invalidateQueries({ queryKey: ["favorites"] })]);
    }
  };

  return (
    <Panel>
      <PanelHeader
        title="Combinaisons enregistrées"
        description="Privées, visibles par vous seul. Chacune compte dans la limite de favoris de votre offre."
      />
      {!live ? (
        <p className="border-t px-5 py-6 text-sm text-muted-foreground">Mode démonstration : l'enregistrement nécessite un compte réel.</p>
      ) : saved.isLoading ? (
        <div className="space-y-2 border-t p-5">
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
        </div>
      ) : saved.isError ? (
        <ErrorState error={saved.error} onRetry={() => saved.refetch()} className="m-5" />
      ) : saved.data?.length ? (
        <ul className="divide-y border-t">
          {saved.data.map((s) => (
            <li key={s.id} className="flex items-center gap-3 px-5 py-3">
              <Star className="size-4 shrink-0 fill-warning text-warning" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{s.name}</p>
                <p className="truncate text-[12px] text-muted-foreground">
                  {s.legs.length} sélection{s.legs.length > 1 ? "s" : ""}
                  {s.snapshot.probability != null && `, ${pctSmart(s.snapshot.probability)} à l'enregistrement`}
                  {s.snapshot.offeredOdds != null && `, cote ${formatOdds(s.snapshot.offeredOdds)}`}, {formatRelative(s.createdAt)}
                </p>
              </div>
              <Button asChild variant="ghost" size="sm">
                <Link to={`/simulateur?saved=${s.id}`}>
                  <FlaskConical /> Ouvrir
                </Link>
              </Button>
              <Button variant="ghost" size="icon" onClick={() => remove(s.id)} aria-label={`Supprimer ${s.name}`}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t px-5 py-6 text-sm text-muted-foreground">Aucune combinaison enregistrée. Utilisez « Enregistrer » sous un résultat.</p>
      )}
    </Panel>
  );
}

export default function Combinations() {
  const source = useDataSource();
  const { session, account, refreshAccount } = useAuth();
  const isDemo = source.kind === "demo";
  const [params, setParams] = useSearchParams();
  const date = useMemo(() => fromDayValue(params.get("date")), [params]);
  const day = useMatchesOfDay(date);
  const insights = useMemo(() => (day.data && !isSetupRequired(day.data) ? day.data : []), [day.data]);
  const models = useComboModels(day.data ? insights : undefined);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [form, setForm] = useState<FormState>(DEFAULTS);
  const [running, setRunning] = useState(false);
  const [response, setResponse] = useState<GenerateResponse | null>(null);
  const [saveTarget, setSaveTarget] = useState<Combination | null>(null);

  const modelIds = useMemo(() => [...(models.data?.keys() ?? [])], [models.data]);
  // Nouvelle journée : toutes les rencontres utilisables sont cochées (dans la limite autorisée)
  useEffect(() => {
    setSelected(new Set(modelIds.slice(0, MAX_MATCHES)));
    setResponse(null);
  }, [modelIds.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else if (n.size < MAX_MATCHES) n.add(id);
      else toast.info(`${MAX_MATCHES} rencontres au maximum par génération.`);
      return n;
    });

  const quota = quotaView(account, session?.user.role, "combinations_per_day");
  const excluded = isSelfExcluded(account);
  const blocked = excluded
    ? "Auto-exclusion active : le générateur est suspendu."
    : quota && !quota.unlimited && quota.remaining <= 0
      ? "Quota journalier atteint : il se renouvelle à minuit UTC."
      : !selected.size
        ? "Choisissez au moins une rencontre."
        : !form.families.length
          ? "Choisissez au moins un type de marché."
          : form.maxLegPct <= form.minLegPct
            ? "La probabilité maximale par sélection doit dépasser la minimale."
            : null;

  const run = async () => {
    if (!models.data) return;
    setRunning(true);
    try {
      const r = await source.generateCombinations(
        {
          matchIds: [...selected],
          families: form.families,
          minLegs: form.minLegs,
          maxLegs: form.maxLegs,
          minLegProbability: form.minLegPct / 100,
          maxLegProbability: form.maxLegPct / 100,
          minCombinationProbability: form.minComboPct / 100,
          allowSameMatch: form.allowSameMatch,
          objective: form.objective,
          targetOdds: form.objective === "target_odds" ? form.targetOdds : null,
          mode: form.mode,
          limit: form.limit,
        },
        models.data,
      );
      setResponse(r);
      if (!r.result.combinations.length)
        toast.info("Aucune combinaison ne respecte ces critères", {
          description: "Assouplissez les probabilités minimales ou ajoutez des rencontres.",
        });
    } catch (e) {
      toast.error(e instanceof ComboRequestError && e.reason === "quota_exceeded" ? "Quota atteint" : "Génération impossible", {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setRunning(false);
      if (!isDemo) await refreshAccount();
    }
  };

  const updateDate = (d: Date) => {
    const p = new URLSearchParams(params);
    p.set("date", toDayValue(d));
    setParams(p, { replace: true });
  };

  const res = response?.result;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Générateur de combinaisons"
        demo={isDemo}
        description="Assemble des sélections de 2 à 8 rencontres à partir des matrices de scores du moteur statistique. Les sélections d'une même rencontre sont évaluées avec leur corrélation réelle, jamais comme indépendantes."
      />
      <DayNav date={date} onChange={updateDate} />

      {day.isLoading && (
        <div className="grid gap-5 lg:grid-cols-[360px_1fr]">
          <Skeleton className="h-[32rem]" />
          <Skeleton className="h-[32rem]" />
        </div>
      )}
      {day.isError && <ErrorState error={day.error} onRetry={() => day.refetch()} />}
      {models.isError && <ErrorState error={models.error} onRetry={() => models.refetch()} />}
      {day.data && isSetupRequired(day.data) && <SetupRequiredState setup={day.data} />}
      {day.data && !isSetupRequired(day.data) && !insights.length && (
        <Panel>
          <EmptyState icon={Layers} title="Aucune rencontre pour cette date">
            Choisissez une autre date ou attendez la prochaine synchronisation du calendrier.
          </EmptyState>
        </Panel>
      )}

      {insights.length > 0 && (
        <div className="grid items-start gap-5 lg:grid-cols-[360px_1fr] [&>*]:min-w-0">
          <Panel className="px-5 py-5">
            <form
              className="space-y-5"
              onSubmit={(e) => {
                e.preventDefault();
                void run();
              }}
            >
              <MatchPicker
                insights={insights}
                selected={selected}
                onToggle={toggle}
                onAll={() => setSelected(new Set(modelIds.slice(0, MAX_MATCHES)))}
                onNone={() => setSelected(new Set())}
              />

              <fieldset>
                <legend className="mb-1.5 text-[13px] font-medium">Marchés</legend>
                <div className="flex flex-wrap gap-1.5">
                  {FAMILIES.map((f) => {
                    const on = form.families.includes(f);
                    return (
                      <button
                        key={f}
                        type="button"
                        aria-pressed={on}
                        onClick={() => set("families", on ? form.families.filter((x) => x !== f) : [...form.families, f])}
                        className={cn(
                          "rounded-full border px-2.5 py-1 text-[13px] transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                          on ? "border-primary/50 bg-primary/10 text-foreground" : "text-muted-foreground hover:bg-muted",
                        )}
                      >
                        {FAMILY_LABELS[f]}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <div className="grid grid-cols-2 gap-3">
                <Field label="Sélections min." htmlFor="minLegs">
                  <Select id="minLegs" className="w-full" value={form.minLegs} onChange={(e) => set("minLegs", Number(e.target.value))}>
                    {Array.from({ length: GENERATOR_LIMITS.maxLegs - 1 }, (_, i) => i + 2).map((n) => (
                      <option key={n} value={n} disabled={n > form.maxLegs}>
                        {n}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Sélections max." htmlFor="maxLegs">
                  <Select id="maxLegs" className="w-full" value={form.maxLegs} onChange={(e) => set("maxLegs", Number(e.target.value))}>
                    {Array.from({ length: GENERATOR_LIMITS.maxLegs - 1 }, (_, i) => i + 2).map((n) => (
                      <option key={n} value={n} disabled={n < form.minLegs}>
                        {n}
                      </option>
                    ))}
                  </Select>
                </Field>
                <PercentField
                  id="minLeg"
                  label="Prob. min. par sélection"
                  value={form.minLegPct}
                  min={1}
                  max={98}
                  onChange={(v) => set("minLegPct", v)}
                />
                <PercentField
                  id="maxLeg"
                  label="Prob. max. par sélection"
                  value={form.maxLegPct}
                  min={2}
                  max={99}
                  onChange={(v) => set("maxLegPct", v)}
                />
                <PercentField
                  id="minCombo"
                  label="Prob. min. combinaison"
                  value={form.minComboPct}
                  min={0}
                  max={99}
                  onChange={(v) => set("minComboPct", v)}
                />
              </div>

              <fieldset>
                <legend className="mb-1.5 text-[13px] font-medium">Objectif</legend>
                <div className="space-y-1.5">
                  {OBJECTIVES.map((o) => (
                    <label
                      key={o.id}
                      className="flex cursor-pointer gap-2.5 rounded-md border px-3 py-2 has-[:checked]:border-primary/50 has-[:checked]:bg-primary/[0.06]"
                    >
                      <input
                        type="radio"
                        name="objective"
                        className="mt-1 accent-[hsl(var(--primary))]"
                        checked={form.objective === o.id}
                        onChange={() => set("objective", o.id)}
                      />
                      <span>
                        <span className="block text-sm font-medium">{o.label}</span>
                        <span className="block text-[12px] text-muted-foreground">{o.hint}</span>
                      </span>
                    </label>
                  ))}
                </div>
                {form.objective === "target_odds" && (
                  <div className="mt-2">
                    <Field label="Cote combinée minimale" htmlFor="target">
                      <Input
                        id="target"
                        type="number"
                        min={1.1}
                        max={1000}
                        step={0.1}
                        className="h-9 tabular"
                        value={form.targetOdds}
                        onChange={(e) => set("targetOdds", Number(e.target.value))}
                      />
                    </Field>
                  </div>
                )}
              </fieldset>

              <div className="grid grid-cols-2 gap-3">
                <Field label="Recherche" htmlFor="mode">
                  <Select id="mode" className="w-full" value={form.mode} onChange={(e) => set("mode", e.target.value as FormState["mode"])}>
                    {MODES.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Résultats" htmlFor="limit">
                  <Select id="limit" className="w-full" value={form.limit} onChange={(e) => set("limit", Number(e.target.value))}>
                    {[5, 10, 25].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <p className="-mt-2 text-[12px] text-muted-foreground">
                Automatique : exhaustif tant que l'espace reste raisonnable (jusqu'à 150 000 combinaisons), sinon recherche optimisée.
              </p>

              <label className="flex cursor-pointer gap-2.5 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0 accent-[hsl(var(--primary))]"
                  checked={form.allowSameMatch}
                  onChange={(e) => set("allowSameMatch", e.target.checked)}
                />
                <span>
                  Autoriser plusieurs sélections d'une même rencontre
                  <span className="block text-[12px] text-muted-foreground">Évaluées avec leur corrélation exacte ; sans cote de combiné.</span>
                </span>
              </label>

              <div className="border-t pt-4">
                <Button type="submit" className="w-full" disabled={running || !models.data || Boolean(blocked)}>
                  {running ? <LoaderCircle className="animate-spin" /> : <Wand2 />}
                  {running ? "Calcul en cours…" : "Générer les combinaisons"}
                </Button>
                <p className="mt-2 text-[12px] text-muted-foreground">
                  {blocked ??
                    (isDemo
                      ? "Démonstration : calcul effectué dans votre navigateur sur des rencontres fictives."
                      : quotaSentence(quota, ["génération", "générations"]))}
                </p>
              </div>
            </form>
          </Panel>

          <div className="space-y-4">
            {!res && !running && (
              <Panel>
                <EmptyState icon={Wand2} title="Réglez les critères puis lancez la génération">
                  Chaque résultat indique sa probabilité selon le modèle, sa cote juste, la cote combinée observée quand chaque sélection est cotée,
                  et les corrélations détectées.
                </EmptyState>
              </Panel>
            )}
            {running && (
              <>
                <Skeleton className="h-56" />
                <Skeleton className="h-56" />
              </>
            )}
            {res && !running && (
              <>
                <div className="rounded-panel border bg-panel/60 px-4 py-3 text-[13px] text-muted-foreground">
                  <p>
                    <span className="font-medium text-foreground">
                      {res.combinations.length} résultat{res.combinations.length > 1 ? "s" : ""}
                    </span>
                    , recherche {res.mode === "exhaustive" ? "exhaustive" : "optimisée"} sur {res.poolSize} sélection{res.poolSize > 1 ? "s" : ""}{" "}
                    candidate
                    {res.poolSize > 1 ? "s" : ""}, {res.explored.toLocaleString("fr-FR")} combinaisons examinées
                    {response?.local ? ", calcul local" : `, ${formatDateTime(response!.generatedAt)}`}.
                  </p>
                  {res.notes.map((n) => (
                    <p key={n} className="mt-1">
                      {n}
                    </p>
                  ))}
                </div>
                {res.combinations.length === 0 && (
                  <Panel>
                    <EmptyState icon={Layers} title="Aucune combinaison ne respecte ces critères">
                      Baissez la probabilité minimale par sélection, ajoutez des marchés ou des rencontres.
                    </EmptyState>
                  </Panel>
                )}
                {res.combinations.map((c, i) => (
                  <ResultCard key={c.key} c={c} rank={i + 1} date={date} onSave={() => setSaveTarget(c)} />
                ))}
              </>
            )}
            <ComboDisclaimer />
          </div>
        </div>
      )}

      <SavedList />
      <SaveCombinationDialog combination={saveTarget} date={date} onOpenChange={(o) => !o && setSaveTarget(null)} />
    </div>
  );
}
