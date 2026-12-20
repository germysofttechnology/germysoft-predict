import { KeyRound, LoaderCircle, PlugZap, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AI_DOT } from "@/components/ai/AiPanels";
import { Panel, PanelHeader } from "@/components/common/Panel";
import { EmptyState, ErrorState } from "@/components/common/states";
import { StatusPill } from "@/components/common/StatusPill";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime, formatDecimal, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AI_SECRET_NAMES, runAiHealth } from "@/services/sync";
import { supabase } from "@/services/supabase/client";
import type { Database } from "@/services/supabase/types";
import { AI_PROVIDER_LABELS, AI_PROVIDER_ORDER, type AiProvider } from "@/types/ai";

type ProviderRow = Database["public"]["Tables"]["provider_status"]["Row"];
type CallRow = Database["public"]["Tables"]["ai_calls"]["Row"];

function db() {
  if (!supabase) throw new Error("Supabase n'est pas configuré sur ce déploiement.");
  return supabase;
}

interface ProviderForm {
  model: string;
  reasoning: string;
  maxOutputTokens: number;
  timeoutSeconds: number;
  priceInputPerM: string;
  priceOutputPerM: string;
}

interface GlobalForm {
  cacheHours: number;
  autoAnalyze: boolean;
  autoMaxMatchesPerRun: number;
  autoHorizonHours: number;
}

const GLOBAL_DEFAULTS: GlobalForm = { cacheHours: 6, autoAnalyze: false, autoMaxMatchesPerRun: 5, autoHorizonHours: 30 };

const REASONING: Record<AiProvider, { value: string; label: string }[]> = {
  openai: [
    { value: "none", label: "Aucun" },
    { value: "low", label: "Faible" },
    { value: "medium", label: "Moyen" },
    { value: "high", label: "Élevé" },
  ],
  anthropic: [{ value: "none", label: "Sans réflexion étendue" }],
  deepseek: [
    { value: "disabled", label: "Désactivé" },
    { value: "low", label: "Faible" },
    { value: "high", label: "Élevé" },
  ],
};

/** Suggestions de modèles (l'identifiant reste libre ; le test de connexion vérifie qu'il est accessible). */
const MODEL_SUGGESTIONS: Record<AiProvider, string[]> = {
  openai: ["gpt-6.1-terra", "gpt-6.1", "gpt-5.1-mini"],
  anthropic: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"],
  deepseek: ["deepseek-flash", "deepseek-v4-pro"],
};

function toForm(row: ProviderRow): ProviderForm {
  const s = (row.settings ?? {}) as Record<string, unknown>;
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const price = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? String(v) : "");
  return {
    model: row.model ?? "",
    reasoning: typeof s.reasoning === "string" ? s.reasoning : REASONING[row.id as AiProvider][0].value,
    maxOutputTokens: num(s.maxOutputTokens, 2000),
    timeoutSeconds: num(s.timeoutSeconds, 60),
    priceInputPerM: price(s.priceInputPerM),
    priceOutputPerM: price(s.priceOutputPerM),
  };
}

function useAiAdminState() {
  return useQuery({
    queryKey: ["admin", "ai"],
    enabled: Boolean(supabase),
    queryFn: async () => {
      const since = new Date(Date.now() - 86_400_000).toISOString();
      const [providers, settings, calls, day] = await Promise.all([
        db().from("provider_status").select("*").eq("kind", "ai"),
        db().from("app_settings").select("value").eq("key", "ai").maybeSingle(),
        db().from("ai_calls").select("*").order("created_at", { ascending: false }).limit(40),
        db()
          .from("ai_calls")
          .select("provider, status, input_tokens, output_tokens, cost_usd")
          .eq("job", "analyze")
          .gte("created_at", since)
          .limit(5000),
      ]);
      for (const r of [providers, settings, calls, day]) if (r.error) throw new Error(r.error.message);
      const rows = (providers.data ?? []) as ProviderRow[];
      return {
        providers: AI_PROVIDER_ORDER.map((id) => rows.find((r) => r.id === id)).filter((r): r is ProviderRow => Boolean(r)),
        settings: { ...GLOBAL_DEFAULTS, ...((settings.data?.value ?? {}) as Partial<GlobalForm>) },
        calls: (calls.data ?? []) as CallRow[],
        day: (day.data ?? []) as Pick<CallRow, "provider" | "status" | "input_tokens" | "output_tokens" | "cost_usd">[],
      };
    },
  });
}

