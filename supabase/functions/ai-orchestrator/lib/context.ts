/**
 * Mise en forme du contexte transmis aux IA à partir de ai_match_context().
 *
 * Tout provient de la base : rien n'est complété. Les rubriques absentes sont
 * listées dans « donnees_indisponibles » pour que les modèles ne les inventent pas.
 */
import { marginFreeProbabilities } from "../../_shared/engine/markets.ts";
import type { AiErrorKind } from "./types.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

export interface OddsRow {
  market: string;
  selection: string;
  bookmaker: string;
  odds: number;
  observed_at: string;
}

const MARKET_SELECTIONS: Record<string, string[]> = {
  FT_1X2: ["home", "draw", "away"],
  "OU_2.5": ["over", "under"],
  BTTS: ["yes", "no"],
};

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

/** Synthèse des cotes : meilleure cote, nombre de bookmakers, probabilités sans marge moyennées sur les bookmakers complets. */
export function summarizeOdds(rows: readonly OddsRow[]) {
  const out: Record<string, Any> = {};
  for (const [market, selections] of Object.entries(MARKET_SELECTIONS)) {
    const forMarket = rows.filter((r) => r.market === market && selections.includes(r.selection) && Number(r.odds) > 1);
    if (!forMarket.length) continue;
    const byBook = new Map<string, Map<string, number>>();
    for (const r of forMarket) {
      const m = byBook.get(r.bookmaker) ?? new Map<string, number>();
      m.set(r.selection, Number(r.odds));
      byBook.set(r.bookmaker, m);
    }
    const fairSums = new Array<number>(selections.length).fill(0);
    let complete = 0;
    let marginSum = 0;
    for (const m of byBook.values()) {
      if (!selections.every((s) => m.has(s))) continue;
      const odds = selections.map((s) => m.get(s)!);
      marginFreeProbabilities(odds).forEach((p, i) => (fairSums[i] += p));
      marginSum += odds.reduce((a, o) => a + 1 / o, 0) - 1;
      complete++;
    }
    const sel: Record<string, Any> = {};
    selections.forEach((s, i) => {
      const quotes = forMarket.filter((r) => r.selection === s).map((r) => Number(r.odds));
      if (!quotes.length) return;
      sel[s] = {
        meilleure_cote: Math.max(...quotes),
        bookmakers: quotes.length,
        ...(complete ? { probabilite_sans_marge: r4(fairSums[i] / complete) } : {}),
      };
    });
    out[market] = {
      selections: sel,
      bookmakers_complets: complete,
      ...(complete ? { marge_moyenne: r4(marginSum / complete) } : {}),
      derniere_observation: forMarket
        .map((r) => r.observed_at)
        .sort()
        .at(-1),
    };
  }
  return out;
}

const QUALITY_LABELS: Record<string, string> = {
  classement: "Classement",
  forme: "Forme récente suffisante (5 matchs par équipe)",
  confrontations: "Confrontations directes",
  domicile_exterieur: "Bilans domicile / extérieur",
  cotes: "Cotes des bookmakers",
  statistiques_avancees: "Statistiques avancées (tirs, possession, xG)",
  blessures: "Blessures et suspensions",
  compositions: "Compositions d'équipe",
};

/** Ce que la plateforme ne collecte pas du tout : toujours signalé. */
const NEVER_PROVIDED = ["Actualité des clubs (transferts, déclarations, changements d'entraîneur)", "Météo et état de la pelouse", "Arbitre désigné"];

const ENGINE_STATUS: Record<string, string> = { insufficient_data: "historique insuffisant", not_validated: "non validée sur l'historique" };

const MAX_BLOCK_CHARS = 4000;

function capped(value: unknown, label: string, unavailable: string[]) {
  if (value == null) return undefined;
  const text = JSON.stringify(value);
  if (text.length <= MAX_BLOCK_CHARS) return value;
  unavailable.push(`${label} (disponibles mais trop volumineuses pour être transmises)`);
  return undefined;
}

const nonEmpty = (v: unknown) => v != null && !(Array.isArray(v) && v.length === 0);

