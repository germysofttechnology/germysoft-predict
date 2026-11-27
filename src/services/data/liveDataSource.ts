import { supabase } from "@/services/supabase/client";
import type { Json } from "@/services/supabase/types";
import type { AppNotification, MatchInsight, ModelSource, ProviderStatus } from "@/types/domain";
import type { LiveMatch } from "@/types/live";
import type { ValueBet } from "@/types/value";
import { parseAlertSettings, type ValueFlag } from "@/lib/stats/valueBets";
import type { DataSource, SetupRequired } from "./DataSource";
import { AI_PROVIDERS_NOT_CONFIGURED, enforceHonestStatus } from "./providerStatus";
import { buildDashboard, buildInsights, type MatchRow, type OddsRow } from "./liveBuilders";
import { type EngineOutputRow, parseEngineOutput, withEngine } from "./engineView";
import { type AiOutputRow, AiRequestError, aiEstimatesFrom, groupAiOutputs } from "./aiView";
import type { AiProvider, AiRequestResult } from "@/types/ai";
import { ComboRequestError, type ComboOddsRow, type GenerateResponse, parseSaved, type SavedRow, type SimulateResponse } from "./combosView";
import { type ConsensusRow, consensusSummary, parseConsensus, parseConsensusSettings, parsePerformance, type PerformanceRow } from "./consensusView";
import { fetchAutopsy, fetchHistory, fetchPerformance, fetchWeeklyPerformance } from "./historyLive";

/**
 * Source de données réelle (Supabase).
 * Matchs, cotes et qualité des données proviennent des synchronisations
 * (Edge Function sports-sync). Les probabilités sont celles du moteur
 * statistique (Edge Function stats-engine), enregistrées avant le coup
 * d'envoi : sans sortie publiée, aucune probabilité n'est affichée.
 */
const NOT_CONFIGURED: SetupRequired = {
  setupRequired: true,
  reason: "La connexion à Supabase n'est pas configurée sur ce déploiement.",
  steps: ["Renseigner VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY.", "Redéployer l'application."],
};

const SPORTS_DATA_SETUP: SetupRequired = {
  setupRequired: true,
  reason: "Aucun fournisseur de données sportives n'est encore connecté : aucun match n'est affiché plutôt que des matchs inventés.",
  steps: [
    "Choisir un fournisseur (API-Football, Sportmonks ou football-data.org) et souscrire une clé d'API.",
    "Ajouter la clé dans Supabase › Edge Functions › Secrets (jamais dans le frontend).",
    "Administration › Données sportives : activer le fournisseur, tester la connexion, associer les compétitions, puis synchroniser.",
  ],
};

export const STATS_PENDING_NOTE = "Pas encore analysé par le moteur statistique (exécutions à 04:15, 10:15 et 16:15 UTC).";

const MODEL_IDS: ModelSource[] = ["openai", "anthropic", "deepseek", "germysoft-stats"];

const MATCH_COLUMNS = `id, sport_id, kickoff_at, status, home_score, away_score, data_quality, last_synced_at, live_minute, live_phase, live_updated_at,
  competition:competitions(id, code, name, country, sport_id),
  home:teams!matches_home_team_id_fkey(id, name, short_name),
  away:teams!matches_away_team_id_fkey(id, name, short_name)`;

const AI_OUTPUT_COLUMNS = "match_id, provider, model, status, analysis, warnings, error, latency_ms, prompt_version, created_at";

/** Sorties des IA (visibles à partir de l'offre Starter : la RLS ne renvoie rien aux autres). */
async function fetchAiOutputs(matchIds: string[]): Promise<AiOutputRow[]> {
  if (!supabase || !matchIds.length) return [];
  const { data, error } = await supabase
    .from("ai_outputs")
    .select(AI_OUTPUT_COLUMNS)
    .in("match_id", matchIds)
    .order("created_at", { ascending: false })
    .limit(3000);
  if (error) throw new Error(`Lecture des analyses IA impossible : ${error.message}`);
  return (data ?? []) as AiOutputRow[];
}

