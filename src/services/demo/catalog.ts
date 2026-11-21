/**
 * Catalogue de DÉMONSTRATION.
 * Toutes les équipes ci-dessous sont FICTIVES. Elles servent uniquement à
 * illustrer l'interface tant qu'aucun fournisseur de données réel n'est branché.
 */
import type { Competition } from "@/types/domain";

export interface DemoTeam {
  id: string;
  name: string;
  shortName: string;
  /** Force offensive (>1 = au-dessus de la moyenne) */
  attack: number;
  /** Faiblesse défensive (>1 = encaisse plus que la moyenne) */
  defense: number;
}

export interface DemoLeague {
  competition: Competition;
  /** Buts moyens attendus à domicile / à l'extérieur */
  baseHome: number;
  baseAway: number;
  /** Créneaux horaires habituels (heure locale) */
  slots: string[];
  teams: DemoTeam[];
}

const t = (id: string, name: string, shortName: string, attack: number, defense: number): DemoTeam => ({
  id,
  name,
  shortName,
  attack,
  defense,
});

export const DEMO_LEAGUES: DemoLeague[] = [
  {
    competition: { id: "eng-1", name: "Premier League", country: "Angleterre", sport: "football", color: "#2563EB" },
    baseHome: 1.55,
    baseAway: 1.22,
    slots: ["12:30", "15:00", "15:00", "17:30", "20:00"],
    teams: [
      t("ash", "Ashford Rovers", "ASH", 1.32, 0.78),
      t("kgb", "Kingsbridge United", "KGB", 1.24, 0.85),
      t("ngc", "Northgate City", "NGC", 1.12, 0.92),
      t("hrl", "Harlow Athletic", "HRL", 0.98, 1.02),
      t("wex", "Wexley Town", "WEX", 0.9, 1.1),
      t("brm", "Brampton Albion", "BRM", 0.84, 1.18),
      t("csv", "Castlevale FC", "CSV", 1.05, 0.97),
      t("mdw", "Meadowbank Wanderers", "MDW", 0.88, 1.08),
    ],
  },
  {
    competition: { id: "esp-1", name: "LaLiga", country: "Espagne", sport: "football", color: "#06B6D4" },
    baseHome: 1.45,
    baseAway: 1.08,
    slots: ["14:00", "16:15", "18:30", "21:00"],
    teams: [
      t("rmo", "Real Montalbán", "RMO", 1.35, 0.76),
      t("ccv", "CD Costaverde", "CCV", 1.18, 0.86),
      t("asi", "Atlético Sierra", "ASI", 1.08, 0.84),
      t("ual", "UD Almira", "UAL", 0.92, 1.04),
      t("rvd", "Racing Valdés", "RVD", 0.86, 1.12),
      t("sdr", "SD Ribera", "SDR", 0.95, 1.0),
    ],
  },
  {
    competition: { id: "ger-1", name: "Bundesliga", country: "Allemagne", sport: "football", color: "#16A34A" },
    baseHome: 1.7,
    baseAway: 1.35,
    slots: ["14:30", "14:30", "17:30"],
    teams: [
      t("fch", "FC Hafenstadt", "FCH", 1.38, 0.8),
      t("svr", "SV Rheinau 07", "SVR", 1.15, 0.94),
      t("bwh", "Borussia Waldheim", "BWH", 1.2, 0.98),
      t("vfl", "VfB Lindenberg", "VFL", 0.96, 1.05),
      t("tsg", "TSV Grünfeld", "TSG", 0.88, 1.12),
      t("ekb", "Eintracht Kaltbach", "EKB", 0.93, 1.07),
    ],
  },
  {
    competition: { id: "ita-1", name: "Serie A", country: "Italie", sport: "football", color: "#F59E0B" },
    baseHome: 1.42,
    baseAway: 1.12,
    slots: ["15:00", "18:00", "20:45"],
    teams: [
      t("avr", "AC Vallarossa", "AVR", 1.26, 0.8),
      t("usm", "US Montesanto", "USM", 1.14, 0.86),
      t("slu", "Sporting Lucerna", "SLU", 1.02, 0.95),
      t("fcm", "FC Castelmare", "FCM", 0.94, 1.0),
      t("cbr", "Calcio Brenta", "CBR", 0.87, 1.09),
      t("apb", "AS Pietralba", "APB", 0.9, 1.12),
    ],
  },
  {
    competition: { id: "fra-1", name: "Ligue 1", country: "France", sport: "football", color: "#8B9DC3" },
    baseHome: 1.48,
    baseAway: 1.15,
    slots: ["17:00", "19:00", "21:05"],
    teams: [
      t("osa", "Olympique Saint-Aurèle", "OSA", 1.36, 0.78),
      t("fmc", "FC Montclar", "FMC", 1.08, 0.92),
      t("sbv", "Stade Belvaux", "SBV", 1.02, 0.96),
      t("arv", "AS Rivemont", "ARV", 0.94, 1.04),
      t("rcl", "RC Lavandou", "RCL", 0.9, 1.08),
      t("umx", "US Marcieux", "UMX", 0.85, 1.14),
    ],
  },
  {
    competition: { id: "caf-cl", name: "CAF Champions League", country: "Afrique", sport: "football", color: "#16A34A" },
    baseHome: 1.38,
    baseAway: 0.86,
    slots: ["16:00", "19:00"],
    teams: [
      t("lgf", "Lagune FC", "LGF", 1.2, 0.84),
      t("shs", "Sahel Stars", "SHS", 1.1, 0.9),
      t("atl", "Atlas Athletic", "ATL", 1.16, 0.86),
      t("kmu", "Kilimandjaro United", "KMU", 0.95, 1.02),
      t("crf", "Rivière Bleue FC", "RBF", 0.9, 1.06),
      t("dsc", "Dunes Sporting Club", "DSC", 1.0, 0.98),
    ],
  },
  {
    competition: { id: "civ-1", name: "Ligue 1 Côte d'Ivoire", country: "Côte d'Ivoire", sport: "football", color: "#F59E0B" },
    baseHome: 1.18,
    baseAway: 0.84,
    slots: ["15:30", "15:30", "16:00"],
    teams: [
      t("lfc", "Lagunaires FC", "LAG", 1.18, 0.86),
      t("akw", "Akwaba Sporting", "AKW", 1.08, 0.9),
      t("esp", "Ébène Sport Plateau", "ESP", 1.0, 0.96),
      t("sac", "Savane AC", "SAV", 0.94, 1.02),
      t("ksu", "Kossou United", "KSU", 0.9, 1.06),
      t("pmf", "Palmeraie FC", "PAL", 0.96, 1.0),
    ],
  },
];