export interface PromptContext {
  context: Record<string, unknown>;
  meta: { matchId: string; kickoff: string; status: string; home: string; away: string; competition: string };
}

export function buildPromptContext(raw: Any): PromptContext {
  if (!raw || typeof raw !== "object" || !raw.match) throw new Error("Contexte de match introuvable.");
  const unavailable: string[] = [];
  const missing: string[] = Array.isArray(raw.data_quality?.missing) ? raw.data_quality.missing : [];
  for (const k of missing) unavailable.push(QUALITY_LABELS[k] ?? k);

  const engine = raw.engine && raw.engine.status === "published" ? raw.engine : null;
  if (!engine) {
    unavailable.push(
      raw.engine
        ? `Estimation du moteur statistique (non publiée : ${ENGINE_STATUS[raw.engine.status] ?? "statut inconnu"})`
        : "Estimation du moteur statistique (aucune exécution)",
    );
  }
  const odds = summarizeOdds(Array.isArray(raw.odds_rows) ? raw.odds_rows : []);

  const context: Record<string, unknown> = {
    rencontre: raw.match,
    ...(engine
      ? {
          moteur_statistique: {
            version: engine.engine_version,
            calcule_le: engine.computed_at,
            probabilites_1x2: engine.probabilities_1x2,
            plus_de_2_5_buts: engine.over_2_5 ?? null,
            les_deux_marquent: engine.btts_yes ?? null,
            buts_attendus: engine.expected_goals ?? null,
            incertitude: engine.uncertainty,
            raisons_incertitude: engine.uncertainty_reasons ?? [],
            valide_sur_historique: engine.validated_on_history ?? null,
            matchs_historiques: engine.history_matches ?? null,
          },
        }
      : {}),
    ...(nonEmpty(raw.standings?.rows) ? { classement: raw.standings } : {}),
    forme_recente: {
      domicile: raw.recent_form?.home ?? [],
      exterieur: raw.recent_form?.away ?? [],
    },
    ...(raw.venue_record?.home_team_at_home || raw.venue_record?.away_team_away
      ? {
          bilans: { equipe_domicile_a_domicile: raw.venue_record.home_team_at_home, equipe_exterieur_a_l_exterieur: raw.venue_record.away_team_away },
        }
      : {}),
    ...(nonEmpty(raw.head_to_head) ? { confrontations_directes: raw.head_to_head } : {}),
    ...(Object.keys(odds).length ? { cotes: odds } : {}),
  };
  const absences = capped(raw.absences, "Absences", unavailable);
  const lineups = capped(raw.lineups, "Compositions", unavailable);
  if (absences !== undefined) context.absences = absences;
  if (lineups !== undefined) context.compositions = lineups;
  if (raw.data_quality?.score != null) context.score_qualite_donnees = raw.data_quality.score;
  context.donnees_indisponibles = [...new Set([...unavailable, ...NEVER_PROVIDED])];

  return {
    context,
    meta: {
      matchId: raw.match.id,
      kickoff: raw.match.kickoff_utc,
      status: raw.match.status,
      home: raw.match.home_team,
      away: raw.match.away_team,
      competition: raw.match.competition,
    },
  };
}

/** Messages présentés aux utilisateurs (le détail technique reste dans le journal administrateur). */
export const USER_ERROR_MESSAGES: Record<AiErrorKind | "disabled" | "missing_config", string> = {
  auth: "Accès au fournisseur refusé : la configuration doit être vérifiée par un administrateur.",
  rate_limit: "Limite de requêtes du fournisseur atteinte. Réessayez plus tard.",
  timeout: "Le fournisseur n'a pas répondu dans le délai imparti.",
  unavailable: "Service du fournisseur momentanément indisponible.",
  invalid_output: "Réponse non conforme au format attendu : elle a été écartée.",
  refused: "Le modèle a refusé de produire cette analyse.",
  bad_request: "Requête refusée par le fournisseur : la configuration doit être vérifiée.",
  truncated: "Réponse incomplète : elle a été écartée.",
  disabled: "Fournisseur désactivé par l'administrateur.",
  missing_config: "Clé d'API absente de Supabase Secrets.",
};