/** Dernier consensus par rencontre (offres Premium et plus : la RLS ne renvoie rien aux autres). */
async function fetchConsensus(matchIds: string[]): Promise<ConsensusRow[]> {
  if (!supabase || !matchIds.length) return [];
  const { data, error } = await supabase.from("latest_consensus").select("match_id, status, payload, created_at").in("match_id", matchIds);
  if (error) throw new Error(`Lecture du consensus impossible : ${error.message}`);
  return (data ?? []) as ConsensusRow[];
}

async function fetchDay(day: Date): Promise<MatchInsight[]> {
  const start = new Date(day);
  start.setHours(0, 0, 0, 0);
  return fetchRange(start, new Date(start.getTime() + 86_400_000));
}

async function fetchRange(start: Date, end: Date): Promise<MatchInsight[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("matches")
    .select(MATCH_COLUMNS)
    .gte("kickoff_at", start.toISOString())
    .lt("kickoff_at", end.toISOString())
    .order("kickoff_at")
    .limit(500);
  if (error) throw new Error(`Lecture des matchs impossible : ${error.message}`);
  const rows = (data ?? []) as unknown as MatchRow[];
  let odds: OddsRow[] = [];
  if (rows.length) {
    const { data: o, error: e2 } = await supabase
      .from("odds_snapshots")
      .select("match_id, selection, bookmaker, odds, observed_at, is_opening")
      .eq("market", "FT_1X2")
      .in(
        "match_id",
        rows.map((r) => r.id),
      )
      .limit(10_000);
    if (e2) throw new Error(`Lecture des cotes impossible : ${e2.message}`);
    odds = (o ?? []) as OddsRow[];
  }
  const engine = new Map<string, EngineOutputRow>();
  if (rows.length) {
    const { data: eo, error: e3 } = await supabase
      .from("latest_engine_outputs")
      .select("match_id, status, engine_version, created_at, payload")
      .in(
        "match_id",
        rows.map((r) => r.id),
      );
    if (e3) throw new Error(`Lecture des sorties du moteur impossible : ${e3.message}`);
    (eo ?? []).forEach((r) => engine.set(r.match_id, r as EngineOutputRow));
  }
  const ids = rows.map((r) => r.id);
  const [aiRows, consensusRows] = await Promise.all([fetchAiOutputs(ids), fetchConsensus(ids)]);
  const ai = groupAiOutputs(aiRows, ids);
  const consensus = new Map(consensusRows.map((r) => [r.match_id, parseConsensus(r)]));
  return buildInsights(rows, odds, STATS_PENDING_NOTE).map((i) => {
    const row = engine.get(i.match.id);
    const withStats = withEngine(i, row ? parseEngineOutput(row) : null, STATS_PENDING_NOTE);
    const detail = consensus.get(i.match.id) ?? null;
    return { ...withStats, aiEstimates: aiEstimatesFrom(ai[i.match.id]), consensus: consensusSummary(detail), consensusDetail: detail };
  });
}

/** Marchés décidés par le score final, seuls utilisables par le générateur. */
const COMBO_MARKETS = ["FT_1X2", "DC", "BTTS", "CS", "TEAM_GOALS_HOME", "TEAM_GOALS_AWAY", "OU_0.5", "OU_1.5", "OU_2.5", "OU_3.5", "OU_4.5"];

async function invokeCombinator<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new ComboRequestError(NOT_CONFIGURED.reason, "not_configured");
  const { data, error } = await supabase.functions.invoke("combinator", { body });
  if (error) {
    let message = error.message;
    let reason: string | null = null;
    try {
      const ctx = (error as { context?: Response }).context;
      const b = ctx ? await ctx.json() : null;
      if (b?.error) message = b.error;
      if (typeof b?.reason === "string") reason = b.reason;
    } catch {
      /* corps illisible : message d'origine conservé */
    }
    throw new ComboRequestError(message, reason);
  }
  return data as T;
}