function ProviderCard({ row, onChanged }: { row: ProviderRow; onChanged: () => void }) {
  const provider = row.id as AiProvider;
  const [form, setForm] = useState<ProviderForm>(() => toForm(row));
  const [busy, setBusy] = useState<string | null>(null);
  const [available, setAvailable] = useState<string[] | null>(null);
  useEffect(() => setForm(toForm(row)), [row]);

  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      toast.error(`${AI_PROVIDER_LABELS[provider]} : action refusée`, { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
      onChanged();
    }
  };

  const save = () =>
    act("save", async () => {
      const price = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));
      const { error } = await db().rpc("admin_set_ai_provider", {
        _provider: provider,
        _model: form.model.trim(),
        _settings: {
          reasoning: form.reasoning,
          maxOutputTokens: form.maxOutputTokens,
          timeoutSeconds: form.timeoutSeconds,
          priceInputPerM: price(form.priceInputPerM),
          priceOutputPerM: price(form.priceOutputPerM),
        },
      });
      if (error) throw new Error(error.message);
      toast.success(`${AI_PROVIDER_LABELS[provider]} : réglages enregistrés`, {
        description: form.model.trim() !== row.model ? "Modèle modifié : lancez un test de connexion." : undefined,
      });
    });

  const toggle = () =>
    act("toggle", async () => {
      const { error } = await db().rpc("admin_set_provider_enabled", { _provider: provider, _enabled: !row.enabled });
      if (error) throw new Error(error.message);
      toast.success(row.enabled ? `${AI_PROVIDER_LABELS[provider]} désactivé` : `${AI_PROVIDER_LABELS[provider]} activé`);
    });

  const test = () =>
    act("test", async () => {
      const r = await runAiHealth(provider);
      const res = ((r.results as Record<string, unknown>[]) ?? [])[0] ?? {};
      if (res.state === "connected") {
        setAvailable(null);
        toast.success(`${AI_PROVIDER_LABELS[provider]} connecté`, { description: `Modèle accessible, ${res.latencyMs} ms.` });
      } else if (res.modelAvailable === false && Array.isArray(res.models)) {
        setAvailable(res.models as string[]);
        toast.warning("Clé valide, modèle non disponible", { description: "Choisissez un modèle dans la liste proposée sous le formulaire." });
      } else {
        toast.error("Test de connexion en échec", { description: String(res.message ?? "Erreur inconnue") });
      }
    });

  const dirty = JSON.stringify(form) !== JSON.stringify(toForm(row));
  const listId = `models-${provider}`;

  return (
    <Panel className="flex min-w-0 flex-col">
      <header className="flex items-start justify-between gap-3 px-5 pb-3 pt-4">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
            <span aria-hidden className={cn("size-2.5 rounded-full", AI_DOT[provider])} />
            {AI_PROVIDER_LABELS[provider]}
          </h3>
          <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
            <KeyRound className="size-3" /> Secret <code className="font-mono text-[11px]">{AI_SECRET_NAMES[provider]}</code>
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <StatusPill state={row.state} />
          <Badge variant={row.enabled ? "primary" : "neutral"}>{row.enabled ? "Activé" : "Désactivé"}</Badge>
        </div>
      </header>

      <div className="border-t px-5 py-3 text-[13px]">
        <p className={cn(row.last_error ? "text-destructive" : "text-muted-foreground")}>{row.last_error ?? row.message ?? "–"}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {row.last_checked_at ? `Dernière vérification ${formatRelative(row.last_checked_at)}` : "Jamais vérifié"}
          {row.last_latency_ms != null && ` · ${row.last_latency_ms} ms`}
        </p>
      </div>

      <div className="grid gap-3 border-t px-5 py-4 text-sm sm:grid-cols-2">
        <label className="block sm:col-span-2">
          <span className="font-medium">Modèle</span>
          <Input
            className="mt-1.5 h-9 font-mono text-[13px]"
            list={listId}
            value={form.model}
            onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))}
          />
          <datalist id={listId}>
            {[...new Set([...(available ?? []), ...MODEL_SUGGESTIONS[provider]])].map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </label>
        <label className="block">
          <span className="font-medium">Raisonnement</span>
          <Select className="mt-1.5 h-9 w-full" value={form.reasoning} onChange={(e) => setForm((f) => ({ ...f, reasoning: e.target.value }))}>
            {REASONING[provider].map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </label>
        <label className="block">
          <span className="font-medium">Délai maximal (s)</span>
          <Input
            type="number"
            min={10}
            max={120}
            className="mt-1.5 h-9"
            value={form.timeoutSeconds}
            onChange={(e) => setForm((f) => ({ ...f, timeoutSeconds: Number(e.target.value) }))}
          />
        </label>
        <label className="block">
          <span className="font-medium">Jetons de sortie max.</span>
          <Input
            type="number"
            min={500}
            max={8000}
            step={100}
            className="mt-1.5 h-9"
            value={form.maxOutputTokens}
            onChange={(e) => setForm((f) => ({ ...f, maxOutputTokens: Number(e.target.value) }))}
          />
        </label>
        <div className="grid grid-cols-2 gap-2 sm:col-span-2">
          <label className="block">
            <span className="font-medium">Tarif entrée</span>
            <Input
              inputMode="decimal"
              placeholder="non renseigné"
              className="mt-1.5 h-9"
              value={form.priceInputPerM}
              onChange={(e) => setForm((f) => ({ ...f, priceInputPerM: e.target.value }))}
            />
          </label>
          <label className="block">
            <span className="font-medium">Tarif sortie</span>
            <Input
              inputMode="decimal"
              placeholder="non renseigné"
              className="mt-1.5 h-9"
              value={form.priceOutputPerM}
              onChange={(e) => setForm((f) => ({ ...f, priceOutputPerM: e.target.value }))}
            />
          </label>
          <p className="col-span-2 text-xs text-muted-foreground">
            USD par million de jetons, d'après la grille du fournisseur. Sans tarif, le coût n'est pas calculé plutôt qu'estimé.
          </p>
        </div>
        {available && (
          <div className="rounded-md border border-warning/40 bg-warning/5 p-3 text-xs sm:col-span-2">
            <p className="font-medium text-warning">Modèles accessibles avec cette clé</p>
            <p className="mt-1 break-words font-mono text-[11px] text-muted-foreground">{available.join(", ")}</p>
          </div>
        )}
      </div>

      <div className="mt-auto flex flex-wrap gap-2 border-t px-5 py-3">
        <Button size="sm" onClick={save} disabled={!dirty || busy !== null || form.model.trim().length < 2}>
          {busy === "save" ? <LoaderCircle className="animate-spin" /> : <Save />} Enregistrer
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={test}
          disabled={busy !== null || dirty}
          title={dirty ? "Enregistrez d'abord les réglages" : undefined}
        >
          {busy === "test" ? <LoaderCircle className="animate-spin" /> : <PlugZap />} Tester la connexion
        </Button>
        <Button size="sm" variant="ghost" onClick={toggle} disabled={busy !== null}>
          {busy === "toggle" && <LoaderCircle className="animate-spin" />}
          {row.enabled ? "Désactiver" : "Activer"}
        </Button>
      </div>
    </Panel>
  );
}

