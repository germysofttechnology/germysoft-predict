import { ChevronLeft, ChevronRight, Info, Link2, LoaderCircle, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { capitalize, formatDateLong, formatOdds, formatPercent, formatSigned, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/AuthProvider";
import { useDataSource } from "@/providers/DataSourceProvider";
import { type Combination, COMBOS_VERSION, type Correlation, RELATION_LABELS, type Relation } from "@combos/index.ts";
import { defaultComboName, snapshotOf } from "@/services/data/combosView";

/** Probabilité lisible même très petite (combinés longs). */
export const pctSmart = (p: number | null | undefined) => (p == null || !Number.isFinite(p) ? "–" : formatPercent(p, p < 0.01 ? 2 : 1));

export const toDayValue = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const fromDayValue = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00`) : new Date());

export function DayNav({ date, onChange, children }: { date: Date; onChange: (d: Date) => void; children?: ReactNode }) {
  const shift = (n: number) => onChange(new Date(date.getFullYear(), date.getMonth(), date.getDate() + n));
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" size="icon" onClick={() => shift(-1)} aria-label="Jour précédent">
        <ChevronLeft />
      </Button>
      <Input
        type="date"
        value={toDayValue(date)}
        onChange={(e) => e.target.value && onChange(fromDayValue(e.target.value))}
        className="h-9 w-auto"
        aria-label="Date des rencontres"
      />
      <Button variant="secondary" size="icon" onClick={() => shift(1)} aria-label="Jour suivant">
        <ChevronRight />
      </Button>
      <p className="ml-1 text-sm text-muted-foreground">
        {capitalize(formatDateLong(date))}
        {children}
      </p>
    </div>
  );
}

const RELATION_VARIANT: Record<Relation, "cyan" | "warning" | "neutral" | "danger"> = {
  positive: "cyan",
  negative: "warning",
  weak: "neutral",
  implied: "warning",
  exclusive: "danger",
};

export function CorrelationBadges({ combination }: { combination: Combination }) {
  if (!combination.correlations.length) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Corrélations entre sélections d'une même rencontre">
      {combination.correlations.map((c: Correlation) => (
        <li key={`${c.a}-${c.b}`}>
          <Badge
            variant={RELATION_VARIANT[c.relation]}
            className="whitespace-nowrap"
            title={`${combination.legs[c.a].label} et ${combination.legs[c.b].label} : probabilité jointe ${pctSmart(c.joint)}`}
          >
            <Link2 />
            {c.a + 1}–{c.b + 1} : {RELATION_LABELS[c.relation]}
            {c.lift != null && c.relation !== "implied" && ` (×${c.lift.toLocaleString("fr-FR", { maximumFractionDigits: 2 })})`}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

export function LegRows({ combination, trailing }: { combination: Combination; trailing?: (index: number) => ReactNode }) {
  return (
    <ol className="divide-y">
      {combination.legs.map((l, i) => (
        <li key={`${l.spec.matchId}|${l.spec.market}|${l.spec.selection}`} className="flex items-center gap-3 py-2.5">
          <span className="grid size-6 shrink-0 place-items-center rounded-full border text-[11px] font-medium tabular text-muted-foreground">
            {i + 1}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{l.label}</p>
            <p className="truncate text-[12px] text-muted-foreground">
              <span className="tabular">{formatTime(l.kickoff)}</span> {l.matchLabel}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-sm font-semibold tabular">{pctSmart(l.probability)}</p>
            <p
              className="text-[12px] text-muted-foreground tabular"
              title={l.quote ? `Meilleure cote observée chez ${l.quote.bookmaker}` : undefined}
            >
              {l.quote ? `${formatOdds(l.quote.best)} · ${l.quote.bookmaker}` : "non cotée"}
            </p>
          </div>
          {trailing?.(i)}
        </li>
      ))}
    </ol>
  );
}

function Metric({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "positive" | "negative" | "muted" }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12px] text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "mt-0.5 text-[15px] font-semibold tabular",
          tone === "positive" && "text-success",
          tone === "negative" && "text-destructive",
          tone === "muted" && "font-normal text-muted-foreground",
        )}
        title={hint}
      >
        {value}
      </dd>
    </div>
  );
}

export function CombinationMetrics({ combination: c }: { combination: Combination }) {
  const effect = c.sameMatch ? c.probability / c.independentProbability - 1 : null;
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 xl:grid-cols-5">
      <Metric label="Probabilité du modèle" value={pctSmart(c.probability)} hint="Probabilité exacte selon la matrice des scores du moteur" />
      <Metric label="Cote juste" value={c.fairOdds ? formatOdds(c.fairOdds) : "–"} hint="1 / probabilité du modèle, sans marge" />
      <Metric
        label="Cote du combiné"
        value={c.offeredOdds ? formatOdds(c.offeredOdds) : c.sameMatch ? "sans objet" : "non cotée"}
        tone={c.offeredOdds ? undefined : "muted"}
        hint={
          c.offeredOdds
            ? "Produit des meilleures cotes observées chez les bookmakers"
            : "Une cote manque, ou la combinaison contient plusieurs sélections d'une même rencontre"
        }
      />
      <Metric
        label="Espérance estimée"
        value={c.expectedValue != null ? formatSigned(c.expectedValue * 100, 1, " %") : "–"}
        tone={c.expectedValue == null ? "muted" : c.expectedValue > 0 ? "positive" : "negative"}
        hint="Probabilité du modèle × cote − 1. Une estimation qui dépend de la justesse du modèle, jamais un gain garanti."
      />
      {effect != null ? (
        <Metric
          label="Effet des corrélations"
          value={formatSigned(effect * 100, 0, " %")}
          hint={`Produit des probabilités, comme si les sélections étaient indépendantes : ${pctSmart(c.independentProbability)}`}
        />
      ) : (
        <Metric
          label="Probabilité du marché"
          value={c.marketProbability != null ? pctSmart(c.marketProbability) : "–"}
          tone={c.marketProbability == null ? "muted" : undefined}
          hint="Produit des probabilités sans marge des bookmakers qui cotent toutes les issues"
        />
      )}
    </dl>
  );
}

export function ComboWarnings({ combination }: { combination: Combination }) {
  if (!combination.warnings.length) return null;
  return (
    <ul className="space-y-1.5">
      {combination.warnings.map((w) => (
        <li key={w} className="flex gap-2 text-[13px] text-muted-foreground">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" />
          {w}
        </li>
      ))}
    </ul>
  );
}

export function ComboDisclaimer({ children }: { children?: ReactNode }) {
  return (
    <p className="flex gap-2 text-xs text-muted-foreground">
      <Info className="mt-0.5 size-3.5 shrink-0" />
      <span>
        {children ??
          "Les probabilités viennent du moteur statistique ; les rencontres différentes sont supposées indépendantes. Aucun résultat n'est certain, une espérance positive n'est pas un gain et rien n'est misé automatiquement."}
      </span>
    </p>
  );
}

/** Enregistrement d'une combinaison (compte réel ; la limite de favoris de l'offre s'applique). */
export function SaveCombinationDialog({
  combination,
  date,
  onOpenChange,
}: {
  combination: Combination | null;
  date: Date;
  onOpenChange: (open: boolean) => void;
}) {
  const source = useDataSource();
  const qc = useQueryClient();
  const { session } = useAuth();
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const open = combination !== null;
  const value = name || (combination ? defaultComboName(combination, date) : "");

  const save = async () => {
    if (!combination) return;
    setSaving(true);
    try {
      await source.saveCombination(
        value.trim(),
        combination.legs.map((l) => l.spec),
        snapshotOf(combination, toDayValue(date), COMBOS_VERSION),
      );
      toast.success("Combinaison enregistrée", { description: "Elle figure aussi dans vos favoris." });
      setName("");
      onOpenChange(false);
      await Promise.all([qc.invalidateQueries({ queryKey: ["saved-combinations"] }), qc.invalidateQueries({ queryKey: ["favorites"] })]);
    } catch (e) {
      toast.error("Enregistrement impossible", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setName("");
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-w-md p-6">
        <DialogTitle className="text-base font-semibold">Enregistrer la combinaison</DialogTitle>
        <DialogDescription className="mt-1 text-sm text-muted-foreground">
          {session?.mode === "live"
            ? "Les sélections et les valeurs du modèle à cet instant sont conservées dans votre espace privé."
            : "Mode démonstration : l'enregistrement nécessite un compte réel."}
        </DialogDescription>
        <form
          className="mt-4 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label className="block text-sm">
            <span className="mb-1.5 block font-medium">Nom</span>
            <Input value={value} maxLength={80} onChange={(e) => setName(e.target.value)} required autoFocus />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={saving || !value.trim() || session?.mode !== "live"}>
              {saving && <LoaderCircle className="animate-spin" />}
              Enregistrer
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