async function hasConnectedSportsProvider(): Promise<boolean> {
  if (!supabase) return false;
  const { data, error } = await supabase.from("provider_status").select("id").eq("kind", "sports_data").eq("state", "connected").limit(1);
  if (error) throw new Error(`Lecture des fournisseurs impossible : ${error.message}`);
  return data.length > 0;
}

export const liveDataSource: DataSource = {
  kind: "live",
  async getDashboard(day) {
    if (!supabase) return NOT_CONFIGURED;
    const [insights, performance] = await Promise.all([fetchDay(day), fetchWeeklyPerformance()]);
    if (!insights.length && !(await hasConnectedSportsProvider())) return SPORTS_DATA_SETUP;
    return { ...buildDashboard(insights), performance };
  },
  async getMatchesOfDay(day) {
    if (!supabase) return NOT_CONFIGURED;
    const insights = await fetchDay(day);
    if (!insights.length && !(await hasConnectedSportsProvider())) return SPORTS_DATA_SETUP;
    return insights;
  },
  async getProviderStatuses() {
    if (!supabase) return enforceHonestStatus(AI_PROVIDERS_NOT_CONFIGURED);
    const { data, error } = await supabase.from("provider_status").select("*").in("kind", ["ai", "engine"]);
    if (error) throw new Error(`Lecture des statuts impossible : ${error.message}`);
    const rows: ProviderStatus[] = data
      .filter((r) => (MODEL_IDS as string[]).includes(r.id))
      .map((r) => ({
        id: r.id as ModelSource,
        name: r.name,
        role: r.role,
        state: r.state,
        model: r.model,
        lastCheckedAt: r.last_checked_at,
        enabled: r.enabled,
        message: r.last_error ?? r.message ?? "",
      }))
      .sort((a, b) => MODEL_IDS.indexOf(a.id) - MODEL_IDS.indexOf(b.id));
    return enforceHonestStatus(rows);
  },
  async getNotifications() {
    if (!supabase) return [];
    const { data, error } = await supabase
      .from("notifications")
      .select("id, kind, title, body, link, created_at, read_at")
      .order("created_at", { ascending: false })
      .limit(30);
    if (error) throw new Error(`Lecture des notifications impossible : ${error.message}`);
    return data.map<AppNotification>((n) => ({
      id: n.id,
      title: n.title,
      body: n.body,
      createdAt: n.created_at,
      kind: n.kind === "account" ? "system" : n.kind,
      read: Boolean(n.read_at),
      link: n.link ?? null,
    }));
  },
  async getAiAnalyses(insights) {
    const ids = insights.map((i) => i.match.id);
    return groupAiOutputs(await fetchAiOutputs(ids), ids);
  },
  async getConsensusMethod() {
    if (!supabase) throw new Error(NOT_CONFIGURED.reason);
    const [perf, settings] = await Promise.all([
      supabase.from("source_performance").select("*"),
      supabase.from("app_settings").select("value").eq("key", "consensus").maybeSingle(),
    ]);
    if (perf.error) throw new Error(`Lecture de la performance des sources impossible : ${perf.error.message}`);
    if (settings.error) throw new Error(`Lecture des réglages du consensus impossible : ${settings.error.message}`);
    return {
      performance: parsePerformance((perf.data ?? []) as PerformanceRow[]),
      settings: parseConsensusSettings(settings.data?.value),
      fictional: false,
    };
  },
  async getComboOdds(insights) {
    const ids = insights.map((i) => i.match.id);
    if (!supabase || !ids.length) return {};
    const { data, error } = await supabase
      .from("odds_snapshots")
      .select("match_id, market, selection, bookmaker, odds, observed_at")
      .in("match_id", ids)
      .in("market", COMBO_MARKETS)
      .order("observed_at", { ascending: false })
      .limit(20_000);
    if (error) throw new Error(`Lecture des cotes impossible : ${error.message}`);
    const out: Record<string, ComboOddsRow[]> = {};
    for (const r of data ?? [])
      (out[r.match_id] ??= []).push({
        market: r.market,
        selection: r.selection,
        bookmaker: r.bookmaker,
        odds: Number(r.odds),
        observed_at: r.observed_at,
      });
    return out;
  },
  async generateCombinations(request) {
    const d = await invokeCombinator<Omit<GenerateResponse, "local">>({ job: "generate", request });
    return { ...d, skipped: d.skipped ?? [], quota: d.quota ?? null, local: false };
  },
  async simulateCombination(request) {
    const d = await invokeCombinator<Omit<SimulateResponse, "local">>({ job: "simulate", request });
    return { ...d, quota: d.quota ?? null, local: false };
  },
  async getSavedCombinations() {
    if (!supabase) return [];
    const { data, error } = await supabase
      .from("saved_combinations")
      .select("id, name, legs, snapshot, created_at")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(`Lecture des combinaisons enregistrées impossible : ${error.message}`);
    return ((data ?? []) as SavedRow[]).map(parseSaved);
  },
  async saveCombination(name, legs, snapshot) {
    if (!supabase) throw new ComboRequestError(NOT_CONFIGURED.reason, "not_configured");
    const { data, error } = await supabase.rpc("save_combination", {
      _name: name,
      _legs: legs as unknown as Json,
      _snapshot: snapshot as unknown as Json,
    });
    if (error) throw new ComboRequestError(error.message, error.code ?? null);
    return data as string;
  },
  async deleteSavedCombination(id) {
    if (!supabase) throw new ComboRequestError(NOT_CONFIGURED.reason, "not_configured");
    const { error } = await supabase.from("saved_combinations").delete().eq("id", id);
    if (error) throw new ComboRequestError(error.message);
  },
  async getValueBets() {
    if (!supabase) return NOT_CONFIGURED;
    const [signals, settings] = await Promise.all([
      supabase
        .from("value_signals")
        .select(
          `id, match_id, market, selection, label, bookmaker, odds, model_probability, market_probability, expected_value, flags, data_quality,
           uncertainty_level, first_detected_at, first_odds, first_expected_value, last_seen_at,
           match:matches(kickoff_at, status, competition:competitions(name), home:teams!matches_home_team_id_fkey(name), away:teams!matches_away_team_id_fkey(name))`,
        )
        .eq("active", true)
        .order("expected_value", { ascending: false })
        .limit(500),
      supabase.from("app_settings").select("value").eq("key", "alerts").maybeSingle(),
    ]);
    if (signals.error) throw new Error(`Lecture des value bets impossible : ${signals.error.message}`);
    if (settings.error) throw new Error(`Lecture des réglages impossible : ${settings.error.message}`);
    const now = Date.now();
    type Row = {
      id: number;
      match_id: string;
      market: string;
      selection: string;
      label: string;
      bookmaker: string;
      odds: number;
      model_probability: number;
      market_probability: number | null;
      expected_value: number;
      flags: string[];
      data_quality: number | null;
      uncertainty_level: string | null;
      first_detected_at: string;
      first_odds: number;
      first_expected_value: number;
      last_seen_at: string;
      match: {
        kickoff_at: string;
        status: string;
        competition: { name: string } | null;
        home: { name: string } | null;
        away: { name: string } | null;
      } | null;
    };
    const bets: ValueBet[] = ((signals.data ?? []) as unknown as Row[])
      .filter((r) => r.match && r.match.status === "scheduled" && new Date(r.match.kickoff_at).getTime() > now)
      .map((r) => ({
        id: String(r.id),
        matchId: r.match_id,
        kickoff: r.match!.kickoff_at,
        home: r.match!.home?.name ?? "Domicile",
        away: r.match!.away?.name ?? "Extérieur",
        competition: r.match!.competition?.name ?? "",
        market: r.market,
        selection: r.selection,
        label: r.label,
        bookmaker: r.bookmaker,
        odds: Number(r.odds),
        modelProbability: r.model_probability,
        marketProbability: r.market_probability,
        expectedValue: r.expected_value,
        edge: r.market_probability != null ? r.model_probability - r.market_probability : null,
        flags: (r.flags ?? []).filter((f): f is ValueFlag => ["edge", "quality", "uncertainty"].includes(f)),
        dataQuality: r.data_quality,
        uncertainty: r.uncertainty_level,
        firstDetectedAt: r.first_detected_at,
        firstOdds: Number(r.first_odds),
        firstExpectedValue: r.first_expected_value,
        lastSeenAt: r.last_seen_at,
      }));
    return { bets, settings: parseAlertSettings(settings.data?.value), generatedAt: new Date().toISOString(), fictional: false };
  },
  async getLiveBoard() {
    if (!supabase) return NOT_CONFIGURED;
    const now = Date.now();
    const [insights, settings] = await Promise.all([
      fetchRange(new Date(now - 5 * 3600_000), new Date(now + 3 * 3600_000)),
      supabase.from("app_settings").select("value").eq("key", "live").maybeSingle(),
    ]);
    if (!insights.length && !(await hasConnectedSportsProvider())) return SPORTS_DATA_SETUP;
    const live = (settings.data?.value ?? {}) as { enabled?: boolean; intervalMinutes?: number };
    const matches: LiveMatch[] = insights
      .filter((i) => i.match.status !== "finished" || new Date(i.match.kickoff).getTime() >= now - 4 * 3600_000)
      .map((i) => ({
        insight: i,
        status: i.match.status,
        score:
          i.match.score && i.match.score.home != null && i.match.score.away != null ? { home: i.match.score.home, away: i.match.score.away } : null,
        minute: i.match.live?.minute ?? null,
        phase: i.match.live?.phase ?? null,
        updatedAt: i.match.live?.updatedAt ?? (i.match.status === "scheduled" ? null : i.match.dataQuality.lastSyncAt),
      }));
    return {
      matches,
      generatedAt: new Date().toISOString(),
      cadenceMinutes: typeof live.intervalMinutes === "number" ? live.intervalMinutes : null,
      liveEnabled: live.enabled !== false,
      fictional: false,
    };
  },
  async getHistory(filters) {
    if (!supabase) return NOT_CONFIGURED;
    return fetchHistory(filters);
  },
  async getAutopsy(matchId, kind) {
    if (!supabase) return null;
    return fetchAutopsy(matchId, kind);
  },
  async getPerformance(filters) {
    if (!supabase) return NOT_CONFIGURED;
    return fetchPerformance(filters);
  },
  async requestAiAnalysis(matchId, options) {
    if (!supabase) throw new AiRequestError(NOT_CONFIGURED.reason, "not_configured");
    const { data, error } = await supabase.functions.invoke("ai-orchestrator", {
      body: { job: "analyze", match_id: matchId, ...(options?.force ? { force: true } : {}) },
    });
    if (error) {
      let message = error.message;
      let reason: string | null = null;
      try {
        const ctx = (error as { context?: Response }).context;
        const body = ctx ? await ctx.json() : null;
        if (body?.error) message = body.error;
        if (typeof body?.reason === "string") reason = body.reason;
      } catch {
        /* corps illisible : message d'origine conservé */
      }
      throw new AiRequestError(message, reason);
    }
    const d = (data ?? {}) as Record<string, unknown>;
    return {
      status: (d.status as AiRequestResult["status"]) ?? "failed",
      providers: Array.isArray(d.providers)
        ? (d.providers as { provider: AiProvider; status: "success" | "error"; error: string | null }[]).map((p) => ({
            provider: p.provider,
            status: p.status,
            error: p.error ?? null,
          }))
        : [],
      quotaRefunded: d.quota_refunded === true,
      quota: (d.quota as AiRequestResult["quota"]) ?? null,
    };
  },
};
