/**
 * Indices de recherche par compétition et par fournisseur.
 * Ce ne sont PAS des identifiants enregistrés d'office : chaque indice est
 * vérifié auprès du fournisseur (recherche + correspondance exacte) avant
 * qu'une correspondance soit enregistrée.
 */
import type { SearchHint } from "./types.ts";

export const SEARCH_HINTS: Record<string, Partial<Record<"api-football" | "football-data" | "sportmonks" | "the-odds-api", SearchHint>>> = {
  "eng-premier-league": {
    "api-football": { name: "Premier League", country: "England" },
    "football-data": { code: "PL" },
    sportmonks: { name: "Premier League", country: "England" },
    "the-odds-api": { code: "soccer_epl" },
  },
  "esp-laliga": {
    "api-football": { name: "La Liga", country: "Spain" },
    "football-data": { code: "PD" },
    sportmonks: { name: "La Liga", country: "Spain" },
    "the-odds-api": { code: "soccer_spain_la_liga" },
  },
  "ger-bundesliga": {
    "api-football": { name: "Bundesliga", country: "Germany" },
    "football-data": { code: "BL1" },
    sportmonks: { name: "Bundesliga", country: "Germany" },
    "the-odds-api": { code: "soccer_germany_bundesliga" },
  },
  "ita-serie-a": {
    "api-football": { name: "Serie A", country: "Italy" },
    "football-data": { code: "SA" },
    sportmonks: { name: "Serie A", country: "Italy" },
    "the-odds-api": { code: "soccer_italy_serie_a" },
  },
  "fra-ligue-1": {
    "api-football": { name: "Ligue 1", country: "France" },
    "football-data": { code: "FL1" },
    sportmonks: { name: "Ligue 1", country: "France" },
    "the-odds-api": { code: "soccer_france_ligue_one" },
  },
  "uefa-champions-league": {
    "api-football": { name: "UEFA Champions League", country: "World" },
    "football-data": { code: "CL" },
    sportmonks: { name: "Champions League" },
    "the-odds-api": { code: "soccer_uefa_champs_league" },
  },
  "uefa-europa-league": {
    "api-football": { name: "UEFA Europa League", country: "World" },
    sportmonks: { name: "Europa League" },
    "the-odds-api": { code: "soccer_uefa_europa_league" },
  },
  "caf-champions-league": {
    "api-football": { name: "CAF Champions League", country: "World" },
    sportmonks: { name: "CAF Champions League" },
  },
  "caf-afcon": {
    "api-football": { name: "Africa Cup of Nations", country: "World" },
    sportmonks: { name: "Africa Cup of Nations" },
    "the-odds-api": { code: "soccer_africa_cup_of_nations" },
  },
  "civ-ligue-1": {
    "api-football": { name: "Ligue 1", country: "Ivory-Coast" },
    sportmonks: { name: "Ligue 1", country: "Ivory Coast" },
  },
};

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Ne retient qu'un candidat dont le nom (et le pays si indiqué) correspond exactement. */
export function pickExactCandidate<T extends { name: string; country: string | null }>(candidates: T[], hint: SearchHint): T | null {
  const matches = candidates.filter(
    (c) => hint.name && norm(c.name) === norm(hint.name) && (!hint.country || (c.country && norm(c.country) === norm(hint.country))),
  );
  return matches.length === 1 ? matches[0] : null;
}
