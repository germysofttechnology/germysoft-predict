-- ════════════════════════════════════════════════════════════════════
-- GermySoft-Predict — Phase 2.3 : données de référence.
-- Uniquement des référentiels (sports, marchés, compétitions, offres,
-- fournisseurs). Aucun match, aucune cote, aucune statistique : ces
-- données proviendront exclusivement des fournisseurs réels (Phase 3).
-- ════════════════════════════════════════════════════════════════════

insert into public.sports (id, name, active, sort_order) values
  ('football', 'Football', true, 1),
  ('basketball', 'Basketball', false, 2),
  ('tennis', 'Tennis', false, 3),
  ('volleyball', 'Volleyball', false, 4),
  ('baseball', 'Baseball', false, 5),
  ('hockey', 'Hockey', false, 6);

-- Marchés football (section 9 du cahier des charges)
insert into public.markets (code, sport_id, name, category, selections, sort_order) values
  ('FT_1X2', 'football', 'Résultat final 1X2', 'Résultat', array['home', 'draw', 'away'], 10),
  ('DC', 'football', 'Double chance', 'Résultat', array['1X', 'X2', '12'], 20),
  ('DNB', 'football', 'Remboursé si match nul', 'Résultat', array['home', 'away'], 30),
  ('OU_0.5', 'football', 'Plus/moins de 0,5 but', 'Buts', array['over', 'under'], 40),
  ('OU_1.5', 'football', 'Plus/moins de 1,5 but', 'Buts', array['over', 'under'], 41),
  ('OU_2.5', 'football', 'Plus/moins de 2,5 buts', 'Buts', array['over', 'under'], 42),
  ('OU_3.5', 'football', 'Plus/moins de 3,5 buts', 'Buts', array['over', 'under'], 43),
  ('OU_4.5', 'football', 'Plus/moins de 4,5 buts', 'Buts', array['over', 'under'], 44),
  ('BTTS', 'football', 'Les deux équipes marquent', 'Buts', array['yes', 'no'], 50),
  ('CS', 'football', 'Score exact', 'Score', array['*'], 60),
  ('HT_1X2', 'football', 'Résultat à la mi-temps', 'Mi-temps', array['home', 'draw', 'away'], 70),
  ('HT_FT', 'football', 'Mi-temps / Fin de match', 'Mi-temps', array['*'], 80),
  ('TEAM_GOALS_HOME', 'football', 'Total buts domicile', 'Buts', array['over', 'under'], 90),
  ('TEAM_GOALS_AWAY', 'football', 'Total buts extérieur', 'Buts', array['over', 'under'], 91),
  ('AH', 'football', 'Handicap asiatique', 'Handicap', array['home', 'away'], 100),
  ('CORNERS_OU', 'football', 'Corners plus/moins', 'Statistiques', array['over', 'under'], 110),
  ('CARDS_OU', 'football', 'Cartons plus/moins', 'Statistiques', array['over', 'under'], 120);

-- Compétitions prioritaires (identifiants fournisseurs renseignés en Phase 3)
insert into public.competitions (code, sport_id, name, country, kind, priority) values
  ('eng-premier-league', 'football', 'Premier League', 'Angleterre', 'league', 10),
  ('esp-laliga', 'football', 'LaLiga', 'Espagne', 'league', 11),
  ('ger-bundesliga', 'football', 'Bundesliga', 'Allemagne', 'league', 12),
  ('ita-serie-a', 'football', 'Serie A', 'Italie', 'league', 13),
  ('fra-ligue-1', 'football', 'Ligue 1', 'France', 'league', 14),
  ('uefa-champions-league', 'football', 'Ligue des Champions', 'Europe', 'cup', 5),
  ('uefa-europa-league', 'football', 'Europa League', 'Europe', 'cup', 6),
  ('caf-champions-league', 'football', 'CAF Champions League', 'Afrique', 'cup', 7),
  ('caf-afcon', 'football', 'Coupe d''Afrique des Nations', 'Afrique', 'international', 4),
  ('civ-ligue-1', 'football', 'Ligue 1 Côte d''Ivoire', 'Côte d''Ivoire', 'league', 8);

-- Offres : quotas par défaut, ajustables par un administrateur. Prix à définir.
insert into public.plans (id, name, rank, description, quotas, features) values
  ('free', 'Free', 1, 'Découvrir les probabilités du moteur statistique.',
   '{"ai_analyses_per_day": 0, "combinations_per_day": 3, "simulations_per_day": 3, "simulation_max_iterations": 10000, "favorites_max": 10}',
   '["Probabilités du moteur statistique", "Matchs du jour", "10 favoris"]'),
  ('starter', 'Starter', 2, 'Analyses IA ponctuelles et outils de base.',
   '{"ai_analyses_per_day": 5, "combinations_per_day": 20, "simulations_per_day": 20, "simulation_max_iterations": 10000, "favorites_max": 50}',
   '["Détail des agents IA", "5 analyses IA par jour", "Générateur de combinaisons", "50 favoris"]'),
  ('premium', 'Premium', 3, 'Consensus IA complet et Value Bets.',
   '{"ai_analyses_per_day": 30, "combinations_per_day": 100, "simulations_per_day": 100, "simulation_max_iterations": 50000, "favorites_max": 200}',
   '["30 analyses IA par jour", "Consensus et Value Bets", "Simulations jusqu''à 50 000 tirages", "200 favoris"]'),
  ('expert', 'Expert', 4, 'Volume élevé et outils avancés de performance.',
   '{"ai_analyses_per_day": 150, "combinations_per_day": 500, "simulations_per_day": 500, "simulation_max_iterations": 100000, "favorites_max": 1000}',
   '["150 analyses IA par jour", "Simulations jusqu''à 100 000 tirages", "Performance Lab complet", "1 000 favoris"]');

-- Fournisseurs : tous « configuration manquante » tant qu'aucun test réel n'a eu lieu
insert into public.provider_status (id, kind, name, role, message) values
  ('openai', 'ai', 'OpenAI', 'GPT Sports Analyst', 'Ajoutez OPENAI_API_KEY dans Supabase Secrets, puis lancez un test de connexion.'),
  ('anthropic', 'ai', 'Claude', 'Claude Sports Analyst', 'Ajoutez ANTHROPIC_API_KEY dans Supabase Secrets, puis lancez un test de connexion.'),
  ('deepseek', 'ai', 'DeepSeek', 'DeepSeek Sports Analyst', 'Ajoutez DEEPSEEK_API_KEY dans Supabase Secrets, puis lancez un test de connexion.'),
  ('germysoft-stats', 'engine', 'Moteur statistique GermySoft', 'Poisson, Dixon-Coles, Elo…', 'Le moteur serveur sera déployé en Phase 4.'),
  ('api-football', 'sports_data', 'API-Football', 'Calendrier, résultats, statistiques', 'Ajoutez API_FOOTBALL_KEY dans Supabase Secrets (Phase 3).'),
  ('sportmonks', 'sports_data', 'Sportmonks', 'Calendrier, résultats, statistiques', 'Ajoutez SPORTMONKS_TOKEN dans Supabase Secrets (Phase 3).'),
  ('football-data', 'sports_data', 'football-data.org', 'Calendrier et résultats', 'Ajoutez FOOTBALL_DATA_TOKEN dans Supabase Secrets (Phase 3).'),
  ('the-odds-api', 'odds', 'The Odds API', 'Cotes des bookmakers', 'Ajoutez THE_ODDS_API_KEY dans Supabase Secrets (Phase 3).');
