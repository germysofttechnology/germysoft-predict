import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";

const MIG = new URL("../migrations", import.meta.url).pathname;
const db = new PGlite();
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("  ✓", name); } else { fail++; console.log("  ✗", name, extra); } };
const q = (sql, params) => db.query(sql, params);
async function expectError(name, fn, match) {
  try { await fn(); ok(name, false, "(aucune erreur levée)"); }
  catch (e) { ok(name, !match || new RegExp(match, "i").test(e.message), `(message: ${e.message})`); }
}
async function as(uid, fn) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid ?? ""}', false);`);
  await db.exec(uid ? "set role authenticated" : "set role anon");
  try { return await fn(); } finally { await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);"); }
}

// ── Simulation minimale de Supabase ─────────────────────────────────
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}', created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated, service_role;
  -- Droits par défaut de Supabase (que les migrations doivent restreindre)
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`);

for (const f of fs.readdirSync(MIG).sort()) {
  if (fs.readFileSync(`${MIG}/${f}`, "utf8").includes("@requires-supabase-extensions")) { console.log("migration ignorée (extensions Supabase) :", f); continue; }
  try { await db.exec(fs.readFileSync(`${MIG}/${f}`, "utf8")); console.log("migration OK :", f); }
  catch (e) { console.log("MIGRATION ÉCHOUÉE :", f, "\n", e.message); process.exit(1); }
}
await db.exec("grant all on all tables in schema public to service_role;");

console.log("\nInscription");
const A = (await q(`insert into auth.users (email, raw_user_meta_data) values ('a@test.ci', '{"full_name":"Awa","age_confirmed":"true","terms_accepted":"true"}') returning id`)).rows[0].id;
const B = (await q(`insert into auth.users (email, raw_user_meta_data) values ('b@test.ci', '{"age_confirmed":"oui"}') returning id`)).rows[0].id;
const pa = (await q(`select * from public.profiles where id = $1`, [A])).rows[0];
ok("profil créé avec nom et confirmations", pa.display_name === "Awa" && pa.age_confirmed_at && pa.terms_accepted_at);
const pb = (await q(`select * from public.profiles where id = $1`, [B])).rows[0];
ok("valeur non booléenne : pas de confirmation, pas d'erreur", pb.display_name === "b" && pb.age_confirmed_at === null);
ok("e-mail recopié dans le profil", pa.email === "a@test.ci");
ok("abonnement Free créé", (await q(`select plan_id from public.subscriptions where user_id=$1`, [A])).rows[0].plan_id === "free");

console.log("\nIsolation des données (RLS)");
await as(A, async () => {
  ok("A ne voit que son profil", (await q("select id from public.profiles")).rows.length === 1);
  ok("A modifie son nom", (await q("update public.profiles set display_name='Awa K.' where id=$1 returning id", [A])).rows.length === 1);
  ok("A ne peut pas modifier le profil de B", (await q("update public.profiles set display_name='x' where id=$1 returning id", [B])).rows.length === 0);
  await expectError("A ne peut pas modifier son e-mail de profil", () => q("update public.profiles set email='x@y.z' where id=$1", [A]), "permission denied");
  await expectError("A ne peut pas modifier created_at", () => q("update public.profiles set created_at=now() where id=$1", [A]), "permission denied");
  await expectError("A ne peut pas s'attribuer le rôle admin", () => q("insert into public.user_roles (user_id, role) values ($1,'admin')", [A]), "permission denied");
  await expectError("A ne peut pas modifier son abonnement", () => q("update public.subscriptions set plan_id='expert' where user_id=$1", [A]), "permission denied");
  await expectError("A ne peut pas appeler admin_set_plan", () => q("select public.admin_set_plan($1,'expert')", [A]), "administrateurs");
  await expectError("A ne peut pas appeler private._has_role", () => q("select private._has_role($1,'admin')", [B]), "permission denied");
  await expectError("A ne peut pas appeler private._plan_of", () => q("select private._plan_of($1)", [B]), "permission denied");
  const acc = (await q("select public.get_my_account() as a")).rows[0].a;
  ok("get_my_account : offre Free", acc.plan.id === "free" && acc.staff_roles.length === 0);
  ok("A ne lit pas le journal d'audit", (await q("select * from public.audit_logs")).rows.length === 0);
  ok("A ne peut pas modifier les offres", (await q("update public.plans set name='x' where id='free' returning id")).rows.length === 0);
});

console.log("\nQuotas");
await as(A, async () => {
  const r0 = (await q("select public.consume_quota('ai_analyses_per_day') r")).rows[0].r;
  ok("Free : 0 analyse IA autorisée", r0.allowed === false && r0.reason === "quota_exceeded");
  const res = [];
  for (let i = 0; i < 4; i++) res.push((await q("select public.consume_quota('combinations_per_day') r")).rows[0].r.allowed);
  ok("Free : 3 combinaisons puis refus", JSON.stringify(res) === "[true,true,true,false]", JSON.stringify(res));
  await expectError("quota inconnu refusé", () => q("select public.consume_quota('inconnu')"), "inconnu");
});
await as(null, async () => {
  await expectError("visiteur : consume_quota interdit", () => q("select public.consume_quota('combinations_per_day')"), "permission denied");
  ok("visiteur : voit les offres", (await q("select id from public.plans")).rows.length === 4);
  await expectError("visiteur : get_my_account interdit", () => q("select public.get_my_account()"), "permission denied");
  await expectError("visiteur : schéma privé inaccessible", () => q("select private.is_admin()"), "permission denied");
  ok("visiteur : voit les compétitions", (await q("select id from public.competitions")).rows.length === 10);
  await expectError("visiteur : ne voit pas les profils", () => q("select * from public.profiles"), "permission denied");
  await expectError("visiteur : ne voit pas les cotes", () => q("select * from public.odds_snapshots"), "permission denied");
});

console.log("\nAdministration");
await q("insert into public.user_roles (user_id, role) values ($1, 'admin')", [A]);
await as(A, async () => {
  await q("select public.admin_set_plan($1, 'premium')", [B]);
  ok("admin attribue Premium à B", (await q("select plan_id from public.subscriptions where user_id=$1 and status='active'", [B])).rows[0].plan_id === "premium");
  ok("action journalisée", (await q("select action from public.audit_logs")).rows.some((r) => r.action === "subscription.set"));
  ok("admin lit tous les profils", (await q("select id from public.profiles")).rows.length === 2);
  await expectError("admin ne peut pas retirer son propre rôle", () => q("select public.admin_set_staff_role($1,'admin',false)", [A]), "propre");
  ok("admin désactive un marché", (await q("update public.markets set active=false where code='CS' returning code")).rows.length === 1);
});
await as(B, async () => {
  ok("B voit son offre Premium", (await q("select public.get_my_account() a")).rows[0].a.plan.id === "premium");
  ok("B ne lit pas l'audit", (await q("select * from public.audit_logs")).rows.length === 0);
  ok("B ne peut pas désactiver un marché", (await q("update public.markets set active=true where code='CS' returning code")).rows.length === 0);
});
await q("delete from public.user_roles where user_id=$1", [A]);

console.log("\nFavoris (plafond Free = 10)");
await as(A, async () => {
  for (let i = 0; i < 10; i++) await q("insert into public.favorites (user_id, entity_type, entity_id) values ($1,'team',$2)", [A, `t${i}`]);
  await expectError("11e favori refusé", () => q("insert into public.favorites (user_id, entity_type, entity_id) values ($1,'team','t10')", [A]), "Limite de 10");
  await expectError("favori au nom d'un autre refusé", () => q("insert into public.favorites (user_id, entity_type, entity_id) values ($1,'team','x')", [B]), "row-level security");
});
await as(B, async () => ok("B ne voit pas les favoris de A", (await q("select * from public.favorites")).rows.length === 0));

console.log("\nPrédictions immuables");
await db.exec(`
  insert into public.teams (id, sport_id, name) values ('00000000-0000-0000-0000-0000000000a1','football','Équipe test 1'), ('00000000-0000-0000-0000-0000000000a2','football','Équipe test 2');
  insert into public.matches (id, sport_id, competition_id, kickoff_at, home_team_id, away_team_id)
    select '00000000-0000-0000-0000-0000000000f1','football', id, now() + interval '2 hours', '00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a2' from public.competitions where code='civ-ligue-1';
  insert into public.matches (id, sport_id, competition_id, kickoff_at, home_team_id, away_team_id)
    select '00000000-0000-0000-0000-0000000000f2','football', id, now() - interval '1 hour', '00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a2' from public.competitions where code='civ-ligue-1';