const TRIGGER_LABELS: Record<CallRow["trigger"], string> = { user: "Utilisateur", cron: "Planifiée", admin: "Administrateur" };

export function AiAdmin() {
  const qc = useQueryClient();
  const { data, isLoading, isError, error, refetch } = useAiAdminState();
  const [global, setGlobal] = useState<GlobalForm>(GLOBAL_DEFAULTS);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (data) setGlobal(data.settings);
  }, [data]);

  if (isLoading)
    return (
      <div className="space-y-4">
        <Skeleton className="h-28" />
        <div className="grid gap-5 xl:grid-cols-3">
          <Skeleton className="h-96" />
          <Skeleton className="h-96" />
          <Skeleton className="h-96" />
        </div>
      </div>
    );
  if (isError || !data) return <ErrorState error={error} onRetry={() => refetch()} />;

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["admin", "ai"] });
    qc.invalidateQueries({ queryKey: ["provider-statuses"] });
  };

  const saveGlobal = async () => {
    setSaving(true);
    try {
      const { error: e } = await db().rpc("admin_set_ai_settings", { _settings: { ...global } });
      if (e) throw new Error(e.message);
      toast.success("Réglages de l'orchestrateur enregistrés");
      refresh();
    } catch (e) {
      toast.error("Réglages refusés", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setSaving(false);
    }
  };

  const ok = data.day.filter((c) => c.status === "success").length;
  const tokens = data.day.reduce((s, c) => s + (c.input_tokens ?? 0) + (c.output_tokens ?? 0), 0);
  const costs = data.day.map((c) => c.cost_usd).filter((v): v is number => v != null);
  const unpriced = data.day.length - costs.length;

  return (
    <div className="space-y-5">
      <Panel>
        <PanelHeader
          title="GermySoft AI Orchestrator"
          description="Interroge en parallèle les IA activées avec le même contexte, valide chaque réponse par un schéma JSON strict et tolère la panne de l'une d'elles. Les clés restent dans Supabase Secrets."
        />
        <div className="grid gap-px border-t bg-border sm:grid-cols-4">
          <div className="bg-panel px-5 py-3">
            <p className="text-[12px] text-muted-foreground">Appels d'analyse (24 h)</p>
            <p className="text-sm font-medium tabular">{data.day.length}</p>
          </div>
          <div className="bg-panel px-5 py-3">
            <p className="text-[12px] text-muted-foreground">Réponses valides</p>
            <p className="text-sm font-medium tabular">{data.day.length ? `${Math.round((ok / data.day.length) * 100)} %` : "–"}</p>
          </div>
          <div className="bg-panel px-5 py-3">
            <p className="text-[12px] text-muted-foreground">Jetons consommés</p>
            <p className="text-sm font-medium tabular">{tokens.toLocaleString("fr-FR")}</p>
          </div>
          <div className="bg-panel px-5 py-3">
            <p className="text-[12px] text-muted-foreground">Coût calculé</p>
            <p className="text-sm font-medium tabular">
              {costs.length
                ? `${formatDecimal(
                    costs.reduce((a, b) => a + b, 0),
                    4,
                  )} USD`
                : "–"}
              {unpriced > 0 && <span className="ml-1 text-xs font-normal text-muted-foreground">({unpriced} sans tarif)</span>}
            </p>
          </div>
        </div>
      </Panel>

      <div className="grid gap-5 xl:grid-cols-3 [&>*]:min-w-0">
        {data.providers.map((row) => (
          <ProviderCard key={row.id} row={row} onChanged={refresh} />
        ))}
      </div>

      <div className="grid grid-cols-1 items-start gap-5 2xl:grid-cols-[1fr_1.8fr] [&>*]:min-w-0">
        <Panel>
          <PanelHeader title="Réglages des analyses" description="Cache partagé entre utilisateurs et analyses automatiques planifiées." />
          <div className="grid gap-4 border-t px-5 py-4 text-sm sm:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-2">
            <label className="block">
              <span className="font-medium">Cache (heures)</span>
              <Input
                type="number"
                min={0}
                max={48}
                className="mt-1.5 h-9"
                value={global.cacheHours}
                onChange={(e) => setGlobal((g) => ({ ...g, cacheHours: Number(e.target.value) }))}
              />
              <span className="mt-1 block text-xs text-muted-foreground">Une analyse plus récente est réutilisée sans nouvel appel ni quota.</span>
            </label>
            <label className="flex items-start gap-2 sm:col-span-2 xl:col-span-3 2xl:col-span-2">
              <input
                type="checkbox"
                className="mt-1 size-4 accent-[#2563EB]"
                checked={global.autoAnalyze}
                onChange={(e) => setGlobal((g) => ({ ...g, autoAnalyze: e.target.checked }))}
              />
              <span>
                <span className="font-medium">Analyses automatiques</span>
                <span className="block text-xs text-muted-foreground">
                  À 04:50, 10:50 et 16:50 UTC, après le moteur : rencontres publiées par le moteur, sans analyse récente. Chaque analyse consomme des
                  jetons chez chaque fournisseur activé.
                </span>
              </span>
            </label>
            <label className="block">
              <span className="font-medium">Rencontres par exécution</span>
              <Input
                type="number"
                min={1}
                max={20}
                className="mt-1.5 h-9"
                disabled={!global.autoAnalyze}
                value={global.autoMaxMatchesPerRun}
                onChange={(e) => setGlobal((g) => ({ ...g, autoMaxMatchesPerRun: Number(e.target.value) }))}
              />
            </label>
            <label className="block">
              <span className="font-medium">Horizon (heures)</span>
              <Input
                type="number"
                min={6}
                max={72}
                className="mt-1.5 h-9"
                disabled={!global.autoAnalyze}
                value={global.autoHorizonHours}
                onChange={(e) => setGlobal((g) => ({ ...g, autoHorizonHours: Number(e.target.value) }))}
              />
            </label>
          </div>
          <div className="border-t px-5 py-3">
            <Button size="sm" onClick={saveGlobal} disabled={saving || JSON.stringify(global) === JSON.stringify(data.settings)}>
              {saving ? <LoaderCircle className="animate-spin" /> : <Save />} Enregistrer
            </Button>
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            title="Journal des appels"
            description="40 derniers appels : tentatives, latence, jetons, coût et erreurs détaillées (visible des seuls administrateurs)."
          />
          {data.calls.length === 0 ? (
            <div className="border-t">
              <EmptyState icon={PlugZap} title="Aucun appel enregistré">
                Ajoutez une clé dans Supabase Secrets, activez le fournisseur puis lancez un test de connexion.
              </EmptyState>
            </div>
          ) : (
            <div tabIndex={0} className="overflow-x-auto border-t">
              <table className="w-full min-w-[760px] text-[13px]">
                <thead>
                  <tr className="text-xs text-muted-foreground">
                    <th className="px-5 py-2 text-left font-normal">Date</th>
                    <th className="py-2 text-left font-normal">IA</th>
                    <th className="py-2 text-left font-normal">Tâche</th>
                    <th className="py-2 text-left font-normal">Résultat</th>
                    <th className="py-2 text-right font-normal">Latence</th>
                    <th className="py-2 text-right font-normal">Jetons</th>
                    <th className="px-5 py-2 text-right font-normal">Coût</th>
                  </tr>
                </thead>
                <tbody>
                  {data.calls.map((c) => (
                    <tr key={c.id} className="border-t align-top">
                      <td className="whitespace-nowrap px-5 py-2 tabular text-muted-foreground">{formatDateTime(c.created_at)}</td>
                      <td className="py-2">
                        <span className="font-medium">{AI_PROVIDER_LABELS[c.provider]}</span>
                        <span className="block font-mono text-[11px] text-muted-foreground">{c.served_model ?? c.model}</span>
                      </td>
                      <td className="whitespace-nowrap py-2 text-muted-foreground">
                        {c.job === "health" ? "Test" : `Analyse (essai ${c.attempt})`}
                        <span className="block text-[11px]">{TRIGGER_LABELS[c.trigger]}</span>
                      </td>
                      <td className="max-w-[280px] py-2">
                        {c.status === "success" ? (
                          <Badge variant="success">Réussi</Badge>
                        ) : (
                          <>
                            <Badge variant="danger">{c.http_status ? `Échec ${c.http_status}` : "Échec"}</Badge>
                            {c.error && (
                              <span className="mt-1 block truncate text-[11px] text-muted-foreground" title={c.error}>
                                {c.error}
                              </span>
                            )}
                          </>
                        )}
                      </td>
                      <td className="whitespace-nowrap py-2 text-right tabular">
                        {c.latency_ms != null ? `${formatDecimal(c.latency_ms / 1000, 1)} s` : "–"}
                      </td>
                      <td className="whitespace-nowrap py-2 text-right tabular">
                        {c.input_tokens != null || c.output_tokens != null ? `${c.input_tokens ?? "?"} / ${c.output_tokens ?? "?"}` : "–"}
                      </td>
                      <td className="whitespace-nowrap px-5 py-2 text-right tabular">
                        {c.cost_usd != null ? `${formatDecimal(c.cost_usd, 4)} $` : "–"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