`);
const ins = (m) => q(`insert into public.predictions (match_id, market, selection, probability, models_used, engine_version) values ($1,'FT_1X2','home',0.52,'{germysoft-stats}','test') returning id`, [m]);
await expectError("prédiction après le coup d'envoi refusée", () => ins("00000000-0000-0000-0000-0000000000f2"), "avant le coup d'envoi");
const pid = (await ins("00000000-0000-0000-0000-0000000000f1")).rows[0].id;
ok("prédiction avant le coup d'envoi acceptée", Boolean(pid));
await expectError("probabilité non modifiable", () => q("update public.predictions set probability=0.6 where id=$1", [pid]), "rétroactivement");
const st = (await q("update public.predictions set status='won' where id=$1 returning settled_at", [pid])).rows[0];
ok("règlement accepté et horodaté", Boolean(st.settled_at));
await expectError("second règlement refusé", () => q("update public.predictions set status='lost' where id=$1", [pid]), "déjà réglée");
await expectError("suppression refusée", () => q("delete from public.predictions where id=$1", [pid]), "suppression interdite");
await as(A, async () => {
  ok("utilisateur lit les prédictions", (await q("select id from public.predictions")).rows.length === 1);
  await expectError("utilisateur ne peut pas créer de prédiction", () => q(`insert into public.predictions (match_id, market, selection, probability, models_used, engine_version) values ('00000000-0000-0000-0000-0000000000f1','FT_1X2','home',0.9,'{x}','x')`), "permission denied");
});

console.log("\nDétail IA réservé aux offres Starter+");
const run = (await q(`insert into public.analysis_runs (match_id, status) values ('00000000-0000-0000-0000-0000000000f1','done') returning id`)).rows[0].id;
await q(`insert into public.model_estimates (analysis_run_id, match_id, source, model, market, selection, probability) values ($1,'00000000-0000-0000-0000-0000000000f1','anthropic','test','FT_1X2','home',0.5)`, [run]);
await as(A, async () => ok("Free : aucune estimation IA visible", (await q("select * from public.model_estimates")).rows.length === 0));
await as(B, async () => ok("Premium : estimation IA visible", (await q("select * from public.model_estimates")).rows.length === 1));

console.log("\nJeu responsable");
await as(A, async () => {
  ok("A s'auto-exclut 30 jours", (await q("update public.responsible_gaming set self_excluded_until = now() + interval '30 days' where user_id=$1 returning user_id", [A])).rows.length === 1);
  await expectError("levée de l'auto-exclusion refusée", () => q("update public.responsible_gaming set self_excluded_until = null where user_id=$1", [A]), "ne peut pas être levée");
  await expectError("raccourcissement refusé", () => q("update public.responsible_gaming set self_excluded_until = now() + interval '1 day' where user_id=$1", [A]), "ne peut pas être levée");
  ok("prolongation acceptée", (await q("update public.responsible_gaming set self_excluded_until = now() + interval '60 days' where user_id=$1 returning user_id", [A])).rows.length === 1);
  const r = (await q("select public.consume_quota('combinations_per_day') r")).rows[0].r;
  ok("quota refusé pendant l'auto-exclusion", r.allowed === false && r.reason === "self_excluded");
});

console.log("\nFournisseurs");
await expectError("« connecté » sans test horodaté refusé", () => q("update public.provider_status set state='connected' where id='openai'"), "provider_connected_requires_check");
await expectError("clé secrète dans settings refusée", () => q(`update public.provider_status set settings='{"api_key":"sk-xxx"}' where id='openai'`), "provider_no_secret_in_settings");
ok("« connecté » avec test horodaté accepté", (await q("update public.provider_status set state='connected', last_checked_at=now() where id='openai' returning id")).rows.length === 1);
await as(A, async () => {
  ok("utilisateur lit les statuts", (await q("select id from public.provider_status")).rows.length === 8);
  ok("utilisateur ne modifie pas les statuts", (await q("update public.provider_status set enabled=true where id='openai' returning id")).rows.length === 0);
  await expectError("utilisateur ne peut pas forcer l'état", () => q("update public.provider_status set state='connected' where id='openai'"), "permission denied");
});

console.log("\nNotifications");
await q(`insert into public.notifications (user_id, kind, title) values ($1,'system','Bienvenue')`, [A]);
await as(B, async () => ok("B ne voit pas les notifications de A", (await q("select * from public.notifications")).rows.length === 0));
await as(A, async () => {
  ok("A marque sa notification comme lue", (await q("update public.notifications set read_at=now() returning id")).rows.length === 1);
  await expectError("A ne peut pas réécrire le titre", () => q("update public.notifications set title='x'"), "permission denied");
});

console.log("\nPhase 3 : import des données sportives");
const fx = (id, home, away, kickoff, status = "scheduled", hs = null, as_ = null) => ({
  external_id: String(id), competition_code: "eng-premier-league", season: "2026", round: "J12", kickoff_at: kickoff, status,
  home: { external_id: String(home), name: `Équipe ${home}`, short_name: `E${home}` }, away: { external_id: String(away), name: `Équipe ${away}`, short_name: `E${away}` },
  home_score: hs, away_score: as_, venue: "Stade test",
});
const day = (d, h = 15) => new Date(Date.UTC(2026, 9, d, h)).toISOString();
// Historique : 6 matchs terminés pour les équipes 1 et 2, dont 1 confrontation directe
const history = [fx(9001, 1, 3, day(1), "finished", 2, 0), fx(9002, 4, 1, day(4), "finished", 1, 1), fx(9003, 1, 5, day(8), "finished", 3, 1),
  fx(9004, 6, 1, day(11), "finished", 0, 2), fx(9005, 1, 2, day(15), "finished", 1, 0), fx(9006, 2, 3, day(1), "finished", 2, 2),
  fx(9007, 4, 2, day(4), "finished", 0, 1), fx(9008, 2, 5, day(8), "finished", 1, 1), fx(9009, 6, 2, day(11), "finished", 1, 3),
  fx(9010, 2, 4, day(18), "finished", 2, 0), fx(9011, 1, 4, day(20), "finished", 2, 1), fx(9012, 3, 2, day(22), "finished", 0, 1)];
const r1 = (await q("select public.ingest_fixtures('api-football', $1::jsonb) r", [JSON.stringify(history)])).rows[0].r;
ok("12 matchs historiques importés", r1.inserted === 12 && r1.skipped.length === 0, JSON.stringify(r1));
ok("6 équipes créées sans doublon", (await q("select count(*)::int n from public.teams where provider_refs ? 'api-football'")).rows[0].n === 6);
const future = new Date(Date.now() + 86400000).toISOString();
const r2 = (await q("select public.ingest_fixtures('api-football', $1::jsonb) r", [JSON.stringify([fx(9100, 1, 2, future), fx(9101, 7, 7, future), { ...fx(9102, 1, 3, future), competition_code: "inconnue" }])])).rows[0].r;
ok("match à venir importé, cas invalides ignorés avec motif", r2.inserted === 1 && r2.skipped.length === 2, JSON.stringify(r2));
const m = (await q("select id, data_quality from public.matches where provider_refs->>'api-football' = '9100'")).rows[0];
ok("qualité : forme, confrontations, domicile/extérieur détectées", ["forme", "confrontations", "domicile_exterieur"].every((k) => m.data_quality.available.includes(k)), JSON.stringify(m.data_quality));
ok("qualité : cotes et compositions absentes", m.data_quality.missing.includes("cotes") && m.data_quality.missing.includes("compositions"));
ok("qualité : score cohérent (15+10+12 = 37)", m.data_quality.score === 37, String(m.data_quality.score));
const r3 = (await q("select public.ingest_fixtures('api-football', $1::jsonb) r", [JSON.stringify([fx(9100, 1, 2, future, "live", 1, 0)])])).rows[0].r;
ok("réimport : mise à jour sans doublon", r3.updated === 1 && r3.inserted === 0);
ok("score et statut mis à jour", (await q("select status, home_score from public.matches where id=$1", [m.id])).rows[0].home_score === 1);

const standingsRows = [1, 2, 3, 4].map((t, i) => ({ team: { external_id: String(t), name: `Équipe ${t}` }, position: i + 1, played: 12, won: 8 - i, drawn: 2, lost: 2 + i, goals_for: 20, goals_against: 10, points: 26 - 3 * i, form: "WWDLW" }));
ok("classement importé", (await q("select public.ingest_standings('api-football','eng-premier-league','2026',$1::jsonb) n", [JSON.stringify(standingsRows)])).rows[0].n === 4);
await q("select public.ingest_fixtures('api-football', $1::jsonb)", [JSON.stringify([fx(9100, 1, 2, future)])]);
ok("qualité : classement détecté", (await q("select data_quality from public.matches where id=$1", [m.id])).rows[0].data_quality.available.includes("classement"));

const odds = [{ match_id: m.id, market: "FT_1X2", selection: "home", bookmaker: "bk1", odds: 2.1, observed_at: new Date().toISOString() },
  { match_id: m.id, market: "FT_1X2", selection: "home", bookmaker: "bk1", odds: 2.0, observed_at: new Date().toISOString() },
  { match_id: m.id, market: "MARCHE_INCONNU", selection: "x", bookmaker: "bk1", odds: 3, observed_at: new Date().toISOString() }];
ok("cotes importées (marché inconnu ignoré)", (await q("select public.ingest_odds('the-odds-api',$1::jsonb) n", [JSON.stringify(odds)])).rows[0].n === 2);
const op = (await q("select odds, is_opening from public.odds_snapshots where match_id=$1 order by id", [m.id])).rows;
ok("seule la première cote est marquée « ouverture »", op[0].is_opening === true && op[1].is_opening === false);
ok("qualité : cotes détectées", (await q("select data_quality from public.matches where id=$1", [m.id])).rows[0].data_quality.available.includes("cotes"));

await as(A, async () => {
  await expectError("utilisateur : ingest_fixtures interdit", () => q("select public.ingest_fixtures('api-football','[]')"), "permission denied");
  await expectError("utilisateur : refresh_data_quality interdit", () => q("select public.refresh_data_quality('{}')"), "permission denied");
  await expectError("non-admin : activer un fournisseur interdit", () => q("select public.admin_set_active_sports_provider('api-football')"), "administrateurs");
  ok("utilisateur lit les classements", (await q("select count(*)::int n from public.standings")).rows[0].n === 4);
  ok("utilisateur ne lit pas les correspondances", (await q("select count(*)::int n from public.external_refs")).rows[0].n === 0);
});
await as(null, async () => ok("visiteur lit les classements", (await q("select count(*)::int n from public.standings")).rows[0].n === 4));
await q("insert into public.user_roles (user_id, role) values ($1, 'admin')", [A]);
await as(A, async () => {
  await q("select public.admin_set_active_sports_provider('api-football')");
  await q("select public.admin_set_active_sports_provider('football-data')");
  const en = (await q("select id from public.provider_status where kind='sports_data' and enabled")).rows.map((r) => r.id);
  ok("un seul fournisseur sportif actif", en.length === 1 && en[0] === "football-data", JSON.stringify(en));
  const c = (await q("select id from public.competitions where code='civ-ligue-1'")).rows[0].id;
  await q("select public.admin_set_competition_ref($1,'api-football','386')", [c]);
  ok("correspondance de compétition enregistrée", (await q("select provider_refs from public.competitions where id=$1", [c])).rows[0].provider_refs["api-football"] === "386");
  await q("select public.admin_set_competition_ref($1,'api-football','')", [c]);
  ok("correspondance supprimée si vide", !("api-football" in (await q("select provider_refs from public.competitions where id=$1", [c])).rows[0].provider_refs));
  ok("admin lit les correspondances", (await q("select count(*)::int n from public.external_refs")).rows[0].n > 0);
  ok("actions journalisées", (await q("select count(*)::int n from public.audit_logs where action like 'provider%' or action like 'competition%'")).rows[0].n >= 4);
});
await expectError("deux fournisseurs sportifs actifs refusés (index)", () => q("update public.provider_status set enabled=true where kind='sports_data'"), "provider_one_enabled_sports_data");
await q("delete from public.user_roles where user_id=$1", [A]);

console.log("\nPhase 4 : moteur statistique");
const td = (await q("select public.engine_training_data('eng-premier-league') d")).rows[0].d;
ok("données d'entraînement : 12 matchs terminés", td.history.length === 12, String(td.history.length));
ok("historique au format compact [id, ms, dom, ext, bd, be]", td.history[0].length === 6 && typeof td.history[0][1] === "number");
ok("rencontre à venir avec noms et qualité", td.fixtures.length === 1 && td.fixtures[0].id === m.id && td.fixtures[0].home_name === "Équipe 1" && td.fixtures[0].data_quality > 0);
ok("une seule cote retenue par bookmaker et sélection", td.odds.length === 1 && td.odds[0].bookmaker === "bk1", JSON.stringify(td.odds));
ok("registre des modèles et paramètres transmis", td.models.length === 6 && td.settings.simulations === 10000);
await expectError("compétition inconnue refusée", () => q("select public.engine_training_data('inconnue')"), "inconnue");

const runBody = (status = "success", kept = 12) => JSON.stringify({ engineVersion: "gs-engine-test", status, settings: {}, quality: { kept }, validation: { passed: true }, timings: { total: 321 }, fixturesTotal: 1, fixturesPublished: status === "success" ? 1 : 0 });
const output = (home, extra = {}) => ({
  match_id: m.id, status: "published", probabilities: { home, draw: 0.27, away: 0.73 - home }, uncertainty_level: "modérée", data_quality: 40,
  payload: { uncertainty: { reasons: ["Historique limité"] } },
  model_estimates: [{ model: "dixon-coles", market: "FT_1X2", selection: "home", probability: home }, { model: "ensemble", market: "FT_1X2", selection: "home", probability: home }],
  predictions: [["FT_1X2", "home", home], ["FT_1X2", "draw", 0.27], ["FT_1X2", "away", 0.73 - home], ["OU_2.5", "over", 0.55], ["OU_2.5", "under", 0.45]]
    .map(([market, selection, probability]) => ({ market, selection, probability, odds_observed: market === "FT_1X2" && selection === "home" ? 2.0 : null, bookmaker: "bk1", market_probability: null, expected_value: market === "FT_1X2" && selection === "home" ? home * 2 - 1 : null })),
  consensus: { source: "germysoft-stats" }, inputs_snapshot: { historyMatches: 12 }, ...extra,
});
const ingest = (outputs, status = "success", kept = 12, trigger = "cron") => q("select public.ingest_engine_run('eng-premier-league', $1, null, $2::jsonb, $3::jsonb) r", [trigger, runBody(status, kept), JSON.stringify(outputs)]);
const g1 = (await ingest([output(0.46)])).rows[0].r;
ok("exécution enregistrée : 1 sortie publiée, 5 prédictions", g1.published === 1 && g1.predictions === 5, JSON.stringify(g1));
ok("prédiction avec cote et espérance", (await q("select odds_observed, expected_value, models_used from public.predictions where match_id=$1 and market='FT_1X2' and selection='home'", [m.id])).rows[0].models_used[0] === "germysoft-stats");
ok("estimations des sous-modèles enregistrées", (await q("select count(*)::int n from public.model_estimates where match_id=$1 and source='germysoft-stats'", [m.id])).rows[0].n === 2);
ok("analyse terminée rattachée", (await q("select a.status from public.analysis_runs a join public.engine_outputs e on e.analysis_run_id = a.id where e.match_id=$1", [m.id])).rows[0].status === "done");
const ps = (await q("select state, last_checked_at, message from public.provider_status where id='germysoft-stats'")).rows[0];
ok("moteur « connecté » après une exécution réelle", ps.state === "connected" && ps.last_checked_at && ps.message.includes("1/1"), JSON.stringify(ps));

const g2 = (await ingest([output(0.47)])).rows[0].r;
ok("probabilités quasi identiques : aucune nouvelle prédiction", g2.published === 1 && g2.predictions === 0, JSON.stringify(g2));
ok("la sortie est tout de même historisée", (await q("select count(*)::int n from public.engine_outputs where match_id=$1", [m.id])).rows[0].n === 2);
ok("vue : une seule dernière sortie par rencontre", (await q("select count(*)::int n from public.latest_engine_outputs where match_id=$1", [m.id])).rows[0].n === 1);
const g3 = (await ingest([output(0.52)])).rows[0].r;
ok("variation ≥ 2 points : nouveau jeu de prédictions", g3.predictions === 5, JSON.stringify(g3));

const g4 = (await ingest([{ ...output(0.5), match_id: "00000000-0000-0000-0000-0000000000f1" }])).rows[0].r;
ok("rencontre d'une autre compétition ignorée", g4.skipped === 1 && g4.outputs === 0, JSON.stringify(g4));
const g5 = (await ingest([{ match_id: m.id, status: "insufficient_data", reason: "Historique insuffisant pour Équipe 2", probabilities: null, payload: {}, predictions: [{ market: "FT_1X2", selection: "home", probability: 0.9 }] }], "partial")).rows[0].r;
ok("rencontre non publiée : aucune prédiction", g5.outputs === 1 && g5.published === 0 && g5.predictions === 0, JSON.stringify(g5));
ok("analyse partielle avec motif", (await q("select status, error from public.analysis_runs order by created_at desc, id limit 50")).rows.some((r) => r.status === "partial" && r.error.includes("Équipe 2")));
await expectError("sortie publiée sans probabilités refusée", () => q("insert into public.engine_outputs (match_id, engine_run_id, engine_version, status) select $1, id, 'x', 'published' from public.engine_runs limit 1", [m.id]), "engine_outputs_published_has_probabilities");
await expectError("statut d'exécution invalide refusé", () => q("select public.ingest_engine_run('eng-premier-league','cron',null,'{\"status\":\"bidon\"}','[]')"), "invalide");
await ingest([], "skipped", 0);
ok("exécution sans données : statut inchangé", (await q("select state from public.provider_status where id='germysoft-stats'")).rows[0].state === "connected");
await ingest([], "failed", 0);
ok("échec : moteur en erreur", (await q("select state from public.provider_status where id='germysoft-stats'")).rows[0].state === "error");

await as(A, async () => {
  ok("utilisateur lit les sorties du moteur", (await q("select count(*)::int n from public.engine_outputs")).rows[0].n >= 4);
  ok("utilisateur lit les exécutions et le registre", (await q("select count(*)::int n from public.engine_runs")).rows[0].n >= 6 && (await q("select count(*)::int n from public.engine_models")).rows[0].n === 6);
  await expectError("utilisateur : ingest_engine_run interdit", () => q("select public.ingest_engine_run('eng-premier-league','cron',null,'{}','[]')"), "permission denied");
  await expectError("utilisateur : engine_training_data interdit", () => q("select public.engine_training_data('eng-premier-league')"), "permission denied");
  await expectError("utilisateur : écriture des sorties interdite", () => q("delete from public.engine_outputs"), "permission denied");
  await expectError("non-admin : paramètres du moteur interdits", () => q(`select public.admin_set_engine_settings('{"simulations":50000}')`), "administrateurs");
  await expectError("non-admin : registre des modèles interdit", () => q("select public.admin_set_engine_model('poisson', false)"), "administrateurs");
});
await as(null, async () => {
  await expectError("visiteur : sorties du moteur inaccessibles", () => q("select * from public.engine_outputs"), "permission denied");
  await expectError("visiteur : vue inaccessible", () => q("select * from public.latest_engine_outputs"), "permission denied");
});
await q("insert into public.user_roles (user_id, role) values ($1, 'admin')", [A]);
await as(A, async () => {
  const st2 = (await q(`select public.admin_set_engine_settings('{"simulations":50000,"halfLifeDays":240}') s`)).rows[0].s;
  ok("admin : 50 000 simulations, autres paramètres conservés", st2.simulations === 50000 && st2.halfLifeDays === 240 && st2.horizonDays === 4, JSON.stringify(st2));
  await expectError("nombre de simulations hors liste refusé", () => q(`select public.admin_set_engine_settings('{"simulations":12345}')`), "10 000");
  await expectError("paramètre inconnu refusé", () => q(`select public.admin_set_engine_settings('{"api_key":"x"}')`), "inconnu");
  await expectError("demi-vie hors bornes refusée", () => q(`select public.admin_set_engine_settings('{"halfLifeDays":5}')`), "Demi-vie");
  await expectError("calibration non désactivable", () => q("select public.admin_set_engine_model('calibration', false)"), "ne peut pas");
  for (const id of ["poisson", "dixon-coles", "elo-logistic"]) await q("select public.admin_set_engine_model($1, false)", [id]);
  await expectError("dernier modèle actif protégé", () => q("select public.admin_set_engine_model('gradient-boosting', false)"), "au moins un");
  for (const id of ["poisson", "dixon-coles", "elo-logistic"]) await q("select public.admin_set_engine_model($1, true)", [id]);
  ok("actions du moteur journalisées", (await q("select count(*)::int n from public.audit_logs where action like 'engine.%'")).rows[0].n === 7);
});
await q("delete from public.user_roles where user_id=$1", [A]);

console.log("\nSecret des tâches planifiées");
const secret = (await q("select value from private.app_secrets where name='cron_secret'")).rows[0].value;
ok("secret généré (64 caractères hexadécimaux)", /^[0-9a-f]{64}$/.test(secret));
ok("bon secret accepté", (await q("select public.verify_cron_secret($1) v", [secret])).rows[0].v === true);
ok("mauvais secret refusé", (await q("select public.verify_cron_secret($1) v", ["x".repeat(64)])).rows[0].v === false);
ok("secret vide refusé", (await q("select public.verify_cron_secret('') v")).rows[0].v === false);
await as(A, async () => {
  await expectError("utilisateur : verify_cron_secret interdit", () => q("select public.verify_cron_secret('x')"), "permission denied");
  await expectError("utilisateur : lecture des secrets interdite", () => q("select * from private.app_secrets"), "permission denied");
});

console.log(`\n${pass} réussis, ${fail} échoués`);
process.exit(fail ? 1 : 0);
