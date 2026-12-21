import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";

const MIG = new URL("../migrations", import.meta.url).pathname;
const db = new PGlite();
let pass = 0,
  fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) {
    pass++;
    console.log("  ✓", name);
  } else {
    fail++;
    console.log("  ✗", name, extra);
  }
};
const q = (sql, params) => db.query(sql, params);
async function expectError(name, fn, match) {
  try {
    await fn();
    ok(name, false, "(aucune erreur levée)");
  } catch (e) {
    ok(name, !match || new RegExp(match, "i").test(e.message), `(message: ${e.message})`);
  }
}
async function as(uid, fn) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid ?? ""}', false);`);
  await db.exec(uid ? "set role authenticated" : "set role anon");
  try {
    return await fn();
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}

// ── Simulation minimale de Supabase ─────────────────────────────────
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}', created_at timestamptz default now(), last_sign_in_at timestamptz, banned_until timestamptz);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated, service_role;
  -- Droits par défaut de Supabase (que les migrations doivent restreindre)
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`);

for (const f of fs.readdirSync(MIG).sort()) {
  if (fs.readFileSync(`${MIG}/${f}`, "utf8").includes("@requires-supabase-extensions")) {
    console.log("migration ignorée (extensions Supabase) :", f);
    continue;
  }
  try {
    await db.exec(fs.readFileSync(`${MIG}/${f}`, "utf8"));
    console.log("migration OK :", f);
  } catch (e) {
    console.log("MIGRATION ÉCHOUÉE :", f, "\n", e.message);
    process.exit(1);
  }
}
await db.exec("grant all on all tables in schema public to service_role;");

console.log("\nInscription");
const A = (
  await q(
    `insert into auth.users (email, raw_user_meta_data) values ('a@test.ci', '{"full_name":"Awa","age_confirmed":"true","terms_accepted":"true"}') returning id`,
  )
).rows[0].id;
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
  ok(
    "A ne peut pas modifier le profil de B",
    (await q("update public.profiles set display_name='x' where id=$1 returning id", [B])).rows.length === 0,
  );
  await expectError(
    "A ne peut pas modifier son e-mail de profil",
    () => q("update public.profiles set email='x@y.z' where id=$1", [A]),
    "permission denied",
  );
  await expectError(
    "A ne peut pas modifier created_at",
    () => q("update public.profiles set created_at=now() where id=$1", [A]),
    "permission denied",
  );
  await expectError(
    "A ne peut pas s'attribuer le rôle admin",
    () => q("insert into public.user_roles (user_id, role) values ($1,'admin')", [A]),
    "permission denied",
  );
  await expectError(
    "A ne peut pas modifier son abonnement",
    () => q("update public.subscriptions set plan_id='expert' where user_id=$1", [A]),
    "permission denied",
  );
  await expectError("A ne peut pas appeler admin_set_plan", () => q("select public.admin_set_plan($1,'expert')", [A]), "administrateurs");
  await expectError("A ne peut pas appeler private._has_role", () => q("select private._has_role($1,'admin')", [B]), "permission denied");
  await expectError("A ne peut pas appeler private._plan_of", () => q("select private._plan_of($1)", [B]), "permission denied");
  const acc = (await q("select public.get_my_account() as a")).rows[0].a;
  ok("get_my_account : offre Free", acc.plan.id === "free" && acc.staff_roles.length === 0);
  ok("A ne lit pas le journal d'audit", (await q("select * from public.audit_logs")).rows.length === 0);
  await expectError(
    "A ne peut pas modifier les offres",
    () => q("update public.plans set name='x' where id='free' returning id"),
    "permission denied",
  );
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
  ok(
    "admin attribue Premium à B",
    (await q("select plan_id from public.subscriptions where user_id=$1 and status='active'", [B])).rows[0].plan_id === "premium",
  );
  ok(
    "action journalisée",
    (await q("select action from public.audit_logs")).rows.some((r) => r.action === "subscription.set"),
  );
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
  await expectError(
    "11e favori refusé",
    () => q("insert into public.favorites (user_id, entity_type, entity_id) values ($1,'team','t10')", [A]),
    "Limite de 10",
  );
  await expectError(
    "favori au nom d'un autre refusé",
    () => q("insert into public.favorites (user_id, entity_type, entity_id) values ($1,'team','x')", [B]),
    "row-level security",
  );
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
const ins = (m) =>
  q(
    `insert into public.predictions (match_id, market, selection, probability, models_used, engine_version) values ($1,'FT_1X2','home',0.52,'{germysoft-stats}','test') returning id`,
    [m],
  );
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
  await expectError(
    "utilisateur ne peut pas créer de prédiction",
    () =>
      q(
        `insert into public.predictions (match_id, market, selection, probability, models_used, engine_version) values ('00000000-0000-0000-0000-0000000000f1','FT_1X2','home',0.9,'{x}','x')`,
      ),
    "permission denied",
  );
});

console.log("\nDétail IA réservé aux offres Starter+");
const run = (await q(`insert into public.analysis_runs (match_id, status) values ('00000000-0000-0000-0000-0000000000f1','done') returning id`))
  .rows[0].id;
await q(
  `insert into public.model_estimates (analysis_run_id, match_id, source, model, market, selection, probability) values ($1,'00000000-0000-0000-0000-0000000000f1','anthropic','test','FT_1X2','home',0.5)`,
  [run],
);
await as(A, async () => ok("Free : aucune estimation IA visible", (await q("select * from public.model_estimates")).rows.length === 0));
await as(B, async () => ok("Premium : estimation IA visible", (await q("select * from public.model_estimates")).rows.length === 1));

console.log("\nJeu responsable");
await as(A, async () => {
  ok(
    "A s'auto-exclut 30 jours",
    (await q("update public.responsible_gaming set self_excluded_until = now() + interval '30 days' where user_id=$1 returning user_id", [A])).rows
      .length === 1,
  );
  await expectError(
    "levée de l'auto-exclusion refusée",
    () => q("update public.responsible_gaming set self_excluded_until = null where user_id=$1", [A]),
    "ne peut pas être levée",
  );
  await expectError(
    "raccourcissement refusé",
    () => q("update public.responsible_gaming set self_excluded_until = now() + interval '1 day' where user_id=$1", [A]),
    "ne peut pas être levée",
  );
  ok(
    "prolongation acceptée",
    (await q("update public.responsible_gaming set self_excluded_until = now() + interval '60 days' where user_id=$1 returning user_id", [A])).rows
      .length === 1,
  );
  const r = (await q("select public.consume_quota('combinations_per_day') r")).rows[0].r;
  ok("quota refusé pendant l'auto-exclusion", r.allowed === false && r.reason === "self_excluded");
});

console.log("\nFournisseurs");
await expectError(
  "« connecté » sans test horodaté refusé",
  () => q("update public.provider_status set state='connected' where id='openai'"),
  "provider_connected_requires_check",
);
await expectError(
  "clé secrète dans settings refusée",
  () => q(`update public.provider_status set settings='{"api_key":"sk-xxx"}' where id='openai'`),
  "provider_no_secret_in_settings",
);
ok(
  "« connecté » avec test horodaté accepté",
  (await q("update public.provider_status set state='connected', last_checked_at=now() where id='openai' returning id")).rows.length === 1,
);
await as(A, async () => {
  ok("utilisateur lit les statuts (dont l'envoi d'e-mails et le paiement)", (await q("select id from public.provider_status")).rows.length === 11);
  ok(
    "utilisateur ne modifie pas les statuts",
    (await q("update public.provider_status set enabled=true where id='openai' returning id")).rows.length === 0,
  );
  await expectError(
    "utilisateur ne peut pas forcer l'état",
    () => q("update public.provider_status set state='connected' where id='openai'"),
    "permission denied",
  );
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
  external_id: String(id),
  competition_code: "eng-premier-league",
  season: "2026",
  round: "J12",
  kickoff_at: kickoff,
  status,
  home: { external_id: String(home), name: `Équipe ${home}`, short_name: `E${home}` },
  away: { external_id: String(away), name: `Équipe ${away}`, short_name: `E${away}` },
  home_score: hs,
  away_score: as_,
  venue: "Stade test",
});
const day = (d, h = 15) => new Date(Date.UTC(2026, 9, d, h)).toISOString();
// Historique : 6 matchs terminés pour les équipes 1 et 2, dont 1 confrontation directe
const history = [
  fx(9001, 1, 3, day(1), "finished", 2, 0),
  fx(9002, 4, 1, day(4), "finished", 1, 1),
  fx(9003, 1, 5, day(8), "finished", 3, 1),
  fx(9004, 6, 1, day(11), "finished", 0, 2),
  fx(9005, 1, 2, day(15), "finished", 1, 0),
  fx(9006, 2, 3, day(1), "finished", 2, 2),
  fx(9007, 4, 2, day(4), "finished", 0, 1),
  fx(9008, 2, 5, day(8), "finished", 1, 1),
  fx(9009, 6, 2, day(11), "finished", 1, 3),
  fx(9010, 2, 4, day(18), "finished", 2, 0),
  fx(9011, 1, 4, day(20), "finished", 2, 1),
  fx(9012, 3, 2, day(22), "finished", 0, 1),
];
const r1 = (await q("select public.ingest_fixtures('api-football', $1::jsonb) r", [JSON.stringify(history)])).rows[0].r;
ok("12 matchs historiques importés", r1.inserted === 12 && r1.skipped.length === 0, JSON.stringify(r1));
ok("6 équipes créées sans doublon", (await q("select count(*)::int n from public.teams where provider_refs ? 'api-football'")).rows[0].n === 6);
const future = new Date(Date.now() + 86400000).toISOString();
const r2 = (
  await q("select public.ingest_fixtures('api-football', $1::jsonb) r", [
    JSON.stringify([fx(9100, 1, 2, future), fx(9101, 7, 7, future), { ...fx(9102, 1, 3, future), competition_code: "inconnue" }]),
  ])
).rows[0].r;
ok("match à venir importé, cas invalides ignorés avec motif", r2.inserted === 1 && r2.skipped.length === 2, JSON.stringify(r2));
const m = (await q("select id, data_quality from public.matches where provider_refs->>'api-football' = '9100'")).rows[0];
ok(
  "qualité : forme, confrontations, domicile/extérieur détectées",
  ["forme", "confrontations", "domicile_exterieur"].every((k) => m.data_quality.available.includes(k)),
  JSON.stringify(m.data_quality),
);
ok("qualité : cotes et compositions absentes", m.data_quality.missing.includes("cotes") && m.data_quality.missing.includes("compositions"));
ok("qualité : score cohérent (15+10+12 = 37)", m.data_quality.score === 37, String(m.data_quality.score));
const r3 = (await q("select public.ingest_fixtures('api-football', $1::jsonb) r", [JSON.stringify([fx(9100, 1, 2, future, "live", 1, 0)])])).rows[0]
  .r;
ok("réimport : mise à jour sans doublon", r3.updated === 1 && r3.inserted === 0);
ok("score et statut mis à jour", (await q("select status, home_score from public.matches where id=$1", [m.id])).rows[0].home_score === 1);

const standingsRows = [1, 2, 3, 4].map((t, i) => ({
  team: { external_id: String(t), name: `Équipe ${t}` },
  position: i + 1,
  played: 12,
  won: 8 - i,
  drawn: 2,
  lost: 2 + i,
  goals_for: 20,
  goals_against: 10,
  points: 26 - 3 * i,
  form: "WWDLW",
}));
ok(
  "classement importé",
  (await q("select public.ingest_standings('api-football','eng-premier-league','2026',$1::jsonb) n", [JSON.stringify(standingsRows)])).rows[0].n ===
    4,
);
await q("select public.ingest_fixtures('api-football', $1::jsonb)", [JSON.stringify([fx(9100, 1, 2, future)])]);
ok(
  "qualité : classement détecté",
  (await q("select data_quality from public.matches where id=$1", [m.id])).rows[0].data_quality.available.includes("classement"),
);

const odds = [
  { match_id: m.id, market: "FT_1X2", selection: "home", bookmaker: "bk1", odds: 2.1, observed_at: new Date().toISOString() },
  { match_id: m.id, market: "FT_1X2", selection: "home", bookmaker: "bk1", odds: 2.0, observed_at: new Date().toISOString() },
  { match_id: m.id, market: "MARCHE_INCONNU", selection: "x", bookmaker: "bk1", odds: 3, observed_at: new Date().toISOString() },
];
ok(
  "cotes importées (marché inconnu ignoré)",
  (await q("select public.ingest_odds('the-odds-api',$1::jsonb) n", [JSON.stringify(odds)])).rows[0].n === 2,
);
const op = (await q("select odds, is_opening from public.odds_snapshots where match_id=$1 order by id", [m.id])).rows;
ok("seule la première cote est marquée « ouverture »", op[0].is_opening === true && op[1].is_opening === false);
ok(
  "qualité : cotes détectées",
  (await q("select data_quality from public.matches where id=$1", [m.id])).rows[0].data_quality.available.includes("cotes"),
);

await as(A, async () => {
  await expectError("utilisateur : ingest_fixtures interdit", () => q("select public.ingest_fixtures('api-football','[]')"), "permission denied");
  await expectError("utilisateur : refresh_data_quality interdit", () => q("select public.refresh_data_quality('{}')"), "permission denied");
  await expectError(
    "non-admin : activer un fournisseur interdit",
    () => q("select public.admin_set_active_sports_provider('api-football')"),
    "administrateurs",
  );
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
  ok(
    "correspondance de compétition enregistrée",
    (await q("select provider_refs from public.competitions where id=$1", [c])).rows[0].provider_refs["api-football"] === "386",
  );
  await q("select public.admin_set_competition_ref($1,'api-football','')", [c]);
  ok(
    "correspondance supprimée si vide",
    !("api-football" in (await q("select provider_refs from public.competitions where id=$1", [c])).rows[0].provider_refs),
  );
  ok("admin lit les correspondances", (await q("select count(*)::int n from public.external_refs")).rows[0].n > 0);
  ok(
    "actions journalisées",
    (await q("select count(*)::int n from public.audit_logs where action like 'provider%' or action like 'competition%'")).rows[0].n >= 4,
  );
});
await expectError(
  "deux fournisseurs sportifs actifs refusés (index)",
  () => q("update public.provider_status set enabled=true where kind='sports_data'"),
  "provider_one_enabled_sports_data",
);
await q("delete from public.user_roles where user_id=$1", [A]);

console.log("\nPhase 4 : moteur statistique");
const td = (await q("select public.engine_training_data('eng-premier-league') d")).rows[0].d;
ok("données d'entraînement : 12 matchs terminés", td.history.length === 12, String(td.history.length));
ok("historique au format compact [id, ms, dom, ext, bd, be]", td.history[0].length === 6 && typeof td.history[0][1] === "number");
ok(
  "rencontre à venir avec noms et qualité",
  td.fixtures.length === 1 && td.fixtures[0].id === m.id && td.fixtures[0].home_name === "Équipe 1" && td.fixtures[0].data_quality > 0,
);
ok("une seule cote retenue par bookmaker et sélection", td.odds.length === 1 && td.odds[0].bookmaker === "bk1", JSON.stringify(td.odds));
ok("registre des modèles et paramètres transmis", td.models.length === 6 && td.settings.simulations === 10000);
await expectError("compétition inconnue refusée", () => q("select public.engine_training_data('inconnue')"), "inconnue");

const runBody = (status = "success", kept = 12) =>
  JSON.stringify({
    engineVersion: "gs-engine-test",
    status,
    settings: {},
    quality: { kept },
    validation: { passed: true },
    timings: { total: 321 },
    fixturesTotal: 1,
    fixturesPublished: status === "success" ? 1 : 0,
  });
const output = (home, extra = {}) => ({
  match_id: m.id,
  status: "published",
  probabilities: { home, draw: 0.27, away: 0.73 - home },
  uncertainty_level: "modérée",
  data_quality: 40,
  payload: { uncertainty: { reasons: ["Historique limité"] } },
  model_estimates: [
    { model: "dixon-coles", market: "FT_1X2", selection: "home", probability: home },
    { model: "ensemble", market: "FT_1X2", selection: "home", probability: home },
  ],
  predictions: [
    ["FT_1X2", "home", home],
    ["FT_1X2", "draw", 0.27],
    ["FT_1X2", "away", 0.73 - home],
    ["OU_2.5", "over", 0.55],
    ["OU_2.5", "under", 0.45],
  ].map(([market, selection, probability]) => ({
    market,
    selection,
    probability,
    odds_observed: market === "FT_1X2" && selection === "home" ? 2.0 : null,
    bookmaker: "bk1",
    market_probability: null,
    expected_value: market === "FT_1X2" && selection === "home" ? home * 2 - 1 : null,
  })),
  consensus: { source: "germysoft-stats" },
  inputs_snapshot: { historyMatches: 12 },
  ...extra,
});
const ingest = (outputs, status = "success", kept = 12, trigger = "cron") =>
  q("select public.ingest_engine_run('eng-premier-league', $1, null, $2::jsonb, $3::jsonb) r", [
    trigger,
    runBody(status, kept),
    JSON.stringify(outputs),
  ]);
const g1 = (await ingest([output(0.46)])).rows[0].r;
ok("exécution enregistrée : 1 sortie publiée, 5 prédictions", g1.published === 1 && g1.predictions === 5, JSON.stringify(g1));
ok(
  "prédiction avec cote et espérance",
  (
    await q("select odds_observed, expected_value, models_used from public.predictions where match_id=$1 and market='FT_1X2' and selection='home'", [
      m.id,
    ])
  ).rows[0].models_used[0] === "germysoft-stats",
);
ok(
  "estimations des sous-modèles enregistrées",
  (await q("select count(*)::int n from public.model_estimates where match_id=$1 and source='germysoft-stats'", [m.id])).rows[0].n === 2,
);
ok(
  "analyse terminée rattachée",
  (await q("select a.status from public.analysis_runs a join public.engine_outputs e on e.analysis_run_id = a.id where e.match_id=$1", [m.id]))
    .rows[0].status === "done",
);
const ps = (await q("select state, last_checked_at, message from public.provider_status where id='germysoft-stats'")).rows[0];
ok(
  "moteur « connecté » après une exécution réelle",
  ps.state === "connected" && ps.last_checked_at && ps.message.includes("1/1"),
  JSON.stringify(ps),
);

const g2 = (await ingest([output(0.47)])).rows[0].r;
ok("probabilités quasi identiques : aucune nouvelle prédiction", g2.published === 1 && g2.predictions === 0, JSON.stringify(g2));
ok("la sortie est tout de même historisée", (await q("select count(*)::int n from public.engine_outputs where match_id=$1", [m.id])).rows[0].n === 2);
ok(
  "vue : une seule dernière sortie par rencontre",
  (await q("select count(*)::int n from public.latest_engine_outputs where match_id=$1", [m.id])).rows[0].n === 1,
);
const g3 = (await ingest([output(0.52)])).rows[0].r;
ok("variation ≥ 2 points : nouveau jeu de prédictions", g3.predictions === 5, JSON.stringify(g3));

const g4 = (await ingest([{ ...output(0.5), match_id: "00000000-0000-0000-0000-0000000000f1" }])).rows[0].r;
ok("rencontre d'une autre compétition ignorée", g4.skipped === 1 && g4.outputs === 0, JSON.stringify(g4));
const g5 = (
  await ingest(
    [
      {
        match_id: m.id,
        status: "insufficient_data",
        reason: "Historique insuffisant pour Équipe 2",
        probabilities: null,
        payload: {},
        predictions: [{ market: "FT_1X2", selection: "home", probability: 0.9 }],
      },
    ],
    "partial",
  )
).rows[0].r;
ok("rencontre non publiée : aucune prédiction", g5.outputs === 1 && g5.published === 0 && g5.predictions === 0, JSON.stringify(g5));
ok(
  "analyse partielle avec motif",
  (await q("select status, error from public.analysis_runs order by created_at desc, id limit 50")).rows.some(
    (r) => r.status === "partial" && r.error.includes("Équipe 2"),
  ),
);
await expectError(
  "sortie publiée sans probabilités refusée",
  () =>
    q(
      "insert into public.engine_outputs (match_id, engine_run_id, engine_version, status) select $1, id, 'x', 'published' from public.engine_runs limit 1",
      [m.id],
    ),
  "engine_outputs_published_has_probabilities",
);
await expectError(
  "statut d'exécution invalide refusé",
  () => q("select public.ingest_engine_run('eng-premier-league','cron',null,'{\"status\":\"bidon\"}','[]')"),
  "invalide",
);
await ingest([], "skipped", 0);
ok(
  "exécution sans données : statut inchangé",
  (await q("select state from public.provider_status where id='germysoft-stats'")).rows[0].state === "connected",
);
await ingest([], "failed", 0);
ok("échec : moteur en erreur", (await q("select state from public.provider_status where id='germysoft-stats'")).rows[0].state === "error");

await as(A, async () => {
  ok("utilisateur lit les sorties du moteur", (await q("select count(*)::int n from public.engine_outputs")).rows[0].n >= 4);
  ok(
    "utilisateur lit les exécutions et le registre",
    (await q("select count(*)::int n from public.engine_runs")).rows[0].n >= 6 &&
      (await q("select count(*)::int n from public.engine_models")).rows[0].n === 6,
  );
  await expectError(
    "utilisateur : ingest_engine_run interdit",
    () => q("select public.ingest_engine_run('eng-premier-league','cron',null,'{}','[]')"),
    "permission denied",
  );
  await expectError(
    "utilisateur : engine_training_data interdit",
    () => q("select public.engine_training_data('eng-premier-league')"),
    "permission denied",
  );
  await expectError("utilisateur : écriture des sorties interdite", () => q("delete from public.engine_outputs"), "permission denied");
  await expectError(
    "non-admin : paramètres du moteur interdits",
    () => q(`select public.admin_set_engine_settings('{"simulations":50000}')`),
    "administrateurs",
  );
  await expectError(
    "non-admin : registre des modèles interdit",
    () => q("select public.admin_set_engine_model('poisson', false)"),
    "administrateurs",
  );
});
await as(null, async () => {
  await expectError("visiteur : sorties du moteur inaccessibles", () => q("select * from public.engine_outputs"), "permission denied");
  await expectError("visiteur : vue inaccessible", () => q("select * from public.latest_engine_outputs"), "permission denied");
});
await q("insert into public.user_roles (user_id, role) values ($1, 'admin')", [A]);
await as(A, async () => {
  const st2 = (await q(`select public.admin_set_engine_settings('{"simulations":50000,"halfLifeDays":240}') s`)).rows[0].s;
  ok(
    "admin : 50 000 simulations, autres paramètres conservés",
    st2.simulations === 50000 && st2.halfLifeDays === 240 && st2.horizonDays === 4,
    JSON.stringify(st2),
  );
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

console.log("\nPhase 5 : orchestrateur IA");
const S = (await q(`insert into auth.users (email, raw_user_meta_data) values ('s@test.ci', '{"age_confirmed":"true"}') returning id`)).rows[0].id;
const F = (await q(`insert into auth.users (email, raw_user_meta_data) values ('f@test.ci', '{"age_confirmed":"true"}') returning id`)).rows[0].id;
await q("update public.subscriptions set plan_id='starter' where user_id=$1", [S]);
await q(
  "insert into public.odds_snapshots (match_id, market, selection, bookmaker, odds, observed_at, source) values ($1,'FT_1X2','draw','bk1',3.4,now(),'test'),($1,'FT_1X2','away','bk1',3.9,now(),'test'),($1,'FT_1X2','home','bk2',2.05,now(),'test')",
  [m.id],
);
const ctx = (await q("select public.ai_match_context($1) c", [m.id])).rows[0].c;
ok(
  "contexte : rencontre, équipes et compétition",
  ctx.match.home_team === "Équipe 1" && ctx.match.away_team === "Équipe 2" && ctx.match.competition,
  JSON.stringify(ctx.match),
);
ok(
  "contexte : forme récente (5 derniers, V/N/D)",
  ctx.recent_form.home.length === 5 && ctx.recent_form.home.every((x) => ["V", "N", "D"].includes(x.result)),
  JSON.stringify(ctx.recent_form.home),
);
ok(
  "contexte : résultat calculé du point de vue de l'équipe",
  ctx.recent_form.home.find((x) => x.date === "2026-10-11").result === "V",
  JSON.stringify(ctx.recent_form.home),
);
ok("contexte : confrontation directe", ctx.head_to_head.length === 1 && ctx.head_to_head[0].score === "1-0", JSON.stringify(ctx.head_to_head));
ok("contexte : classement des deux équipes", ctx.standings.rows.length === 2 && ctx.standings.teams_in_table === 4, JSON.stringify(ctx.standings));
ok(
  "contexte : bilan à domicile / à l'extérieur",
  ctx.venue_record.home_team_at_home.matches >= 3 && ctx.venue_record.away_team_away.matches >= 2,
  JSON.stringify(ctx.venue_record),
);
ok(
  "contexte : dernière cote par bookmaker et sélection",
  ctx.odds_rows.length === 4 && ctx.odds_rows.filter((o) => o.bookmaker === "bk1" && o.selection === "home").length === 1,
  JSON.stringify(ctx.odds_rows),
);
ok("contexte : dernière sortie du moteur", ctx.engine && ctx.engine.status === "insufficient_data", JSON.stringify(ctx.engine));
ok("contexte : qualité des données transmise", Array.isArray(ctx.data_quality.missing));
ok("contexte : rencontre inconnue → null", (await q("select public.ai_match_context('00000000-0000-0000-0000-000000000000') c")).rows[0].c === null);

const begin = (uid, trigger = "user", force = false) =>
  q("select public.ai_begin_analysis($1, $2, $3, $4) r", [m.id, uid, trigger, force]).then((r) => r.rows[0].r);
const bF = await begin(F);
ok("Free : analyse IA refusée (quota 0)", bF.ok === false && bF.reason === "quota_exceeded" && bF.quota.limit === 0, JSON.stringify(bF));
const bA = await begin(A);
ok("auto-exclusion : analyse IA refusée", bA.ok === false && bA.reason === "self_excluded", JSON.stringify(bA));
const b1 = await begin(S);
ok("Starter : analyse réservée, quota consommé", b1.ok === true && b1.quota.used === 1 && b1.quota.limit === 5, JSON.stringify(b1));
const bDup = await begin(S);
ok("analyse déjà en cours : pas de second démarrage ni de quota", bDup.ok === false && bDup.reason === "running", JSON.stringify(bDup));
ok(
  "quota inchangé par le refus",
  (await q("select used from public.usage_counters where user_id=$1 and metric='ai_analyses_per_day'", [S])).rows[0].used === 1,
);

const analysis = {
  probabilities: { home: 0.45, draw: 0.28, away: 0.27 },
  over25: 0.52,
  bttsYes: null,
  confidence: "medium",
  keyFactors: ["Forme"],
  risks: ["Compositions inconnues"],
  dataUsed: ["standings"],
  missingData: ["Blessures"],
  summary: "Synthèse de test suffisamment longue.",
};
const outputs = [
  {
    provider: "openai",
    model: "gpt-6.1-terra",
    status: "success",
    analysis,
    warnings: [],
    latency_ms: 4200,
    attempts: 1,
    input_tokens: 1500,
    output_tokens: 300,
    cost_usd: 0.003,
  },
  {
    provider: "anthropic",
    model: "claude-sonnet-5-5",
    status: "error",
    error: "Service momentanément indisponible.",
    error_detail: "Claude : service indisponible (HTTP 529).",
    error_kind: "unavailable",
    latency_ms: 900,
    attempts: 2,
  },
  {
    provider: "deepseek",
    model: "deepseek-flash",
    status: "error",
    error: "Réponse non conforme.",
    error_detail: "DeepSeek : réponse vide.",
    error_kind: "invalid_output",
    latency_ms: 1200,
    attempts: 2,
  },
];
const calls = [
  {
    provider: "openai",
    model: "gpt-6.1-terra",
    attempt: 1,
    status: "success",
    http_status: 200,
    latency_ms: 4200,
    input_tokens: 1500,
    output_tokens: 300,
    cost_usd: 0.003,
  },
  {
    provider: "anthropic",
    model: "claude-sonnet-5-5",
    attempt: 1,
    status: "error",
    error_kind: "unavailable",
    http_status: 529,
    latency_ms: 400,
    error: "Claude : service indisponible (HTTP 529).",
  },
];
await q("update public.provider_status set state='missing_config', last_checked_at=null where kind='ai'");
const fin = (
  await q("select public.ai_finish_analysis($1, 'gs-ai-prompt-test', $2::jsonb, $3::jsonb) r", [
    b1.analysis_run_id,
    JSON.stringify(outputs),
    JSON.stringify(calls),
  ])
).rows[0].r;
ok(
  "analyse partielle enregistrée (1 IA sur 3)",
  fin.status === "partial" && fin.successes === 1 && fin.quota_refunded === false,
  JSON.stringify(fin),
);
ok(
  "estimations : 1X2 + plus/moins 2,5 (BTTS null ignoré)",
  (await q("select count(*)::int n from public.model_estimates where analysis_run_id=$1 and source='openai'", [b1.analysis_run_id])).rows[0].n === 5,
);
ok(
  "moins de 2,5 buts = complément exact",
  Number(
    (
      await q("select probability from public.model_estimates where analysis_run_id=$1 and market='OU_2.5' and selection='under'", [
        b1.analysis_run_id,
      ])
    ).rows[0].probability,
  ) === 0.48,
);
const aiSt = Object.fromEntries((await q("select id, state, last_error from public.provider_status where kind='ai'")).rows.map((r) => [r.id, r]));
ok("OpenAI « connecté » après une réponse réelle", aiSt.openai.state === "connected" && aiSt.openai.last_error === null, JSON.stringify(aiSt.openai));
ok(
  "Claude « indisponible » après une panne de service",
  aiSt.anthropic.state === "unavailable" && aiSt.anthropic.last_error.includes("529"),
  JSON.stringify(aiSt.anthropic),
);
ok(
  "DeepSeek : sortie invalide sans changement d'état",
  aiSt.deepseek.state === "missing_config" && aiSt.deepseek.last_error.includes("vide"),
  JSON.stringify(aiSt.deepseek),
);
ok(
  "journal des appels enregistré",
  (await q("select count(*)::int n from public.ai_calls where analysis_run_id=$1 and trigger='user' and requested_by=$2", [b1.analysis_run_id, S]))
    .rows[0].n === 2,
);
await expectError("analyse déjà clôturée", () => q("select public.ai_finish_analysis($1, 'x', '[]', '[]')", [b1.analysis_run_id]), "clôturée");
const bCache = await begin(S);
ok(
  "analyse récente : cache, sans quota",
  bCache.ok === false && bCache.reason === "cached" && bCache.analysis_run_id === b1.analysis_run_id,
  JSON.stringify(bCache),
);

const b2 = await begin(S, "user", true);
ok("nouvelle analyse forcée : quota consommé", b2.ok === true && b2.quota.used === 2, JSON.stringify(b2));
const allFail = outputs.map((o) => ({ ...o, status: "error", analysis: undefined, error: "x", error_kind: "auth" }));
const fin2 = (await q("select public.ai_finish_analysis($1, 'gs-ai-prompt-test', $2::jsonb, '[]') r", [b2.analysis_run_id, JSON.stringify(allFail)]))
  .rows[0].r;
ok("aucune IA disponible : échec et quota rendu", fin2.status === "failed" && fin2.quota_refunded === true, JSON.stringify(fin2));
ok(
  "compteur revenu à 1",
  (await q("select used from public.usage_counters where user_id=$1 and metric='ai_analyses_per_day'", [S])).rows[0].used === 1,
);
ok(
  "clé refusée : fournisseurs en erreur",
  (await q("select count(*)::int n from public.provider_status where kind='ai' and state='error'")).rows[0].n === 3,
);

const b3 = await begin(null, "cron", true);
ok("tâche planifiée : sans quota", b3.ok === true && b3.quota === null, JSON.stringify(b3));
await q("update public.analysis_runs set started_at = now() - interval '11 minutes' where id=$1", [b3.analysis_run_id]);
const b4 = await begin(null, "cron", true);
ok(
  "analyse interrompue clôturée, nouvelle analyse possible",
  b4.ok === true && (await q("select status from public.analysis_runs where id=$1", [b3.analysis_run_id])).rows[0].status === "failed",
  JSON.stringify(b4),
);
const late = (await q("select id from public.matches where status='finished' limit 1")).rows[0].id;
ok("rencontre commencée : refus", (await q("select public.ai_begin_analysis($1, null, 'cron', true) r", [late])).rows[0].r.reason === "started");
await expectError("déclencheur invalide refusé", () => q("select public.ai_begin_analysis($1, null, 'bidon')", [m.id]), "invalide");

await q("select public.ai_record_health('deepseek', 'deepseek-flash', true, true, 310, 200, null, null, null, 'admin')");
ok(
  "test de connexion réussi : DeepSeek « connecté »",
  (await q("select state, message from public.provider_status where id='deepseek'")).rows[0].state === "connected",
);
await q("select public.ai_record_health('openai', 'gpt-inexistant', true, false, 280, 200, null, null, null, 'admin')");
const so = (await q("select state, last_error from public.provider_status where id='openai'")).rows[0];
ok("clé valide mais modèle absent : erreur explicite", so.state === "error" && so.last_error.includes("gpt-inexistant"), JSON.stringify(so));
await q(
  "select public.ai_record_health('anthropic', 'claude-sonnet-5-5', false, false, 0, null, 'missing_config', 'ANTHROPIC_API_KEY absente de Supabase Secrets.', null, 'cron')",
);
ok(
  "clé absente : « configuration manquante », sans appel journalisé",
  (await q("select state from public.provider_status where id='anthropic'")).rows[0].state === "missing_config" &&
    (await q("select count(*)::int n from public.ai_calls where job='health'")).rows[0].n === 2,
);

await as(S, async () => {
  ok("Starter : lit les sorties des IA", (await q("select count(*)::int n from public.ai_outputs")).rows[0].n >= 3);
  ok("Starter : ne lit pas le journal des appels", (await q("select count(*)::int n from public.ai_calls")).rows[0].n === 0);
  ok("Starter : lit les réglages globaux", (await q("select value from public.app_settings where key='ai'")).rows[0].value.cacheHours === 6);
  ok("analyses : colonnes publiques lisibles", (await q("select id, kind, status from public.analysis_runs where kind='ai'")).rows.length >= 4);
  await expectError("analyses : demandeur non exposé", () => q("select requested_by from public.analysis_runs"), "permission denied");
  await expectError(
    "utilisateur : ai_begin_analysis interdit",
    () => q("select public.ai_begin_analysis($1, $2, 'user')", [m.id, S]),
    "permission denied",
  );
  await expectError(
    "utilisateur : ai_finish_analysis interdit",
    () => q("select public.ai_finish_analysis($1, 'x', '[]', '[]')", [b4.analysis_run_id]),
    "permission denied",
  );
  await expectError("utilisateur : ai_match_context interdit", () => q("select public.ai_match_context($1)", [m.id]), "permission denied");
  await expectError(
    "utilisateur : ai_record_health interdit",
    () => q("select public.ai_record_health('openai','m',true,true,1,200,null,null,null,'admin')"),
    "permission denied",
  );
  await expectError("utilisateur : écriture des sorties interdite", () => q("delete from public.ai_outputs"), "permission denied");
  await expectError(
    "non-admin : réglages d'un fournisseur interdits",
    () => q(`select public.admin_set_ai_provider('openai','gpt-5','{}')`),
    "administrateurs",
  );
  await expectError(
    "non-admin : réglages globaux interdits",
    () => q(`select public.admin_set_ai_settings('{"autoAnalyze":true}')`),
    "administrateurs",
  );
  const used = (await q("select public.consume_quota('ai_analyses_per_day') r")).rows[0].r;
  ok("consume_quota (client) toujours fonctionnel", used.allowed === true && used.used === 2, JSON.stringify(used));
});
await as(F, async () => ok("Free : sorties des IA masquées", (await q("select count(*)::int n from public.ai_outputs")).rows[0].n === 0));
await as(
  null,
  async () => await expectError("visiteur : sorties des IA inaccessibles", () => q("select * from public.ai_outputs"), "permission denied"),
);

await q("insert into public.user_roles (user_id, role) values ($1, 'admin')", [A]);
await as(A, async () => {
  const p = (
    await q(
      `select public.admin_set_ai_provider('deepseek','deepseek-v4-pro','{"reasoning":"high","maxOutputTokens":3000,"priceInputPerM":0.5,"priceOutputPerM":null}') r`,
    )
  ).rows[0].r;
  ok(
    "admin : modèle et réglages enregistrés (fusion)",
    p.model === "deepseek-v4-pro" && p.settings.reasoning === "high" && p.settings.timeoutSeconds === 60 && p.settings.priceOutputPerM === null,
    JSON.stringify(p),
  );
  const sd = (await q("select state, message from public.provider_status where id='deepseek'")).rows[0];
  ok("modèle modifié : nouveau test exigé avant « connecté »", sd.state === "missing_config" && sd.message.includes("test"), JSON.stringify(sd));
  await expectError(
    "raisonnement invalide refusé",
    () => q(`select public.admin_set_ai_provider('anthropic','claude-sonnet-5-5','{"reasoning":"high"}')`),
    "raisonnement",
  );
  await expectError("modèle invalide refusé", () => q(`select public.admin_set_ai_provider('openai','gpt 5; drop','{}')`), "modèle");
  await expectError(
    "clé secrète dans les réglages refusée",
    () => q(`select public.admin_set_ai_provider('openai','gpt-5','{"api_key":"sk-x"}')`),
    "inconnu",
  );
  await expectError("tarif négatif refusé", () => q(`select public.admin_set_ai_provider('openai','gpt-5','{"priceInputPerM":-1}')`), "Tarif");
  await expectError("délai hors bornes refusé", () => q(`select public.admin_set_ai_provider('openai','gpt-5','{"timeoutSeconds":500}')`), "Délai");
  await expectError("fournisseur non IA refusé", () => q(`select public.admin_set_ai_provider('api-football','x1','{}')`), "inconnu");
  const g = (await q(`select public.admin_set_ai_settings('{"autoAnalyze":true,"autoMaxMatchesPerRun":3}') r`)).rows[0].r;
  ok(
    "admin : analyses automatiques activées, cache conservé",
    g.autoAnalyze === true && g.autoMaxMatchesPerRun === 3 && g.cacheHours === 6,
    JSON.stringify(g),
  );
  await expectError("réglage global inconnu refusé", () => q(`select public.admin_set_ai_settings('{"openai_key":"x"}')`), "inconnu");
  await expectError("cache hors bornes refusé", () => q(`select public.admin_set_ai_settings('{"cacheHours":100}')`), "cache");
  await expectError("booléen attendu", () => q(`select public.admin_set_ai_settings('{"autoAnalyze":"oui"}')`), "vrai ou faux");
  ok("admin : lit le journal des appels", (await q("select count(*)::int n from public.ai_calls")).rows[0].n >= 4);
  ok("réglages IA journalisés", (await q("select count(*)::int n from public.audit_logs where action like 'ai.%'")).rows[0].n === 2);
});
await q("delete from public.user_roles where user_id=$1", [A]);

console.log("\nPhase 6 : consensus");
// 1. Même méthode qu'en TypeScript : cas partagés (supabase/tests/consensus_vectors.json)
const VECTORS = JSON.parse(fs.readFileSync(new URL("./consensus_vectors.json", import.meta.url), "utf8"));
const DEFAULT_SETTINGS = { tau: 0.05, floorWeight: 0.05, priorStrength: 50, minPairedMatches: 30, divergencePoints: 8, windowDays: 180 };
const near = (a, e, path = "") => {
  if (typeof e === "number") return typeof a === "number" && Math.abs(a - e) < 1e-9 ? null : `${path}: ${a} ≠ ${e}`;
  if (Array.isArray(e)) {
    if (!Array.isArray(a) || a.length !== e.length) return `${path}: longueur ${a?.length} ≠ ${e.length}`;
    for (let i = 0; i < e.length; i++) {
      const d = near(a[i], e[i], `${path}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  if (e && typeof e === "object") {
    for (const [k, v] of Object.entries(e)) {
      const d = near(a?.[k], v, `${path}.${k}`);
      if (d) return d;
    }
    return null;
  }
  return JSON.stringify(a) === JSON.stringify(e) ? null : `${path}: ${JSON.stringify(a)} ≠ ${JSON.stringify(e)}`;
};
for (const v of VECTORS) {
  const r = (
    await q("select private.consensus_compute($1::jsonb, $2::jsonb, $3::jsonb, $4, $5::jsonb) r", [
      JSON.stringify(v.inputs),
      JSON.stringify(v.basis),
      JSON.stringify(DEFAULT_SETTINGS),
      v.engineUncertainty,
      v.market === null ? null : JSON.stringify(v.market),
    ])
  ).rows[0].r;
  const diff = near(r, v.expected);
  ok(`SQL = TypeScript : ${v.name}`, !diff, diff);
}

// 2. Recalcul automatique après le moteur
const consensusOf = async (id) => (await q("select * from public.latest_consensus where match_id=$1", [id])).rows[0];
const consensusCount = async (id) => (await q("select count(*)::int n from public.consensus_outputs where match_id=$1", [id])).rows[0].n;
const consPreds = async (id) => (await q("select count(*)::int n from public.predictions where match_id=$1 and kind='consensus'", [id])).rows[0].n;
await ingest([output(0.5)]);
let c = await consensusOf(m.id);
ok(
  "moteur publié + IA disponible : consensus calculé automatiquement",
  c && c.status === "published" && c.sources.join(",") === "germysoft-stats,openai",
  JSON.stringify(c?.sources),
);
ok(
  "moyenne pondérée (poids égaux sans historique)",
  Math.abs(c.probabilities.home - 0.475) < 1e-9 && Math.abs(c.probabilities.draw - 0.275) < 1e-9 && Math.abs(c.probabilities.away - 0.25) < 1e-9,
  JSON.stringify(c.probabilities),
);
ok(
  "poids égaux signalés, avec la base de chaque poids",
  c.payload.weights.every((w) => Math.abs(w.weight - 0.5) < 1e-12) && c.payload.weights[1].basis === "égal",
);
ok(
  "désaccord et confiance renseignés",
  c.disagreement_level === "modéré" && c.confidence === "modérée",
  `${c.disagreement_index} ${c.disagreement_level} ${c.confidence}`,
);
ok(
  "comparaison au marché (bookmakers complets, sans marge)",
  c.payload.market &&
    Math.abs(c.payload.market.probabilities.home + c.payload.market.probabilities.draw + c.payload.market.probabilities.away - 1) < 1e-9,
  JSON.stringify(c.payload.market),
);
ok("plus/moins 2,5 : une seule source → pas de consensus", c.payload.over25 === null);
ok("prédictions de consensus : 1X2 uniquement", (await consPreds(m.id)) === 3);
const cp = (await q("select * from public.predictions where match_id=$1 and kind='consensus' and selection='home'", [m.id])).rows[0];
const bestHome = Number(
  (
    await q(
      "select max(o.odds) b from (select distinct on (bookmaker) odds from public.odds_snapshots where match_id=$1 and market='FT_1X2' and selection='home' order by bookmaker, observed_at desc) o",
      [m.id],
    )
  ).rows[0].b,
);
ok(
  "prédiction de consensus : sources, version, meilleure cote, espérance",
  cp.models_used.join(",") === "germysoft-stats,openai" &&
    cp.engine_version === "gs-consensus-6.0.0" &&
    Number(cp.odds_observed) === bestHome &&
    Math.abs(Number(cp.expected_value) - (0.475 * bestHome - 1)) < 1e-4,
  JSON.stringify({ m: cp.models_used, o: cp.odds_observed, ev: cp.expected_value, bestHome }),
);
ok(
  "prédiction de consensus : poids et entrées horodatées conservés",
  cp.consensus.weights.length === 2 && cp.inputs_snapshot.inputs.length === 2 && cp.inputs_snapshot.inputs[1].at,
);
await expectError("prédiction de consensus immuable", () => q("update public.predictions set kind='engine' where id=$1", [cp.id]), "rétroactivement");

const n0 = await consensusCount(m.id);
await ingest([output(0.5)]);
ok("estimations inchangées : aucun nouvel enregistrement", (await consensusCount(m.id)) === n0 && (await consPreds(m.id)) === 3);
await ingest([output(0.56)]);
ok(
  "le moteur bouge : nouveau consensus et nouveau jeu de prédictions (≥ 2 pts)",
  (await consensusCount(m.id)) === n0 + 1 && (await consPreds(m.id)) === 6,
);
await ingest([output(0.565)]);
ok("variation de 0,25 pt : consensus historisé, sans nouvelle prédiction", (await consensusCount(m.id)) === n0 + 2 && (await consPreds(m.id)) === 6);

// 3. Recalcul automatique après une analyse IA (divergence expliquée)
await q("update public.analysis_runs set started_at = now() - interval '11 minutes' where kind='ai' and status='running'");
const bc = (await q("select public.ai_begin_analysis($1, null, 'cron', true) r", [m.id])).rows[0].r;
ok("nouvelle analyse IA réservée", bc.ok === true, JSON.stringify(bc));
const divergent = {
  probabilities: { home: 0.3, draw: 0.3, away: 0.4 },
  over25: 0.6,
  bttsYes: null,
  confidence: "low",
  keyFactors: ["L'équipe à l'extérieur reste sur cinq victoires.", "Cotes en baisse pour l'extérieur.", "Troisième facteur."],
  risks: ["x"],
  dataUsed: ["forme_recente"],
  missingData: [],
  summary: "Synthèse de test suffisamment longue.",
};
await q("select public.ai_finish_analysis($1, 'gs-ai-prompt-test', $2::jsonb, '[]')", [
  bc.analysis_run_id,
  JSON.stringify([
    { provider: "anthropic", model: "claude-sonnet-5-5", status: "success", analysis: divergent, warnings: [], latency_ms: 3000, attempts: 1 },
  ]),
]);
c = await consensusOf(m.id);
ok(
  "analyse IA terminée : consensus recalculé avec trois sources",
  c.sources.join(",") === "germysoft-stats,openai,anthropic",
  JSON.stringify(c.sources),
);
const dv = c.payload.divergences.find((d) => d.source === "anthropic");
ok(
  "divergence expliquée par les facteurs de l'IA (2 premiers)",
  dv && dv.selection === "home" && dv.diffPoints < -8 && dv.factors.length === 2 && dv.factors[0].includes("cinq victoires"),
  JSON.stringify(c.payload.divergences),
);
ok("sources modifiées : nouveau jeu (1X2 + plus/moins 2,5)", (await consPreds(m.id)) === 11);
ok(
  "plus/moins 2,5 : deux sources → consensus",
  c.payload.over25 !== null &&
    (await q("select count(*)::int n from public.predictions where match_id=$1 and kind='consensus' and market='OU_2.5'", [m.id])).rows[0].n === 2,
);

// 4. Moteur non publié : pas de consensus
await ingest([output(0.5, { status: "insufficient_data", probabilities: null, reason: "Historique insuffisant" })], "partial", 3);
c = await consensusOf(m.id);
ok(
  "moteur non publié : consensus « insuffisant » avec motif",
  c.status === "insufficient" && c.reason.includes("historique insuffisant") && c.probabilities === null,
  c.reason,
);
ok("aucune prédiction de consensus sans moteur", (await consPreds(m.id)) === 11);
await ingest([output(0.565)]);

// 5. Performance mesurée sur des rencontres réglées (estimations antérieures au coup d'envoi)
const fm = (
  await q(
    `insert into public.matches (sport_id, competition_id, home_team_id, away_team_id, kickoff_at, status, home_score, away_score)
  select sport_id, competition_id, home_team_id, away_team_id, now() - interval '2 days', 'finished', 2, 1 from public.matches where id=$1 returning id`,
    [m.id],
  )
).rows[0].id;
const er = (await q("select id from public.engine_runs limit 1")).rows[0].id;
await q(
  "insert into public.engine_outputs (match_id, engine_run_id, engine_version, status, probabilities, created_at) values ($1,$2,'t','published','{\"home\":0.5,\"draw\":0.3,\"away\":0.2}', now() - interval '3 days')",
  [fm, er],
);
await q(
  "insert into public.engine_outputs (match_id, engine_run_id, engine_version, status, probabilities, created_at) values ($1,$2,'t','published','{\"home\":0.1,\"draw\":0.3,\"away\":0.6}', now() - interval '1 day')",
  [fm, er],
);
const far = (await q("insert into public.analysis_runs (match_id, kind, status) values ($1,'ai','done') returning id", [fm])).rows[0].id;
await q(
  "insert into public.ai_outputs (analysis_run_id, match_id, provider, model, prompt_version, status, analysis, created_at) values ($1,$2,'openai','m','p','success',$3, now() - interval '3 days')",
  [far, fm, JSON.stringify({ ...divergent, probabilities: { home: 0.7, draw: 0.2, away: 0.1 } })],
);
ok("rencontre terminée : aucun consensus recalculé après coup", (await consensusCount(fm)) === 0);
await q("select private.refresh_source_performance()");
const perf = Object.fromEntries((await q("select * from public.source_performance")).rows.map((r) => [r.source, r]));
ok("performance : 5 lignes (sources + consensus)", Object.keys(perf).length === 5);
ok(
  "moteur : estimation postérieure au coup d'envoi ignorée",
  perf["germysoft-stats"].n_settled === 1 && Math.abs(perf["germysoft-stats"].log_loss - -Math.log(0.5)) < 1e-9,
  JSON.stringify(perf["germysoft-stats"]),
);
ok(
  "OpenAI : log loss, Brier et écart apparié au moteur",
  perf.openai.n_paired === 1 &&
    Math.abs(perf.openai.delta_log_loss - (-Math.log(0.7) + Math.log(0.5))) < 1e-9 &&
    Math.abs(perf.openai.brier - (0.09 + 0.04 + 0.01)) < 1e-9,
  JSON.stringify(perf.openai),
);
ok(
  "source sans historique : n = 0, aucune valeur inventée",
  perf.deepseek.n_settled === 0 && perf.deepseek.log_loss === null && perf.deepseek.delta_log_loss === null,
);
c = await consensusOf(m.id);
ok(
  "historique trop court : poids toujours égaux",
  c.payload.weights.find((w) => w.source === "openai").basis === "égal" && c.payload.weights.find((w) => w.source === "openai").nPaired === 0,
);
await q("update public.source_performance set n_paired = 200, delta_log_loss = -0.05 where source = 'openai'");
await q("update public.source_performance set n_paired = 200, delta_log_loss = 0.05 where source = 'anthropic'");
const rr = (await q("select private.refresh_consensus($1) r", [m.id])).rows[0].r;
c = await consensusOf(m.id);
const W = Object.fromEntries(c.payload.weights.map((w) => [w.source, w]));
ok(
  "performance suffisante : poids selon la performance",
  rr.action === "inserted" &&
    W.openai.basis === "performance" &&
    W.openai.weight > W["germysoft-stats"].weight &&
    W.anthropic.weight < W["germysoft-stats"].weight,
  JSON.stringify(c.payload.weights.map((w) => [w.source, w.weight.toFixed(3)])),
);

// 6. Une erreur du consensus n'empêche jamais l'enregistrement du moteur
await q("update public.app_settings set value = jsonb_set(value, '{tau}', '0') where key='consensus'");
const nBad = await consensusCount(m.id);
const gBad = (await ingest([output(0.4)])).rows[0].r;
ok(
  "consensus en erreur : exécution du moteur tout de même enregistrée",
  gBad.published === 1 && (await consensusCount(m.id)) === nBad,
  JSON.stringify(gBad),
);
await q("update public.app_settings set value = jsonb_set(value, '{tau}', '0.05') where key='consensus'");

// 7. Droits
await as(B, async () => {
  ok("Premium : lit le consensus", (await q("select count(*)::int n from public.latest_consensus")).rows[0].n >= 1);
  ok("Premium : lit les prédictions de consensus", (await q("select count(*)::int n from public.predictions where kind='consensus'")).rows[0].n >= 9);
  ok("Premium : lit la performance des sources", (await q("select count(*)::int n from public.source_performance")).rows[0].n === 5);
  await expectError("Premium : recalcul réservé aux administrateurs", () => q("select public.admin_recompute_consensus()"), "administrateurs");
  await expectError(
    "Premium : réglages réservés aux administrateurs",
    () => q(`select public.admin_set_consensus_settings('{"tau":0.1}')`),
    "administrateurs",
  );
  await expectError("utilisateur : calcul interne inaccessible", () => q("select private.refresh_consensus($1)", [m.id]), "permission denied");
  await expectError("utilisateur : écriture du consensus interdite", () => q("delete from public.consensus_outputs"), "permission denied");
});
await as(S, async () => {
  ok("Starter : consensus masqué", (await q("select count(*)::int n from public.consensus_outputs")).rows[0].n === 0);
  ok(
    "Starter : prédictions du moteur visibles, pas celles du consensus",
    (await q("select count(*)::int n from public.predictions where kind='consensus'")).rows[0].n === 0 &&
      (await q("select count(*)::int n from public.predictions where kind='engine'")).rows[0].n > 0,
  );
  ok("Starter : performance des sources visible (transparence)", (await q("select count(*)::int n from public.source_performance")).rows[0].n === 5);
});
await as(
  null,
  async () => await expectError("visiteur : consensus inaccessible", () => q("select * from public.latest_consensus"), "permission denied"),
);

await q("insert into public.user_roles (user_id, role) values ($1, 'admin')", [A]);
await as(A, async () => {
  const s1 = (await q(`select public.admin_set_consensus_settings('{"minPairedMatches":40,"divergencePoints":10}') r`)).rows[0].r;
  ok("admin : réglages du consensus fusionnés", s1.minPairedMatches === 40 && s1.divergencePoints === 10 && s1.tau === 0.05, JSON.stringify(s1));
  await expectError("réglage inconnu refusé", () => q(`select public.admin_set_consensus_settings('{"poids_gpt":0.9}')`), "inconnu");
  await expectError("température hors bornes refusée", () => q(`select public.admin_set_consensus_settings('{"tau":0}')`), "Température");
  await expectError("valeur non numérique refusée", () => q(`select public.admin_set_consensus_settings('{"windowDays":"180"}')`), "numériques");
  const rc = (await q("select public.admin_recompute_consensus() r")).rows[0].r;
  ok("admin : recalcul (performance puis rencontres à venir)", rc.matches >= 1 && typeof rc.published === "number", JSON.stringify(rc));
  ok("recalcul journalisé", (await q("select count(*)::int n from public.audit_logs where action like 'consensus.%'")).rows[0].n === 2);
});
await q("delete from public.user_roles where user_id=$1", [A]);

console.log("\nPhase 7 : combinaisons et simulateur");
const [t1, t2] = (await q("select id from public.teams order by name limit 2")).rows.map((r) => r.id);
const compId = (await q("select id from public.competitions where code='eng-premier-league'")).rows[0].id;
const newMatch = async (offset, status = "scheduled") =>
  (
    await q(
      `insert into public.matches (sport_id, competition_id, home_team_id, away_team_id, kickoff_at, status, data_quality)
  values ('football', $1, $2, $3, now() + $4::interval, $5, '{"score": 64}') returning id`,
      [compId, t1, t2, offset, status],
    )
  ).rows[0].id;
const cm = await newMatch("2 days");
const cmPast = await newMatch("-1 day");
const cmNoEngine = await newMatch("3 days");
const engineRun = (await q("select id from public.engine_runs limit 1")).rows[0].id;
await q(
  `insert into public.engine_outputs (match_id, engine_run_id, engine_version, status, probabilities, uncertainty_level, payload)
  values ($1, $2, 'gs-test', 'published', '{"home":0.5,"draw":0.25,"away":0.25}', 'modérée', $3::jsonb)`,
  [
    cm,
    engineRun,
    JSON.stringify({
      expectedGoals: { home: 1.6, away: 1.0 },
      scoreMatrix: {
        goals: 1,
        cells: [
          [0.3, 0.2],
          [0.3, 0.2],
        ],
        other: 0,
      },
      internals: { secret: true },
    }),
  ],
);
await q(
  `insert into public.odds_snapshots (match_id, market, selection, bookmaker, odds, observed_at, source) values
  ($1,'FT_1X2','home','bk1',2.0,now() - interval '2 hours','test'), ($1,'FT_1X2','home','bk1',2.2,now() - interval '1 hour','test'),
  ($1,'FT_1X2','home','bk2',2.1,now(),'test'), ($1,'OU_2.5','over','bk1',1.9,now(),'test'), ($1,'HT_1X2','home','bk1',2.9,now(),'test'),
  ($1,'AH','home','bk1',1.95,now(),'test')`,
  [cm],
);
const ci = (await q("select public.combinator_inputs($1::uuid[]) r", [[cm, cmPast, cmNoEngine, "00000000-0000-4000-8000-000000000000"]])).rows[0].r;
ok(
  "entrées : seulement les rencontres à venir (passée et inconnue écartées)",
  ci.length === 2 && ci.every((x) => x.matchId !== cmPast),
  JSON.stringify(ci.map((x) => x.matchId)),
);
const ce = ci.find((x) => x.matchId === cm);
ok(
  "entrées : matrice publiée, buts attendus, qualité et noms",
  ce.engine.status === "published" &&
    ce.engine.scoreMatrix.cells.length === 2 &&
    ce.engine.expectedGoals.home === 1.6 &&
    ce.dataQuality === 64 &&
    ce.home &&
    ce.competition,
  JSON.stringify(ce.engine),
);
ok("entrées : le reste de la sortie du moteur n'est pas transmis", !JSON.stringify(ce).includes("secret"));
const fh = ce.oddsRows.filter((r) => r.market === "FT_1X2" && r.selection === "home");
ok("entrées : dernière cote de chaque bookmaker", fh.length === 2 && fh.find((r) => r.bookmaker === "bk1").odds === 2.2, JSON.stringify(fh));
ok(
  "entrées : marchés non décidés par le score final exclus",
  !ce.oddsRows.some((r) => ["HT_1X2", "AH"].includes(r.market)) && ce.oddsRows.some((r) => r.market === "OU_2.5"),
);
ok("entrées : rencontre sans moteur transmise sans matrice", ci.find((x) => x.matchId === cmNoEngine).engine === null);
await expectError(
  "entrées : 31 rencontres refusées",
  () => q("select public.combinator_inputs($1::uuid[])", [Array.from({ length: 31 }, () => cm)]),
  "30 rencontres",
);
ok("entrées : liste vide", (await q("select public.combinator_inputs('{}'::uuid[]) r")).rows[0].r.length === 0);

const reserve = async (uid, job, it = null) => (await q("select public.combinator_reserve($1, $2, $3) r", [uid, job, it])).rows[0].r;
const ra = await reserve(A, "generate");
ok("quota : auto-exclusion active → génération refusée", ra.allowed === false && ra.reason === "self_excluded", JSON.stringify(ra));
const rf = [];
for (let i = 0; i < 4; i++) rf.push((await reserve(F, "generate")).allowed);
ok("quota : Free, 3 générations puis refus", JSON.stringify(rf) === "[true,true,true,false]", JSON.stringify(rf));
const rs = await reserve(S, "generate");
ok("quota : Starter, génération comptée (19 restantes)", rs.allowed === true && rs.remaining === 19, JSON.stringify(rs));
const rs2 = await reserve(S, "simulate", 50000);
ok(
  "quota : Starter limité à 10 000 tirages",
  rs2.allowed === false && rs2.reason === "iterations_exceeded" && rs2.max_iterations === 10000,
  JSON.stringify(rs2),
);
ok(
  "quota : refus de tirages sans consommation",
  (await q("select coalesce(sum(used),0)::int n from public.usage_counters where user_id=$1 and metric='simulations_per_day'", [S])).rows[0].n === 0,
);
const rs3 = await reserve(S, "simulate", 10000);
ok(
  "quota : Starter, simulation de 10 000 tirages acceptée",
  rs3.allowed === true && rs3.max_iterations === 10000 && rs3.remaining === 19,
  JSON.stringify(rs3),
);
ok(
  "quota : Premium jusqu'à 50 000 tirages",
  (await reserve(B, "simulate", 50000)).allowed === true && (await reserve(B, "simulate", 100000)).reason === "iterations_exceeded",
);
ok("quota : moins de 1 000 tirages refusé", (await reserve(B, "simulate", 500)).reason === "iterations_exceeded");
await q("insert into public.user_roles (user_id, role) values ($1, 'admin')", [F]);
ok("quota : administrateur jusqu'à 100 000 tirages", (await reserve(F, "simulate", 100000)).allowed === true);
await q("delete from public.user_roles where user_id=$1", [F]);
await expectError("quota : tâche inconnue refusée", () => reserve(S, "autre"), "inconnue");
await as(S, async () => {
  await expectError("utilisateur : combinator_inputs interdit", () => q("select public.combinator_inputs($1::uuid[])", [[cm]]), "permission denied");
  await expectError(
    "utilisateur : combinator_reserve interdit",
    () => q("select public.combinator_reserve($1, 'generate', null)", [S]),
    "permission denied",
  );
});

const legsOk = JSON.stringify([
  { matchId: cm, market: "FT_1X2", selection: "home" },
  { matchId: cm, market: "TEAM_GOALS_AWAY", selection: "under_1.5" },
  { matchId: cmNoEngine, market: "OU_2.5", selection: "over" },
]);
let savedId;
await as(S, async () => {
  savedId = (await q("select public.save_combination('  Mon combiné  ', $1::jsonb, '{\"probability\":0.21}'::jsonb) id", [legsOk])).rows[0].id;
  const row = (await q("select name, jsonb_array_length(legs) n, snapshot from public.saved_combinations where id=$1", [savedId])).rows[0];
  ok(
    "enregistrement : nom nettoyé, sélections et instantané",
    row.name === "Mon combiné" && row.n === 3 && row.snapshot.probability === 0.21,
    JSON.stringify(row),
  );
  ok(
    "enregistrement : favori « combinaison » créé",
    (await q("select label from public.favorites where entity_type='combination' and entity_id=$1", [savedId])).rows[0]?.label === "Mon combiné",
  );
  await expectError(
    "insertion directe interdite",
    () => q("insert into public.saved_combinations (user_id, name, legs) values ($1, 'x', '[]')", [S]),
    "permission denied",
  );
  await expectError("modification interdite", () => q("update public.saved_combinations set name='y' where id=$1", [savedId]), "permission denied");
  const bad = [
    ["marché non combinable", [{ matchId: cm, market: "DNB", selection: "home" }], "invalides"],
    ["identifiant invalide", [{ matchId: "x", market: "FT_1X2", selection: "home" }], "invalides"],
    [
      "doublon",
      [
        { matchId: cm, market: "BTTS", selection: "yes" },
        { matchId: cm, market: "BTTS", selection: "yes" },
      ],
      "invalides",
    ],
    ["13 sélections", Array.from({ length: 13 }, (_, i) => ({ matchId: cm, market: "CS", selection: `${i}-0` })), "invalides"],
    ["ligne hors marché", [{ matchId: cm, market: "OU_5.5", selection: "over" }], "invalides"],
    ["rencontre inconnue", [{ matchId: "00000000-0000-4000-8000-000000000000", market: "FT_1X2", selection: "home" }], "inconnue"],
  ];
  for (const [name, legs, msg] of bad)
    await expectError(`enregistrement refusé : ${name}`, () => q("select public.save_combination('x', $1::jsonb)", [JSON.stringify(legs)]), msg);
  await expectError("enregistrement refusé : nom vide", () => q("select public.save_combination('   ', $1::jsonb)", [legsOk]), "1 à 80");
  await expectError(
    "enregistrement refusé : instantané trop lourd",
    () => q("select public.save_combination('x', $1::jsonb, $2::jsonb)", [legsOk, JSON.stringify({ blob: "x".repeat(20000) })]),
    "Instantané",
  );
});
await as(B, async () => {
  ok("B ne voit pas les combinaisons de S", (await q("select * from public.saved_combinations")).rows.length === 0);
  ok("B ne peut pas supprimer celles de S", (await q("delete from public.saved_combinations where id=$1 returning id", [savedId])).rows.length === 0);
});
await as(A, async () => {
  await expectError(
    "Free avec 10 favoris : enregistrement refusé par la limite",
    () => q("select public.save_combination('x', $1::jsonb)", [legsOk]),
    "Limite de 10",
  );
  ok("aucune combinaison orpheline après le refus", (await q("select count(*)::int n from public.saved_combinations")).rows[0].n === 0);
});
await as(S, async () => {
  await q("delete from public.favorites where entity_type='combination' and entity_id=$1", [savedId]);
  ok(
    "retrait du favori → combinaison supprimée",
    (await q("select count(*)::int n from public.saved_combinations where id=$1", [savedId])).rows[0].n === 0,
  );
  const id2 = (await q("select public.save_combination('Second', $1::jsonb) id", [legsOk])).rows[0].id;
  ok("suppression de la combinaison", (await q("delete from public.saved_combinations where id=$1 returning id", [id2])).rows.length === 1);
  ok(
    "suppression de la combinaison → favori retiré",
    (await q("select count(*)::int n from public.favorites where entity_id=$1", [id2])).rows[0].n === 0,
  );
});
await as(
  null,
  async () =>
    await expectError("visiteur : enregistrement interdit", () => q("select public.save_combination('x', $1::jsonb)", [legsOk]), "permission denied"),
);

console.log("\nPhase 8 : value bets, direct et notifications");
// Parité SQL / TypeScript de la détection
const VV = JSON.parse(fs.readFileSync(new URL("./value_vectors.json", import.meta.url), "utf8"));
for (const v of VV) {
  const rows = (
    await q("select * from private.value_candidates($1::jsonb, $2::jsonb, $3)", [JSON.stringify(v.markets), JSON.stringify(v.odds), v.minEv])
  ).rows;
  const same =
    rows.length === v.expected.length &&
    rows.every((r, i) => {
      const e = v.expected[i];
      const close = (a, b) => (a == null && b == null) || (a != null && b != null && Math.abs(a - b) < 1e-9);
      return (
        r.market === e.market &&
        r.selection === e.selection &&
        r.bookmaker === e.bookmaker &&
        r.label === e.label &&
        close(r.odds, e.odds) &&
        close(r.model_probability, e.modelProbability) &&
        close(r.market_probability, e.marketProbability) &&
        close(r.expected_value, e.expectedValue)
      );
    });
  ok(`parité value bets : ${v.name}`, same, JSON.stringify(rows));
}

ok(
  "notification : alerte de cote refusée pendant l'auto-exclusion",
  (await q("select private.notify($1, 'odds', 'odds_alerts', 't', 'b', null, 'test-se') r", [A])).rows[0].r === false,
);
ok(
  "notification : information de match maintenue pendant l'auto-exclusion",
  (await q("select private.notify($1, 'match', 'match_updates', 't', 'b', null, 'test-se2') r", [A])).rows[0].r === true,
);
ok(
  "notification : jamais deux fois la même clé",
  (await q("select private.notify($1, 'match', 'match_updates', 't', 'b', null, 'test-se2') r", [A])).rows[0].r === false,
);

const vm = await newMatch("2 days");
await q("insert into public.external_refs (provider, entity_type, external_id, entity_id) values ('api-football', 'match', 'live-777', $1)", [vm]);
await q(
  "insert into public.favorites (user_id, entity_type, entity_id, label) values ($1, 'match', $2, 'Match suivi'), ($3, 'team', $4, 'Équipe suivie'), ($5, 'competition', $6, 'Compétition suivie')",
  [B, vm, S, t1, F, compId],
);
await q(`update public.profiles set notification_prefs = '{"odds_alerts": true, "analysis_done": true, "email": true}' where id = $1`, [B]);
const engineMarkets = [
  { market: "FT_1X2", selection: "home", label: "Victoire domicile", probability: 0.55 },
  { market: "FT_1X2", selection: "draw", label: "Match nul", probability: 0.25 },
  { market: "FT_1X2", selection: "away", label: "Victoire extérieur", probability: 0.2 },
  { market: "OU_2.5", selection: "over", label: "Plus de 2,5 buts", probability: 0.6 },
  { market: "OU_2.5", selection: "under", label: "Moins de 2,5 buts", probability: 0.4 },
];
const eo1 = (
  await q(
    `insert into public.engine_outputs (match_id, engine_run_id, engine_version, status, probabilities, uncertainty_level, payload)
  values ($1, $2, 'gs-test', 'published', '{"home":0.55,"draw":0.25,"away":0.2}', 'modérée', $3::jsonb) returning id`,
    [vm, engineRun, JSON.stringify({ markets: engineMarkets })],
  )
).rows[0].id;
ok(
  "moteur publié sans cote : aucun value bet",
  (await q("select count(*)::int n from public.value_signals where match_id=$1", [vm])).rows[0].n === 0,
);
const oddsRows = (h, home, draw, away) =>
  JSON.stringify(
    ["home", "draw", "away"].map((sel, i) => ({
      match_id: vm,
      market: "FT_1X2",
      selection: sel,
      bookmaker: "Alpha",
      odds: [home, draw, away][i],
      observed_at: new Date(Date.now() - h * 3600_000).toISOString(),
    })),
  );
await q("select public.ingest_odds('the-odds-api', $1::jsonb)", [oddsRows(5, 2.2, 3.4, 4.5)]);
let vs = (await q("select * from public.value_signals where match_id=$1 and active", [vm])).rows;
ok(
  "import de cotes : value bet détecté (victoire domicile)",
  vs.length === 1 && vs[0].selection === "home" && Math.abs(vs[0].expected_value - (0.55 * 2.2 - 1)) < 1e-9 && vs[0].flags.length === 0,
  JSON.stringify(vs),
);
ok("value bet : probabilité du marché sans marge", Math.abs(vs[0].market_probability - 1 / 2.2 / (1 / 2.2 + 1 / 3.4 + 1 / 4.5)) < 1e-9);
const notes = async (uid, kind) =>
  (
    await q("select title, body, link, dedup_key, email_status from public.notifications where user_id=$1 and kind=$2 order by created_at", [
      uid,
      kind,
    ])
  ).rows;
let nb = await notes(B, "odds");
ok(
  "Premium abonné à la rencontre : notifié du value bet",
  nb.length === 1 && nb[0].title.startsWith("Value bet : ") && nb[0].link === "/value-bets" && /pas un gain garanti/.test(nb[0].body),
  JSON.stringify(nb),
);
ok("notification : texte en français (cote, pourcentages)", /à 2,20 \(Alpha\)/.test(nb[0].body) && /55,0 %/.test(nb[0].body), nb[0]?.body);
ok("e-mail demandé : notification en attente d'envoi", nb[0].email_status === "pending");
ok("Starter abonné à l'équipe : pas d'alerte value (réservée à Premium)", (await notes(S, "odds")).length === 0);
ok("Free abonné à la compétition : pas d'alerte value", (await notes(F, "odds")).length === 0);

await q("select public.ingest_odds('the-odds-api', $1::jsonb)", [oddsRows(3, 2.5, 3.3, 4.4)]);
vs = (await q("select * from public.value_signals where match_id=$1", [vm])).rows;
ok(
  "nouvelle cote : valeurs courantes mises à jour, première détection conservée",
  vs.length === 1 && vs[0].odds === 2.5 && vs[0].first_odds === 2.2 && vs[0].peak_expected_value > vs[0].first_expected_value,
  JSON.stringify(vs),
);
ok("pas de nouvelle notification pour le même value bet", (await notes(B, "odds")).length === 1);
await expectError("première détection immuable", () => q("update public.value_signals set first_odds = 9 where match_id=$1", [vm]), "immuable");

await q("select public.ingest_odds('the-odds-api', $1::jsonb)", [oddsRows(1, 1.6, 3.6, 4.6)]);
ok(
  "cote effondrée : value bet désactivé",
  (await q("select count(*)::int n from public.value_signals where match_id=$1 and active", [vm])).rows[0].n === 0,
);
const mv = (await notes(S, "odds")).filter((n) => n.title.startsWith("Mouvement de cote"));
ok("mouvement de cote notifié aux abonnés de l'équipe", mv.length >= 1 && /depuis l'ouverture/.test(mv[0].body), JSON.stringify(mv));
ok("mouvement de cote : abonné à la compétition non notifié", (await notes(F, "odds")).length === 0);

await as(B, async () => ok("Premium lit les value bets", (await q("select id from public.value_signals")).rows.length >= 1));
await as(S, async () => ok("Starter ne lit pas les value bets", (await q("select id from public.value_signals")).rows.length === 0));
await as(null, async () => await expectError("visiteur : value bets interdits", () => q("select id from public.value_signals"), "permission denied"));

await q("select public.ingest_odds('the-odds-api', $1::jsonb)", [oddsRows(0.5, 2.4, 3.4, 4.5)]);
ok(
  "cote revenue : value bet réactivé",
  (await q("select count(*)::int n from public.value_signals where match_id=$1 and active", [vm])).rows[0].n === 1,
);
await q(
  `insert into public.engine_outputs (match_id, engine_run_id, engine_version, status, probabilities, uncertainty_level, payload)
  values ($1, $2, 'gs-test', 'published', '{"home":0.3,"draw":0.3,"away":0.4}', 'élevée', $3::jsonb)`,
  [vm, engineRun, JSON.stringify({ markets: [{ market: "FT_1X2", selection: "away", label: "Victoire extérieur", probability: 0.4 }] })],
);
vs = (await q("select engine_output_id, selection, active, flags from public.value_signals where match_id=$1 order by id", [vm])).rows;
ok(
  "nouvelle sortie du moteur : anciens signaux désactivés, nouveau signal signalé (incertitude élevée)",
  vs.find((x) => x.engine_output_id === eo1).active === false &&
    vs.some((x) => x.engine_output_id !== eo1 && x.active && x.selection === "away" && x.flags.includes("uncertainty")),
  JSON.stringify(vs),
);
ok("signal avec drapeau : aucune notification", (await notes(B, "odds")).filter((n) => n.dedup_key.includes(":away")).length === 0);

// Direct : coup d'envoi, minute, but, score final
await q(`update public.profiles set notification_prefs = '{"match_updates": false}' where id = $1`, [F]);
await q("update public.matches set status='live', kickoff_at = now() - interval '20 minutes', home_score=0, away_score=0 where id=$1", [vm]);
ok(
  "coup d'envoi : value bets désactivés",
  (await q("select count(*)::int n from public.value_signals where match_id=$1 and active", [vm])).rows[0].n === 0,
);
ok(
  "coup d'envoi notifié aux abonnés du match et de l'équipe",
  (await notes(B, "match")).some((n) => n.title.startsWith("Coup d'envoi")) &&
    (await notes(S, "match")).some((n) => n.title.startsWith("Coup d'envoi")),
);
ok("abonné à la compétition : pas d'information de match", (await notes(F, "match")).length === 0);
ok(
  "état en direct transmis par le fournisseur",
  (
    await q("select public.ingest_live_state('api-football', $1::jsonb) n", [
      JSON.stringify([
        { external_id: "live-777", elapsed: 34, phase: "1H" },
        { external_id: "inconnu", elapsed: 3 },
      ]),
    ])
  ).rows[0].n === 1,
);
let lm = (await q("select live_minute, live_phase, live_updated_at from public.matches where id=$1", [vm])).rows[0];
ok("minute et phase enregistrées", lm.live_minute === 34 && lm.live_phase === "1H" && lm.live_updated_at, JSON.stringify(lm));
await q("update public.matches set home_score=1 where id=$1", [vm]);
ok(
  "but notifié à l'abonné du match seulement (avec la minute)",
  (await notes(B, "match")).some((n) => n.title.startsWith("But") && /1 – 0 \(34e minute\)/.test(n.body)) &&
    !(await notes(S, "match")).some((n) => n.title.startsWith("But")),
);
await q("update public.matches set home_score=1 where id=$1", [vm]);
ok("score inchangé : pas de doublon", (await notes(B, "match")).filter((n) => n.title.startsWith("But")).length === 1);
await q("update public.matches set status='finished', home_score=2, away_score=1 where id=$1", [vm]);
lm = (await q("select live_minute, live_phase from public.matches where id=$1", [vm])).rows[0];
ok("fin du match : minute effacée", lm.live_minute === null && lm.live_phase === null);
ok(
  "score final notifié",
  (await notes(S, "match")).some((n) => n.title.startsWith("Score final") && /2 – 1/.test(n.body)),
);

// Analyse IA terminée
const aiRun = (
  await q(
    "insert into public.analysis_runs (match_id, requested_by, status, kind, started_at) values ($1, $2, 'running', 'ai', now()) returning id",
    [cm, B],
  )
).rows[0].id;
await q("update public.analysis_runs set status='done', finished_at=now() where id=$1", [aiRun]);
const an = await notes(B, "analysis");
ok(
  "analyse IA terminée : demandeur notifié avec le lien de la rencontre",
  an.length === 1 && an[0].link.startsWith("/predictions?date=") && an[0].link.endsWith(`&match=${cm}`),
  JSON.stringify(an),
);

// Lecture et droits des notifications
await as(B, async () => {
  ok(
    "utilisateur : marque une notification comme lue",
    (await q("update public.notifications set read_at=now() where user_id=$1 and kind='analysis' returning id", [B])).rows.length === 1,
  );
  await expectError(
    "utilisateur : clé de dédoublonnage non modifiable",
    () => q("update public.notifications set dedup_key='x' where user_id=$1", [B]),
    "permission denied",
  );
  await expectError(
    "utilisateur : création directe interdite",
    () => q("insert into public.notifications (user_id, kind, title) values ($1, 'system', 'x')", [B]),
    "permission denied",
  );
  await expectError("utilisateur : envoi des e-mails interdit", () => q("select * from public.email_claim_batch(10)"), "permission denied");
  await expectError("utilisateur : état en direct interdit", () => q("select public.ingest_live_state('api-football', '[]')"), "permission denied");
  await expectError("utilisateur : fonctions internes interdites", () => q("select private.refresh_value_signals($1)", [vm]), "permission denied");
});
await as(S, async () =>
  ok(
    "utilisateur ne voit que ses notifications",
    (await q("select distinct user_id from public.notifications")).rows.every((r) => r.user_id === S),
  ),
);

// E-mails
const claimed = (await q("select * from public.email_claim_batch(50)")).rows;
ok(
  "e-mails : lot réservé avec l'adresse du profil",
  claimed.length >= 2 && claimed.every((c) => c.email === "b@test.ci"),
  JSON.stringify(claimed.map((c) => c.title)),
);
ok("e-mails : lot réservé non relivré", (await q("select count(*)::int n from public.email_claim_batch(50)")).rows[0].n === 0);
await q("select public.email_mark($1, true)", [claimed[0].id]);
await q("select public.email_mark($1, false, 'Adresse refusée')", [claimed[1].id]);
const es = (
  await q("select email_status, emailed_at, email_error from public.notifications where id = any($1::uuid[]) order by email_status", [
    [claimed[0].id, claimed[1].id],
  ])
).rows;
ok(
  "e-mails : envoi et échec enregistrés",
  es[0].email_status === "failed" && es[0].email_error === "Adresse refusée" && es[1].email_status === "sent" && es[1].emailed_at,
  JSON.stringify(es),
);
await q("update public.notifications set email_status='pending', created_at = now() - interval '2 days' where id=$1", [claimed[1].id]);
const mt = (await q("select private.run_alerts_maintenance() r")).rows[0].r;
ok(
  "maintenance : e-mails non envoyés sous 24 h abandonnés",
  mt.emails_skipped >= 1 &&
    (await q("select email_status from public.notifications where id=$1", [claimed[1].id])).rows[0].email_status === "skipped",
  JSON.stringify(mt),
);
await q("select public.email_record_health(false, null, 'RESEND_API_KEY absente de Supabase Secrets.')");
ok(
  "e-mail sans clé : « configuration requise », jamais « connecté »",
  (await q("select state from public.provider_status where id='resend'")).rows[0].state === "missing_config",
);

// Synchronisation en direct : uniquement pendant les matchs, dans le budget
const live = await newMatch("-30 minutes");
await q("update public.matches set status='live' where id=$1", [live]);
await q("update public.provider_status set enabled = false where kind='sports_data'");
await q("update public.provider_status set enabled = true where id = 'api-football'");
await q(`update public.competitions set provider_refs = provider_refs || '{"api-football": "39"}' where id = $1`, [compId]);
await q(`update public.app_settings set value = '{"enabled": true, "intervalMinutes": 10, "dailyBudget": 2}' where key='live'`);
ok("direct : synchronisation due pendant un match", (await q("select private.live_sync_due() r")).rows[0].r === true);
await q(
  "insert into public.sync_runs (provider_id, job, status, started_at) values ('api-football', 'live', 'success', now() - interval '4 minutes')",
);
ok("direct : pas avant l'intervalle", (await q("select private.live_sync_due() r")).rows[0].r === false);
await q("update public.sync_runs set started_at = now() - interval '11 minutes' where job='live'");
ok("direct : de nouveau due après l'intervalle", (await q("select private.live_sync_due() r")).rows[0].r === true);
await q(`update public.app_settings set value = '{"enabled": true, "intervalMinutes": 10, "dailyBudget": 0}' where key='live'`);
ok("direct : budget journalier respecté", (await q("select private.live_sync_due() r")).rows[0].r === false);
await q(`update public.app_settings set value = '{"enabled": false, "intervalMinutes": 10, "dailyBudget": 24}' where key='live'`);
ok("direct : désactivable", (await q("select private.live_sync_due() r")).rows[0].r === false);
await q("update public.matches set status='finished' where id=$1", [live]);
await q("update public.provider_status set enabled = false where kind='sports_data'");

// Réglages administrateur
await as(
  S,
  async () =>
    await expectError(
      "non-administrateur : réglages refusés",
      () => q(`select public.admin_set_alert_settings('{"valueMinEv": 0.05}')`),
      "administrateurs",
    ),
);
await q("insert into public.user_roles (user_id, role) values ($1, 'admin')", [F]);
await as(F, async () => {
  const r = (await q(`select public.admin_set_alert_settings('{"valueMinEv": 0.04, "valueMinDataQuality": 50}') r`)).rows[0].r;
  ok(
    "réglages des alertes enregistrés et fusionnés",
    r.valueMinEv === 0.04 && r.valueMinDataQuality === 50 && r.valueMaxEdge === 0.15,
    JSON.stringify(r),
  );
  await expectError("réglage inconnu refusé", () => q(`select public.admin_set_alert_settings('{"kelly": 0.5}')`), "inconnu");
  await expectError(
    "réglage hors bornes refusé",
    () => q(`select public.admin_set_alert_settings('{"valueMinDataQuality": 50.5}')`),
    "nombre entier",
  );
  await expectError("réglage non numérique refusé", () => q(`select public.admin_set_live_settings('{"intervalMinutes": "10"}')`), "numérique");
  ok(
    "réglages du direct enregistrés",
    (await q(`select public.admin_set_live_settings('{"enabled": true, "dailyBudget": 30}') r`)).rows[0].r.dailyBudget === 30,
  );
  await expectError(
    "expéditeur invalide refusé",
    () => q(`select public.admin_set_email_settings('{"from": "pas une adresse"}')`),
    "adresse attendue",
  );
  ok(
    "expéditeur enregistré",
    (await q(`select public.admin_set_email_settings('{"from": "GermySoft-Predict <alertes@germysoft.ci>"}') r`)).rows[0].r.from ===
      "GermySoft-Predict <alertes@germysoft.ci>",
  );
  const ov = (await q("select public.admin_alerts_overview() r")).rows[0].r;
  ok(
    "vue d'ensemble des alertes",
    typeof ov.value_active === "number" && ov.emails_24h && typeof ov.live_runs_today === "number" && ov.live_last_run?.status === "success",
    JSON.stringify(ov),
  );
  const rc = (await q("select public.admin_recompute_value_bets() r")).rows[0].r;
  ok("recalcul des value bets", typeof rc.matches === "number" && typeof rc.signals === "number", JSON.stringify(rc));
});
await q("delete from public.user_roles where user_id=$1", [F]);

console.log("\nPhase 9 : règlement, historique et performance");
const PV = JSON.parse(fs.readFileSync(new URL("./performance_vectors.json", import.meta.url), "utf8"));
const close9 = (a, b, tol = 1e-9) => (a == null && b == null) || (a != null && b != null && Math.abs(Number(a) - Number(b)) < tol);
{
  const r = (
    await q(
      `select x.i, private.selection_won(x.market, x.selection, x.home, x.away) as r
                        from jsonb_to_recordset($1::jsonb) as x(i int, market text, selection text, home int, away int) order by x.i`,
      [JSON.stringify(PV.selection.map((c, i) => ({ i, ...c })))],
    )
  ).rows;
  const bad = r.filter((row) => row.r !== PV.selection[row.i].expected);
  ok(`parité du règlement par marché (${r.length} cas)`, r.length === PV.selection.length && bad.length === 0, JSON.stringify(bad.slice(0, 3)));
  const g = (
    await q(
      `select x.i, s.home, s.away, s.reason from jsonb_to_recordset($1::jsonb) as x(i int, status text, home int, away int, "decidedIn" text, "regularHome" int, "regularAway" int, "competitionKind" text)
                        cross join lateral private.regular_score(x.status, x.home, x.away, x."decidedIn", x."regularHome", x."regularAway", x."competitionKind") s order by x.i`,
      [JSON.stringify(PV.regular.map((c, i) => ({ i, ...c })))],
    )
  ).rows;
  const badg = g.filter((row) => {
    const e = PV.regular[row.i].expected;
    return row.home !== e.home || row.away !== e.away || row.reason !== e.reason;
  });
  ok(`parité du score du temps réglementaire (${g.length} cas)`, g.length === PV.regular.length && badg.length === 0, JSON.stringify(badg));
}
const perfBefore = (await q("select public.get_performance('FT_1X2', null, null) r")).rows[0].r;
ok(
  "Performance Lab : aucune prédiction évaluée avant le jeu d'essai",
  perfBefore.sources.length === 0,
  JSON.stringify(perfBefore.sources).slice(0, 300),
);

// Jeu de parité : rencontres à venir, prédictions, cotes et value bets, puis résultats
const compByCode = Object.fromEntries((await q("select code, id from public.competitions")).rows.map((r) => [r.code, r.id]));
const MID = {};
for (const m of PV.dataset.matches) {
  MID[m.key] = (
    await q(
      `insert into public.matches (sport_id, competition_id, kickoff_at, home_team_id, away_team_id)
                          values ('football', $1, now() + interval '3 days', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2') returning id`,
      [compByCode[m.competition]],
    )
  ).rows[0].id;
}
const SET_IDS = [];
for (const s of PV.dataset.sets) {
  const rows = s.rows.map((r) => ({ match_id: MID[s.match], kind: s.kind, market: r.market, selection: r.selection, probability: r.probability }));
  SET_IDS.push(
    (
      await q(
        `insert into public.predictions (match_id, kind, market, selection, probability, models_used, engine_version)
                          select x.match_id, x.kind, x.market, x.selection, x.probability, '{germysoft-stats}', 'gs-test'
                            from jsonb_to_recordset($1::jsonb) as x(match_id uuid, kind text, market text, selection text, probability numeric)
                          returning id`,
        [JSON.stringify(rows)],
      )
    ).rows.map((r) => r.id),
  );
}
await q(
  `insert into public.odds_snapshots (match_id, market, selection, bookmaker, odds, observed_at, source)
         select x.match_id, x.market, x.selection, x.bookmaker, x.odds, x."observedAt", 'test'
           from jsonb_to_recordset($1::jsonb) as x(match_id uuid, market text, selection text, bookmaker text, odds numeric, "observedAt" timestamptz)`,
  [JSON.stringify(PV.dataset.odds.map((o) => ({ ...o, match_id: MID[o.match] })))],
);
const VAL_IDS = [];
for (const v of PV.dataset.values) {
  const eo = (
    await q(
      `insert into public.engine_outputs (match_id, engine_run_id, engine_version, status, probabilities, uncertainty_level, payload)
                        values ($1, $2, 'gs-test', 'published', '{"home":0.4,"draw":0.3,"away":0.3}', 'modérée', '{}'::jsonb) returning id`,
      [MID[v.match], engineRun],
    )
  ).rows[0].id;
  VAL_IDS.push(
    (
      await q(
        `insert into public.value_signals (match_id, engine_output_id, market, selection, label, bookmaker, odds, model_probability, expected_value,
                           peak_expected_value, flags, first_bookmaker, first_odds, first_expected_value, first_detected_at)
                         values ($1, $2, $3, $4, 'x', 'Alpha', $5, $6, $7, $7, $8, 'Alpha', $5, $7, $9) returning id`,
        [
          MID[v.match],
          eo,
          v.market,
          v.selection,
          v.firstOdds,
          (1 + v.firstExpectedValue) / v.firstOdds,
          v.firstExpectedValue,
          v.flags,
          v.firstDetectedAt,
        ],
      )
    ).rows[0].id,
  );
}
for (const m of PV.dataset.matches) {
  await q(
    `update public.matches set kickoff_at=$2, status=$3, home_score=$4, away_score=$5, decided_in=$6, regular_home_score=$7, regular_away_score=$8 where id=$1`,
    [MID[m.key], m.kickoffAt, m.status, m.home, m.away, m.decidedIn, m.regularHome, m.regularAway],
  );
}
{
  const got = (
    await q("select id, status::text, closing_odds, closing_market_probability, settlement_note from public.predictions where id = any($1::uuid[])", [
      SET_IDS.flat(),
    ])
  ).rows;
  const byId = new Map(got.map((r) => [String(r.id), r]));
  const bad = [];
  PV.settledRows.forEach((rows, i) =>
    rows.forEach((e, j) => {
      const g = byId.get(String(SET_IDS[i][j]));
      if (
        !g ||
        g.status !== e.status ||
        g.settlement_note !== e.note ||
        !close9(g.closing_odds, e.closingOdds) ||
        !close9(g.closing_market_probability, e.closingMarketProbability)
      )
        bad.push({ set: i, row: j, got: g, expected: e });
    }),
  );
  ok(
    `règlement automatique identique à la référence (${got.length} prédictions)`,
    got.length === PV.settledRows.flat().length && bad.length === 0,
    JSON.stringify(bad.slice(0, 2)),
  );
  const vg = (
    await q(
      "select id, result, closing_odds, closing_market_probability, settled_at, active from public.value_signals where id = any($1::bigint[]) order by id",
      [VAL_IDS],
    )
  ).rows;
  const vbad = vg.filter((r, i) => {
    const e = PV.settledValues[i];
    return (
      r.result !== e.result || !close9(r.closing_odds, e.closingOdds) || !close9(r.closing_market_probability, e.closingMarketProbability) || r.active
    );
  });
  ok(
    `value bets réglés (résultat, cote et probabilité de clôture), désactivés (${vg.length})`,
    vg.length === PV.settledValues.length && vbad.length === 0,
    JSON.stringify(vbad.slice(0, 2)),
  );
  ok(
    "value bet réglé horodaté, non réglable sans date",
    vg.every((r) => (r.result === "won" || r.result === "lost") === (r.settled_at != null)),
  );
  const cl = (
    await q(
      `select count(*) filter (where o.is_closing)::int as closing, count(*) filter (where o.is_closing and o.observed_at >= m.kickoff_at)::int as after
                         from public.odds_snapshots o join public.matches m on m.id = o.match_id where o.match_id = any($1::uuid[])`,
      [Object.values(MID)],
    )
  ).rows[0];
  ok("cotes de clôture marquées, jamais après le coup d'envoi", cl.closing > 0 && cl.after === 0, JSON.stringify(cl));
}
const sameStats = (a, b) => {
  if (a == null || b == null) return a == null && b == null;
  for (const k of Object.keys(b)) {
    if (k === "competition_id") continue;
    if (k === "outcomes") {
      if (JSON.stringify(Object.entries(a.outcomes).sort()) !== JSON.stringify(Object.entries(b.outcomes).sort())) return false;
      continue;
    }
    if (b[k] && typeof b[k] === "object") {
      if (!sameStats(a[k], b[k])) return false;
      continue;
    }
    if (typeof b[k] === "number" ? !close9(a[k], b[k]) : a[k] !== b[k]) return false;
  }
  return true;
};
const sameList = (a, b) => a.length === b.length && a.every((x, i) => sameStats(x, b[i]));
for (const market of ["FT_1X2", "OU_2.5"]) {
  const got = (await q("select public.get_performance($1, null, null) r", [market])).rows[0].r;
  const exp = PV.performance[market];
  const srcOk =
    got.sources.length === exp.sources.length &&
    got.sources.every((s, i) => {
      const e = exp.sources[i];
      return (
        s.source === e.source &&
        sameStats(s.overall, e.overall) &&
        sameList(s.by_market, e.by_market) &&
        sameList(s.by_competition, e.by_competition) &&
        sameList(s.calibration, e.calibration) &&
        sameList(s.weekly, e.weekly)
      );
    });
  ok(
    `parité Performance Lab ${market} : sources, marchés, compétitions, calibration, semaines`,
    srcOk,
    JSON.stringify(got.sources.map((s) => s.overall)).slice(0, 400),
  );
  // Value bets réglés par les sections précédentes : retranchés (toutes les statistiques sont additives)
  const minus = (a, b) => Object.fromEntries(Object.entries(a).map(([k, x]) => [k, typeof x === "number" ? x - b[k] : minus(x, b[k])]));
  const v = minus(got.value, perfBefore.value);
  const diffs = Object.keys(exp.value)
    .filter((k) => JSON.stringify(v[k]) !== JSON.stringify(exp.value[k]))
    .map((k) => `${k}: ${JSON.stringify(v[k])} ≠ ${JSON.stringify(exp.value[k])}`);
  ok(`parité Performance Lab ${market} : value bets (ROI, CLV, première détection)`, sameStats(v, exp.value), diffs.join(" | "));
}
await expectError("marché non évaluable refusé", () => q("select public.get_performance('DC', null, null)"), "non évaluable");
await expectError("période invalide refusée", () => q("select public.get_performance('FT_1X2', 0, null)"), "Période invalide");
ok(
  "fenêtre de 30 jours : rencontres de janvier exclues",
  (await q("select public.get_performance('FT_1X2', 30, null) r")).rows[0].r.sources.length === 0,
);
const plOnly = (await q("select public.get_performance('FT_1X2', null, $1) r", [compByCode["eng-premier-league"]])).rows[0].r;
ok("filtre par compétition", plOnly.sources[0].by_competition.length === 1 && plOnly.sources[0].by_competition[0].name === "Premier League");
await as(F, async () => {
  const r = (await q("select public.get_performance('FT_1X2', null, null) r")).rows[0].r;
  ok(
    "Free : moteur évalué, consensus et value bets invisibles (RLS)",
    r.sources.map((s) => s.source).join() === "engine" && r.value.n === 0,
    JSON.stringify(r.value),
  );
});
await as(B, async () => {
  const r = (await q("select public.get_performance('FT_1X2', null, null) r")).rows[0].r;
  ok(
    "Premium : moteur, consensus et value bets",
    r.sources.map((s) => s.source).join() === "engine,consensus" && r.value.n === PV.performance.FT_1X2.value.n + perfBefore.value.n,
  );
  await expectError("utilisateur : règlement manuel interdit", () => q("select private.settle_pending()"), "permission denied");
  await expectError(
    "utilisateur : modification d'une prédiction interdite",
    () => q("update public.predictions set status='won' where id=$1", [SET_IDS[0][0]]),
    "permission denied",
  );
});
await as(null, async () => await expectError("visiteur : Performance Lab interdit", () => q("select public.get_performance()"), "permission denied"));

// Immuabilité et reprise des rencontres non réglables
const firstWon = PV.settledRows.flat().findIndex((r) => r.status === "won");
const wonId = SET_IDS.flat()[firstWon];
await expectError(
  "prédiction réglée : cote de clôture non modifiable",
  () => q("update public.predictions set closing_odds = 9 where id=$1", [wonId]),
  "déjà réglée",
);
const unsettledId = SET_IDS.flat()[PV.settledRows.flat().findIndex((r) => r.status === "unsettled")];
await expectError(
  "non réglée : ne redevient pas « en attente »",
  () => q("update public.predictions set status='pending' where id=$1", [unsettledId]),
  "en attente",
);
const settledValue = VAL_IDS[PV.settledValues.findIndex((v) => v.result === "won" || v.result === "lost")];
await expectError(
  "value bet réglé : résultat non modifiable",
  () => q("update public.value_signals set result='void' where id=$1", [settledValue]),
  "déjà réglé",
);
const pen = MID.m05;
ok(
  "tirs au but sans score du temps réglementaire : non réglée, motif",
  (
    await q("select count(*)::int n from public.predictions where match_id=$1 and status='unsettled' and settlement_note like '%prolongation%'", [
      pen,
    ])
  ).rows[0].n > 0,
);
await q("update public.matches set regular_home_score = 2, regular_away_score = 2 where id=$1", [pen]);
const penRows = (
  await q("select market, selection, status::text from public.predictions where match_id=$1 and kind='engine' and market='FT_1X2'", [pen])
).rows;
ok(
  "score du temps réglementaire reçu plus tard : réglée (2-2, nul gagnant)",
  penRows.length === 3 && penRows.find((r) => r.selection === "draw").status === "won" && penRows.every((r) => r.status !== "unsettled"),
  JSON.stringify(penRows),
);
await q("update public.matches set decided_in = 'regular' where id=$1", [MID.m08]);
ok(
  "coupe : fin dans le temps réglementaire confirmée plus tard → réglée",
  (await q("select count(*)::int n from public.predictions where match_id=$1 and status='unsettled'", [MID.m08])).rows[0].n === 0,
);
ok(
  "annulation : prédictions sans objet",
  (await q("select bool_and(status='void' and settlement_note like 'Rencontre annulée%') v from public.predictions where match_id=$1", [MID.m10]))
    .rows[0].v === true,
);

// Import : score du temps réglementaire transmis par le fournisseur
const aetFixture = (status, extra = {}) =>
  JSON.stringify([
    {
      external_id: "aet-901",
      competition_code: "uefa-champions-league",
      kickoff_at: new Date(Date.now() + 86400000).toISOString(),
      status,
      home: { external_id: "h-901", name: "Équipe Prolongation" },
      away: { external_id: "a-901", name: "Équipe Tirs" },
      home_score: null,
      away_score: null,
      ...extra,
    },
  ]);
await q("select public.ingest_fixtures('api-football', $1::jsonb)", [aetFixture("scheduled")]);
const aetId = (await q("select entity_id from public.external_refs where provider='api-football' and external_id='aet-901'")).rows[0].entity_id;
await q(
  `insert into public.predictions (match_id, market, selection, probability, models_used, engine_version) values ($1,'FT_1X2','home',0.5,'{x}','t'), ($1,'FT_1X2','draw',0.3,'{x}','t'), ($1,'FT_1X2','away',0.2,'{x}','t')`,
  [aetId],
);
await q("update public.matches set kickoff_at = now() - interval '3 hours' where id=$1", [aetId]);
await q("select public.ingest_fixtures('api-football', $1::jsonb)", [
  aetFixture("finished", {
    kickoff_at: new Date(Date.now() - 3 * 3600000).toISOString(),
    home_score: 2,
    away_score: 1,
    decided_in: "extra_time",
    regular_home_score: 1,
    regular_away_score: 1,
  }),
]);
const aet = (await q("select decided_in, regular_home_score, regular_away_score from public.matches where id=$1", [aetId])).rows[0];
ok(
  "import : fin du match et score du temps réglementaire enregistrés",
  aet.decided_in === "extra_time" && aet.regular_home_score === 1 && aet.regular_away_score === 1,
);
const aetP = (await q("select selection, status::text, settlement_note from public.predictions where match_id=$1 order by selection", [aetId])).rows;
ok(
  "prolongation : 1X2 réglé sur le temps réglementaire (nul)",
  aetP.find((r) => r.selection === "draw").status === "won" && /prolongation/.test(aetP[0].settlement_note),
  JSON.stringify(aetP),
);
await q("select public.ingest_fixtures('api-football', $1::jsonb)", [
  aetFixture("finished", { kickoff_at: new Date(Date.now() - 3 * 3600000).toISOString(), home_score: 2, away_score: 1 }),
]);
ok(
  "import ultérieur sans détail : informations conservées",
  (await q("select decided_in from public.matches where id=$1", [aetId])).rows[0].decided_in === "extra_time",
);
ok("performance des sources : recalcul sur le temps réglementaire", (await q("select private.refresh_source_performance() n")).rows[0].n === 5);

// Administration du règlement
await as(
  S,
  async () =>
    await expectError("non-administrateur : vue du règlement refusée", () => q("select public.admin_settlement_overview()"), "administrateurs"),
);
await q("insert into public.user_roles (user_id, role) values ($1, 'admin')", [F]);
await as(F, async () => {
  const ov = (await q("select public.admin_settlement_overview() r")).rows[0].r;
  ok(
    "vue du règlement : compteurs par source et value bets",
    ov.predictions.engine.won > 0 && ov.predictions.consensus.lost > 0 && ov.value.won > 0 && Array.isArray(ov.unsettled),
    JSON.stringify(ov).slice(0, 300),
  );
  ok(
    "vue du règlement : rencontres non réglables listées avec le motif",
    ov.unsettled.some((u) => /Score final non transmis/.test(u.note)),
  );
  const sw = (await q("select public.admin_settle_now() r")).rows[0].r;
  ok(
    "balayage manuel : état enregistré et journalisé",
    typeof sw.matches === "number" &&
      sw.lastSweepAt &&
      (await q("select count(*)::int n from public.audit_logs where action='settlement.sweep'")).rows[0].n === 1,
  );
});
await q("delete from public.user_roles where user_id=$1", [F]);

{
  console.log("\nPhase 10 : offres, paiements, reçus, suspension et jeu responsable");
  const mkUser = async (email, name) =>
    (
      await q(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [
        email,
        JSON.stringify({ full_name: name, age_confirmed: "true", terms_accepted: "true" }),
      ])
    ).rows[0].id;
  const U1 = await mkUser("u1@pay.ci", "Koffi");
  const U2 = await mkUser("u2@pay.ci", "Aya");
  const U3 = await mkUser("u3@pay.ci", "Yao");
  const U4 = await mkUser("u4@pay.ci", "Adjoua");
  const U5 = await mkUser("u5@pay.ci", "Kouamé");
  const ADM = await mkUser("admin@pay.ci", "Admin");
  await q("insert into public.user_roles (user_id, role) values ($1, 'admin')", [ADM]);
  const quote = (uid, plan, months) => as(uid, async () => (await q("select public.payment_quote($1, $2) r", [plan, months])).rows[0].r);
  const begin = async (uid, plan, months) => (await q("select public.payment_begin($1, $2, $3) r", [uid, plan, months])).rows[0].r;
  const apply = async (order, outcome, amount, currency = "XOF", source = "webhook") =>
    (await q("select public.payment_apply($1, $2, $3, $4, 'TX-1', 'OM', $5, '{}'::jsonb) r", [order, outcome, amount, currency, source])).rows[0].r;
  const days = (a, b) => (new Date(a) - new Date(b)) / 86400000;

  // Offres et prix (administration)
  await as(
    U1,
    async () =>
      await expectError(
        "non-administrateur : prix refusé",
        () => q(`select public.admin_update_plan('starter', '{"monthly_price_xof": 2000}')`),
        "administrateurs",
      ),
  );
  await as(ADM, async () => {
    await expectError(
      "prix non multiple de 5 refusé",
      () => q(`select public.admin_update_plan('starter', '{"monthly_price_xof": 1999}')`),
      "multiple de 5",
    );
    await expectError(
      "prix inférieur à 100 FCFA refusé",
      () => q(`select public.admin_update_plan('starter', '{"monthly_price_xof": 50}')`),
      "au moins 100",
    );
    await expectError(
      "offre Free payante refusée",
      () => q(`select public.admin_update_plan('free', '{"monthly_price_xof": 100}')`),
      "reste gratuite",
    );
    await expectError(
      "offre Free non retirable",
      () => q(`select public.admin_update_plan('free', '{"active": false}')`),
      "ne peut pas être retirée",
    );
    await expectError("champ non modifiable refusé", () => q(`select public.admin_update_plan('starter', '{"rank": 9}')`), "non modifiable");
    await expectError(
      "quotas incomplets refusés",
      () => q(`select public.admin_update_plan('starter', '{"quotas": {"ai_analyses_per_day": 5}}')`),
      "manquant",
    );
    await expectError(
      "quota hors bornes refusé",
      () =>
        q(
          `select public.admin_update_plan('starter', '{"quotas": {"ai_analyses_per_day": -1, "combinations_per_day": 20, "simulations_per_day": 20, "simulation_max_iterations": 10000, "favorites_max": 50}}')`,
        ),
      "entre 0",
    );
    const st = (await q(`select public.admin_update_plan('starter', '{"monthly_price_xof": 2000, "features": [" Analyses IA ", "Combinaisons"]}') r`))
      .rows[0].r;
    ok("prix Starter fixé, fonctionnalités nettoyées", st.monthly_price_xof === 2000 && st.features[0] === "Analyses IA");
    await q(`select public.admin_update_plan('premium', '{"monthly_price_xof": 5000}')`);
    ok("modification d'offre journalisée", (await q("select count(*)::int n from public.audit_logs where action='plan.update'")).rows[0].n === 2);
    await expectError(
      "modification directe des offres interdite (même administrateur)",
      () => q("update public.plans set monthly_price_xof=10 where id='expert'"),
      "permission denied",
    );
    await expectError(
      "prestataire inconnu refusé",
      () => q(`select public.admin_set_billing_settings('{"provider": "stripe"}')`),
      "valeur autorisée",
    );
    await expectError("durées invalides refusées", () => q(`select public.admin_set_billing_settings('{"durations": [0, 3]}')`), "entre 1 et 24");
    await expectError("durées en double refusées", () => q(`select public.admin_set_billing_settings('{"durations": [3, 3]}')`), "double");
    await expectError("champ légal inconnu refusé", () => q(`select public.admin_set_legal_settings('{"siret": "x"}')`), "inconnu");
    await expectError(
      "champ légal trop long refusé",
      () => q(`select public.admin_set_legal_settings($1)`, [JSON.stringify({ rccm: "x".repeat(81) })]),
      "80 caractères",
    );
    ok(
      "identité légale enregistrée",
      (await q(`select public.admin_set_legal_settings('{"rccm": "CI-ABJ-TEST", "email": "contact@test.ci"}') r`)).rows[0].r.rccm === "CI-ABJ-TEST",
    );
    await expectError(
      "délai de réflexion inférieur à 24 h refusé",
      () => q(`select public.admin_set_rg_settings('{"coolingOffHours": 2}')`),
      "entre 24",
    );
  });
  await as(null, async () => {
    const pub = (await q("select public.get_public_settings() r")).rows[0].r;
    ok(
      "visiteur : identité légale et ressources d'aide lisibles",
      pub.legal.companyName === "GermySoft-Technology" && pub.legal.rccm === "CI-ABJ-TEST" && pub.responsibleGaming.coolingOffHours === 24,
    );
    ok("visiteur : paiement indisponible tant qu'aucun prestataire n'est choisi", pub.billing.available === false);
    await expectError("visiteur : devis interdit", () => q("select public.payment_quote('starter', 1)"), "permission denied");
  });

  // Devis
  ok("devis : durée non proposée refusée", (await quote(U1, "starter", 2)).reason === "duration");
  ok("devis : offre sans prix refusée", (await quote(U1, "expert", 1)).reason === "price");
  ok("devis : offre Free non achetable", (await quote(U1, "free", 1)).reason === "plan");
  const q1 = await quote(U1, "starter", 1);
  ok(
    "devis : nouvelle période de 30 jours, 2 000 FCFA",
    q1.ok && q1.mode === "new" && q1.amount_xof === 2000 && Math.abs(days(q1.period_end, q1.period_start) - 30) < 0.001,
    JSON.stringify(q1),
  );

  // Commande : prestataire requis et connecté
  ok("commande : refusée sans prestataire choisi", (await begin(U1, "starter", 1)).reason === "no_provider");
  await as(ADM, async () => q(`select public.admin_set_billing_settings('{"provider": "cinetpay"}')`));
  ok("commande : refusée si le prestataire n'est pas connecté", (await begin(U1, "starter", 1)).reason === "provider_unavailable");
  await q("select public.payment_record_health('cinetpay', true, 120, 'Identifiants acceptés par CinetPay.')");
  ok(
    "test de connexion réussi : état « connecté » horodaté",
    (await q("select state, last_checked_at from public.provider_status where id='cinetpay'")).rows.every(
      (r) => r.state === "connected" && r.last_checked_at,
    ),
  );
  ok(
    "visiteur : paiement disponible via CinetPay",
    (await as(null, async () => (await q("select public.get_public_settings() r")).rows[0].r.billing)).providerName === "CinetPay",
  );
  await as(U1, async () => {
    await expectError("utilisateur : payment_begin interdit", () => q("select public.payment_begin($1,'starter',1)", [U1]), "permission denied");
    await expectError(
      "utilisateur : payment_apply interdit",
      () => q("select public.payment_apply(gen_random_uuid(),'success',1,'XOF',null,null,'webhook')"),
      "permission denied",
    );
    await expectError(
      "utilisateur : test de connexion forcé interdit",
      () => q("select public.payment_record_health('cinetpay', true, 1, 'x')"),
      "permission denied",
    );
  });
  const b1 = await begin(U1, "starter", 1);
  ok(
    "commande créée : référence, montant et acheteur",
    b1.ok &&
      /^GSP[A-Z0-9]{17}$/.test(b1.order.reference) &&
      b1.order.amount_xof === 2000 &&
      b1.order.buyer_email === "u1@pay.ci" &&
      b1.order.status === "created",
  );
  await q("select public.payment_set_checkout($1, true, 'https://checkout.cinetpay.com/payment/abc', 'tok', null)", [b1.order.id]);
  ok(
    "page de paiement enregistrée : commande en attente",
    (await q("select status, checkout_url from public.payment_orders where id=$1", [b1.order.id])).rows[0].status === "pending",
  );

  // Montant différent : aucun accès accordé
  const bBad = await begin(U1, "starter", 1);
  await q("select public.payment_set_checkout($1, true, 'https://x', null, null)", [bBad.order.id]);
  const rBad = await apply(bBad.order.id, "success", 1000);
  ok(
    "montant différent : commande refusée, aucun abonnement",
    rBad.reason === "mismatch" && (await as(U1, async () => (await q("select public.get_my_account() a")).rows[0].a.plan.id)) === "free",
  );
  ok(
    "montant différent : anomalie journalisée",
    (await q("select count(*)::int n from public.audit_logs where action='payment.mismatch'")).rows[0].n === 1,
  );
  ok("devise différente refusée", (await apply((await begin(U1, "starter", 1)).order.id, "success", 2000, "USD")).reason === "mismatch");

  // Paiement confirmé
  ok("paiement en attente : rien n'est accordé", (await apply(b1.order.id, "pending", null)).status === "pending");
  const r1 = await apply(b1.order.id, "success", 2000);
  ok("paiement confirmé : reçu numéroté", r1.status === "paid" && /^REC-\d{4}-000001$/.test(r1.receipt), JSON.stringify(r1));
  const acc1 = await as(U1, async () => (await q("select public.get_my_account() a")).rows[0].a);
  ok(
    "paiement confirmé : offre Starter active 30 jours",
    acc1.plan.id === "starter" && Math.abs(days(acc1.subscription.current_period_end, new Date()) - 30) < 0.01,
  );
  ok(
    "paiement confirmé : notification au compte",
    (await q("select count(*)::int n from public.notifications where user_id=$1 and title='Paiement reçu'", [U1])).rows[0].n === 1,
  );
  ok("paiement confirmé : journalisé", (await q("select count(*)::int n from public.audit_logs where action='payment.paid'")).rows[0].n === 1);
  const again = await apply(b1.order.id, "success", 2000, "XOF", "confirm");
  ok(
    "seconde confirmation : sans effet (idempotent)",
    again.unchanged === true && (await q("select count(*)::int n from public.receipts")).rows[0].n === 1,
  );
  ok("échec signalé après paiement : sans effet", (await apply(b1.order.id, "failed", null)).unchanged === true);
  ok(
    "événements de paiement conservés",
    (await q("select count(*)::int n from public.payment_events where order_id=$1", [b1.order.id])).rows[0].n === 5,
  );

  // Prolongation de la même offre
  const end1 = acc1.subscription.current_period_end;
  const qx = await quote(U1, "starter", 3);
  ok("devis : même offre, période ajoutée à l'échéance", qx.mode === "extend" && Math.abs(days(qx.period_end, end1) - 90) < 0.001);
  const bx = await begin(U1, "starter", 3);
  const rx = await apply(bx.order.id, "success", 6000);
  const acc2 = await as(U1, async () => (await q("select public.get_my_account() a")).rows[0].a);
  ok(
    "prolongation : échéance repoussée de 90 jours, reçu 2",
    rx.status === "paid" && Math.abs(days(acc2.subscription.current_period_end, end1) - 90) < 0.001 && /000002$/.test(rx.receipt),
  );

  // Montée d'offre : jours restants convertis au prorata des prix
  const qu = await quote(U1, "premium", 1);
  const remaining = days(acc2.subscription.current_period_end, new Date());
  ok(
    "devis : montée d'offre avec conversion des jours restants",
    qu.mode === "upgrade" && Math.abs(qu.credit_days - Math.floor((remaining * 2000) / 5000)) <= 1,
    JSON.stringify(qu),
  );
  const bu = await begin(U1, "premium", 1);
  const ru = await apply(bu.order.id, "success", 5000);
  const acc3 = await as(U1, async () => (await q("select public.get_my_account() a")).rows[0].a);
  ok(
    "montée d'offre : Premium immédiat, 30 jours + jours convertis",
    ru.mode === "upgrade" &&
      acc3.plan.id === "premium" &&
      Math.abs(days(acc3.subscription.current_period_end, new Date()) - (30 + qu.credit_days)) < 1.01,
  );
  ok(
    "montée d'offre : ancienne période clôturée",
    (await q("select count(*)::int n from public.subscriptions where user_id=$1 and status in ('active','trialing','past_due')", [U1])).rows[0].n ===
      1,
  );
  ok("devis : offre inférieure refusée avant l'échéance", (await quote(U1, "starter", 1)).reason === "downgrade");

  // Isolation des données de paiement
  await as(U2, async () => {
    ok(
      "autre utilisateur : ne voit ni commandes ni reçus",
      (await q("select id from public.payment_orders")).rows.length === 0 && (await q("select id from public.receipts")).rows.length === 0,
    );
  });
  await as(U1, async () => {
    ok(
      "utilisateur : voit ses commandes et ses reçus",
      (await q("select id from public.payment_orders")).rows.length === 5 && (await q("select id from public.receipts")).rows.length === 3,
    );
    ok("utilisateur : ne voit pas le détail des événements", (await q("select id from public.payment_events")).rows.length === 0);
    await expectError(
      "utilisateur : ne peut pas modifier une commande",
      () => q("update public.payment_orders set status='paid'"),
      "permission denied",
    );
    await expectError(
      "utilisateur : ne peut pas créer de reçu",
      () =>
        q(
          "insert into public.receipts (number, order_id, seller, buyer, lines, total_xof, provider) values ('x', gen_random_uuid(), '{}', '{}', '[]', 1, 'x')",
        ),
      "permission denied",
    );
  });
  await expectError("reçu non modifiable", () => q("update public.receipts set total_xof = 1"), "ne peut pas être modifié");
  await expectError("reçu non supprimable", () => q("delete from public.receipts"), "ne peut pas être supprimé");

  // Remboursement (enregistré par un administrateur)
  await as(
    U2,
    async () =>
      await expectError(
        "non-administrateur : remboursement refusé",
        () => q("select public.admin_payment_refund($1, 'x')", [bu.order.id]),
        "administrateurs",
      ),
  );
  await as(ADM, async () => {
    await expectError("remboursement sans motif refusé", () => q("select public.admin_payment_refund($1, ' ')", [bu.order.id]), "motif");
    await expectError(
      "remboursement d'une commande non payée refusé",
      () => q("select public.admin_payment_refund($1, 'x')", [bBad.order.id]),
      "payée",
    );
    const rf = (await q("select public.admin_payment_refund($1, 'Remboursement CinetPay n° 42') r", [bu.order.id])).rows[0].r;
    ok("remboursement : période retirée", rf.subscription_revoked === true);
    const ov = (await q("select public.admin_billing_overview(30) r")).rows[0].r;
    ok(
      "vue d'ensemble : montants mesurés sur les commandes réelles",
      ov.paid.count === 2 && ov.paid.amount_xof === 8000 && ov.refunded.amount_xof === 5000 && ov.by_status.failed === 2,
      JSON.stringify(ov).slice(0, 400),
    );
    const ud = (await q("select public.admin_user_detail($1) r", [U1])).rows[0].r;
    ok(
      "fiche utilisateur : commandes, abonnements et journal",
      ud.orders.length === 5 && ud.subscriptions.length >= 3 && ud.profile.email === "u1@pay.ci" && !("quote" in ud.orders[0]),
    );
  });
  ok(
    "après remboursement : retour à l'offre Free",
    (await as(U1, async () => (await q("select public.get_my_account() a")).rows[0].a.plan.id)) === "free",
  );
  await as(
    U1,
    async () =>
      await expectError("non-administrateur : fiche utilisateur refusée", () => q("select public.admin_user_detail($1)", [U2]), "administrateurs"),
  );

  // Auto-exclusion : aucun achat
  await as(U2, async () => q("update public.responsible_gaming set self_excluded_until = now() + interval '3 days' where user_id=$1", [U2]));
  ok("auto-exclusion : devis refusé", (await quote(U2, "starter", 1)).reason === "self_excluded");
  ok("auto-exclusion : commande refusée", (await begin(U2, "starter", 1)).reason === "self_excluded");
  ok("auto-exclusion : suppression du compte refusée", (await q("select public.account_deletion_check($1) r", [U2])).rows[0].r.ok === false);
  ok("compte ordinaire : suppression possible", (await q("select public.account_deletion_check($1) r", [U4])).rows[0].r.ok === true);
  ok("compte administrateur : suppression refusée", (await q("select public.account_deletion_check($1) r", [ADM])).rows[0].r.ok === false);

  // Jeu responsable : délai de réflexion et temps mesuré par le serveur
  await as(U3, async () => {
    let rg = (await q("select public.rg_set_limits(30, 60) r")).rows[0].r;
    ok(
      "limite ajoutée : effet immédiat",
      rg.daily_session_limit_minutes === 60 && rg.reality_check_minutes === 30 && rg.pending_effective_at === null,
    );
    rg = (await q("select public.rg_set_limits(30, 30) r")).rows[0].r;
    ok("limite resserrée : effet immédiat", rg.daily_session_limit_minutes === 30);
    rg = (await q("select public.rg_set_limits(15, 120) r")).rows[0].r;
    ok(
      "limite relevée : différée de 24 h",
      rg.daily_session_limit_minutes === 30 &&
        rg.pending_daily_limit_minutes === 120 &&
        Math.abs(days(rg.pending_effective_at, new Date()) - 1) < 0.01 &&
        rg.reality_check_minutes === 15,
    );
    await expectError(
      "assouplissement direct refusé",
      () => q("update public.responsible_gaming set daily_session_limit_minutes = 240 where user_id=$1", [U3]),
      "délai de réflexion",
    );
    await expectError(
      "retrait direct de la limite refusé",
      () => q("update public.responsible_gaming set daily_session_limit_minutes = null where user_id=$1", [U3]),
      "délai de réflexion",
    );
    await expectError(
      "échéance du délai non modifiable",
      () => q("update public.responsible_gaming set pending_effective_at = now() where user_id=$1", [U3]),
      "permission denied",
    );
    ok(
      "resserrement direct accepté",
      (await q("update public.responsible_gaming set daily_session_limit_minutes = 20 where user_id=$1 returning user_id", [U3])).rows.length === 1,
    );
    ok("annulation de l'assouplissement", (await q("select public.rg_cancel_pending() r")).rows[0].r.pending_effective_at === null);
    ok("retrait de la limite : différé", (await q("select public.rg_set_limits(null, null) r")).rows[0].r.daily_session_limit_minutes === 20);
    await expectError("rappel hors bornes refusé", () => q("select public.rg_set_limits(5, null)"), "entre 15 et 240");
  });
  await db.exec("select set_config('gsp.rg_apply', 'on', false)");
  await q("update public.responsible_gaming set pending_effective_at = now() - interval '1 minute' where user_id=$1", [U3]);
  await db.exec("select set_config('gsp.rg_apply', 'off', false)");
  await as(U3, async () => {
    const hb = (await q("select public.rg_heartbeat() r")).rows[0].r;
    ok("délai écoulé : limite retirée au battement suivant", hb.limit === null && hb.minutes === 1);
    ok("battements rapprochés : une seule minute comptée", (await q("select public.rg_heartbeat() r")).rows[0].r.minutes === 1);
    await expectError(
      "utilisateur : temps d'utilisation non modifiable",
      () => q("update public.usage_minutes set minutes = 0"),
      "permission denied",
    );
  });
  await q("update public.usage_minutes set last_beat_at = now() - interval '2 minutes' where user_id=$1", [U3]);
  await as(U3, async () => {
    ok("minute suivante comptée", (await q("select public.rg_heartbeat() r")).rows[0].r.minutes === 2);
    await q("select public.rg_set_limits(null, 15)");
  });
  await q("update public.usage_minutes set minutes = 15 where user_id=$1", [U3]);
  await as(U3, async () => {
    const hb = (await q("select public.rg_heartbeat() r")).rows[0].r;
    ok("limite quotidienne atteinte signalée", hb.reached === true && hb.limit === 15);
    const cq = (await q("select public.consume_quota('combinations_per_day') r")).rows[0].r;
    ok("limite quotidienne atteinte : quotas refusés par le serveur", cq.allowed === false && cq.reason === "daily_limit");
    ok("compte : minutes du jour renvoyées", (await q("select public.get_my_account() a")).rows[0].a.minutes_today >= 15);
  });
  await q("update public.usage_minutes set minutes = 0 where user_id=$1", [U3]);

  // Suspension
  await as(ADM, async () => {
    await expectError("suspension sans motif refusée", () => q("select public.admin_set_suspension($1, true, '')", [U3]), "motif");
    await expectError("auto-suspension refusée", () => q("select public.admin_set_suspension($1, true, 'x')", [ADM]), "propre compte");
    await q("select public.admin_set_suspension($1, true, 'Fraude au paiement')", [U3]);
  });
  await q("insert into public.user_roles (user_id, role) values ($1, 'admin')", [U4]);
  await as(
    ADM,
    async () =>
      await expectError(
        "suspension d'un administrateur refusée",
        () => q("select public.admin_set_suspension($1, true, 'x')", [U4]),
        "rôle administrateur",
      ),
  );
  await q("delete from public.user_roles where user_id=$1", [U4]);
  const ban = (await q("select banned_until > now() + interval '50 years' b from auth.users where id=$1", [U3])).rows[0].b;
  ok("suspension : connexion bloquée par Supabase Auth", ban === true);
  await as(U3, async () => {
    const a = (await q("select public.get_my_account() a")).rows[0].a;
    ok("suspension : motif visible par l'utilisateur", a.profile.suspended_at && a.profile.suspended_reason === "Fraude au paiement");
    ok("suspension : quotas refusés", (await q("select public.consume_quota('combinations_per_day') r")).rows[0].r.reason === "suspended");
    await expectError(
      "suspension : levée par l'utilisateur impossible",
      () => q("update public.profiles set suspended_at = null where id=$1", [U3]),
      "permission denied",
    );
  });
  ok("suspension : achat refusé", (await quote(U3, "starter", 1)).reason === "suspended");
  await as(ADM, async () => q("select public.admin_set_suspension($1, false)", [U3]));
  ok(
    "réactivation : connexion rétablie et journalisée",
    (await q("select banned_until from auth.users where id=$1", [U3])).rows[0].banned_until === null &&
      (await q("select count(*)::int n from public.audit_logs where action in ('user.suspend','user.reactivate')")).rows[0].n === 2,
  );

  // Vérification planifiée et maintenance
  const bp = await begin(U4, "starter", 1);
  await q("select public.payment_set_checkout($1, true, 'https://x', null, null)", [bp.order.id]);
  await q("update public.payment_orders set created_at = now() - interval '5 minutes' where id=$1", [bp.order.id]);
  ok(
    "vérification planifiée : commande en attente proposée",
    (await q("select id from public.payment_orders_to_reconcile(10)")).rows.some((r) => r.id === bp.order.id),
  );
  await apply(bp.order.id, "pending", null, "XOF", "reconcile");
  ok(
    "vérification planifiée : commande vérifiée écartée pendant 10 minutes",
    !(await q("select id from public.payment_orders_to_reconcile(10)")).rows.some((r) => r.id === bp.order.id),
  );
  await q("update public.payment_orders set created_at = now() - interval '25 hours' where id=$1", [bp.order.id]);
  await as(ADM, async () => {
    await q("select public.admin_set_plan($1, 'premium', now() + interval '2 days')", [U2]);
    await q("select public.admin_set_plan($1, 'starter', now() + interval '1 day')", [U4]);
    await q("select public.admin_set_plan($1, 'starter', now() + interval '2 days')", [U5]);
  });
  await q("update public.subscriptions set current_period_end = now() - interval '1 hour' where user_id=$1 and status='active'", [U4]);
  const mt = (await q("select private.run_billing_maintenance() r")).rows[0].r;
  ok(
    "maintenance : échéance passée → offre Free et notification",
    mt.expired === 1 &&
      (await q("select plan_id from public.subscriptions where user_id=$1 and status='active'", [U4])).rows[0].plan_id === "free" &&
      (await q("select count(*)::int n from public.notifications where user_id=$1 and title='Offre arrivée à échéance'", [U4])).rows[0].n === 1,
  );
  ok(
    "maintenance : rappel avant échéance, jamais pendant une auto-exclusion",
    mt.reminded === 1 &&
      (await q("select count(*)::int n from public.notifications where user_id=$1 and title='Votre offre arrive à échéance'", [U5])).rows[0].n ===
        1 &&
      (await q("select count(*)::int n from public.notifications where user_id=$1 and title='Votre offre arrive à échéance'", [U2])).rows[0].n === 0,
    JSON.stringify(mt),
  );
  ok("maintenance : rappel non répété", (await q("select private.run_billing_maintenance() r")).rows[0].r.reminded === 0);
  ok(
    "maintenance : commande non payée expirée",
    mt.orders_expired >= 1 && (await q("select status from public.payment_orders where id=$1", [bp.order.id])).rows[0].status === "expired",
  );
  ok(
    "maintenance : état de la dernière exécution enregistré",
    await q("select value from public.app_settings where key='billing_state'").then(
      (r) => r.rows[0].value.reminded === 0 && Boolean(r.rows[0].value.at),
    ),
  );
}

console.log("\nPrix par durée et promotions");
{
  const PW1 = (
    await q(
      `insert into auth.users (email, raw_user_meta_data) values ('w1@price.ci', '{"full_name":"Wilfried","age_confirmed":"true","terms_accepted":"true"}') returning id`,
    )
  ).rows[0].id;
  const PADM = (
    await q(
      `insert into auth.users (email, raw_user_meta_data) values ('padmin@price.ci', '{"full_name":"Admin prix","age_confirmed":"true","terms_accepted":"true"}') returning id`,
    )
  ).rows[0].id;
  await q("insert into public.user_roles (user_id, role) values ($1, 'admin')", [PADM]);
  const quoteAs = (uid, plan, months) => as(uid, async () => (await q("select public.payment_quote($1, $2) r", [plan, months])).rows[0].r);
  const iso = (ms) => new Date(Date.now() + ms).toISOString();
  const HOUR = 3600e3;
  const DAY = 86400e3;

  await as(
    PW1,
    async () =>
      await expectError(
        "prix par durée : non-administrateur refusé",
        () => q(`select public.admin_set_plan_prices('expert', '{"12": 500000}')`),
        "administrateurs",
      ),
  );
  await as(PADM, async () => {
    await expectError("durée hors plage refusée", () => q(`select public.admin_set_plan_prices('expert', '{"30": 500000}')`), "Durée invalide");
    await expectError("prix non multiple de 5 refusé", () => q(`select public.admin_set_plan_prices('expert', '{"12": 500001}')`), "multiple de 5");
    await expectError("prix inférieur à 100 FCFA refusé", () => q(`select public.admin_set_plan_prices('expert', '{"3": 50}')`), "au moins 100");
    await expectError("prix non entier refusé", () => q(`select public.admin_set_plan_prices('expert', '{"3": 130000.5}')`), "entier");
    await expectError("offre Free refusée", () => q(`select public.admin_set_plan_prices('free', '{"1": 100}')`), "reste gratuite");
    const set = (await q(`select public.admin_set_plan_prices('expert', '{"3": 130000, "12": 500000}') r`)).rows[0].r;
    ok("prix 3 et 12 mois enregistrés pour Expert", set.length === 2 && set[1].price_xof === 500000, JSON.stringify(set));
    ok("saisie par durée journalisée", (await q("select count(*)::int n from public.audit_logs where action='plan.prices'")).rows[0].n >= 1);
    await expectError(
      "promotion : remise nulle refusée",
      () => q(`select public.admin_create_promotion('expert', null, 0, 'Test', $1, $2)`, [iso(-HOUR), iso(DAY)]),
      "entre 1 et 90",
    );
    await expectError(
      "promotion : remise supérieure à 90 % refusée",
      () => q(`select public.admin_create_promotion('expert', null, 95, 'Test', $1, $2)`, [iso(-HOUR), iso(DAY)]),
      "entre 1 et 90",
    );
    await expectError(
      "promotion : période inversée refusée",
      () => q(`select public.admin_create_promotion('expert', null, 10, 'Test', $1, $2)`, [iso(DAY), iso(-HOUR)]),
      "Période invalide",
    );
    await expectError(
      "promotion : fin déjà passée refusée",
      () => q(`select public.admin_create_promotion('expert', null, 10, 'Test', $1, $2)`, [iso(-2 * DAY), iso(-DAY)]),
      "futur",
    );
    await expectError(
      "promotion : libellé vide refusé",
      () => q(`select public.admin_create_promotion('expert', null, 10, '  ', $1, $2)`, [iso(-HOUR), iso(DAY)]),
      "Libellé",
    );
    await expectError(
      "promotion : durée hors plage refusée",
      () => q(`select public.admin_create_promotion('expert', 30, 10, 'Test', $1, $2)`, [iso(-HOUR), iso(DAY)]),
      "Durée de la promotion",
    );
  });
  const PROMO_ALL = await as(
    PADM,
    async () =>
      (await q(`select public.admin_create_promotion('expert', null, 20, 'Offre de lancement', $1, $2) r`, [iso(-HOUR), iso(DAY)])).rows[0].r,
  );
  const PROMO_3 = await as(
    PADM,
    async () => (await q(`select public.admin_create_promotion('expert', 3, 50, 'Trois mois', $1, $2) r`, [iso(-HOUR), iso(DAY)])).rows[0].r,
  );
  const listed = await as(PADM, async () => (await q("select public.admin_list_promotions() r")).rows[0].r);
  ok("administrateur : liste des promotions", listed.length >= 2 && listed.some((p) => p.id === PROMO_3 && p.months === 3));

  const qe = await quoteAs(PW1, "expert", 12);
  ok(
    "devis 12 mois : prix saisi, sans remise",
    qe.ok === true && qe.amount_xof === 400000 && qe.base_amount_xof === 500000 && qe.discount_xof === 100000 && qe.unit_price_xof === 33333,
    JSON.stringify(qe),
  );
  ok("devis 1 mois sans prix : achat bloqué", (await quoteAs(PW1, "expert", 1)).reason === "price");
  const q3 = await quoteAs(PW1, "expert", 3);
  ok(
    "remise de 50 % limitée à 3 mois : la meilleure remise s'applique",
    q3.amount_xof === 65000 && q3.promo_percent === 50 && q3.promo_label === "Trois mois",
    JSON.stringify(q3),
  );
  ok("promotion de 3 mois sans effet sur 12 mois", (await quoteAs(PW1, "expert", 12)).promo_percent === 20);
  ok(
    "arrondi : multiple de 5 inférieur, 100 FCFA au minimum",
    (await q("select private.discounted(1005, 10) a, private.discounted(150, 90) b")).rows[0].a === 900 &&
      (await q("select private.discounted(1005, 10) a, private.discounted(150, 90) b")).rows[0].b === 100,
  );

  await as(PADM, async () => await q("select public.admin_end_promotion($1)", [PROMO_3]));
  const q3b = await quoteAs(PW1, "expert", 3);
  ok("promotion arrêtée : la remise restante s'applique", q3b.amount_xof === 104000 && q3b.promo_percent === 20, JSON.stringify(q3b));
  const FUTURE = await as(
    PADM,
    async () => (await q(`select public.admin_create_promotion('expert', null, 5, 'À venir', $1, $2) r`, [iso(DAY), iso(2 * DAY)])).rows[0].r,
  );
  await as(PADM, async () => await q("select public.admin_end_promotion($1)", [FUTURE]));
  ok("promotion à venir supprimée", (await q("select count(*)::int n from public.promotions where id=$1", [FUTURE])).rows[0].n === 0);
  ok(
    "promotion en cours arrêtée : toujours présente, datée à maintenant",
    (await q("select count(*)::int n from public.promotions where id=$1 and ends_at <= now()", [PROMO_3])).rows[0].n === 1,
  );

  // Journal de paris : entrées privées, ajout et suppression seulement avant le coup d'envoi
  console.log("\nJournal de paris");
  const PJ2 = (
    await q(
      `insert into auth.users (email, raw_user_meta_data) values ('j2@price.ci', '{"full_name":"Journal","age_confirmed":"true","terms_accepted":"true"}') returning id`,
    )
  ).rows[0].id;
  await db.exec(`
    insert into public.matches (id, sport_id, competition_id, kickoff_at, home_team_id, away_team_id, status, home_score, away_score, decided_in)
      select '00000000-0000-0000-0000-0000000000f3','football', competition_id, now() - interval '3 hours', home_team_id, away_team_id, 'finished', 2, 0, 'regular'
        from public.matches where id='00000000-0000-0000-0000-0000000000f1';
  `);
  const refusedBy = async (fn) => {
    try {
      await fn();
      return false;
    } catch {
      return true;
    }
  };
  let betId = null;
  await as(PW1, async () => {
    const inserted = await q(
      "insert into public.bets_journal (match_id, market, selection, odds, stake, note) values ('00000000-0000-0000-0000-0000000000f1','FT_1X2','home',2.10,5000,'test') returning id, user_id",
    );
    betId = inserted.rows[0].id;
    ok("analyste : entrée ajoutée avant le coup d'envoi, à son nom", inserted.rows[0].user_id === PW1);
    const mine = (await q("select public.get_bet_journal() r")).rows[0].r;
    ok("analyste : journal renvoie sa sélection avec les faits du match", mine.length === 1 && mine[0].home_name === "Équipe test 1" && mine[0].odds === 2.1);
    ok(
      "analyste : refus d'un match déjà commencé",
      await refusedBy(() => q("insert into public.bets_journal (match_id, market, selection, odds, stake) values ('00000000-0000-0000-0000-0000000000f2','FT_1X2','away',3.0,1000)")),
    );
    ok(
      "analyste : refus d'un match terminé",
      await refusedBy(() => q("insert into public.bets_journal (match_id, market, selection, odds, stake) values ('00000000-0000-0000-0000-0000000000f3','FT_1X2','away',3.0,1000)")),
    );
    ok(
      "analyste : refus d'une issue inconnue du 1X2",
      await refusedBy(() => q("insert into public.bets_journal (match_id, market, selection, odds, stake) values ('00000000-0000-0000-0000-0000000000f1','FT_1X2','over',2.0,1000)")),
    );
    ok(
      "analyste : refus d'une cote ou d'une mise hors bornes",
      (await refusedBy(() => q("insert into public.bets_journal (match_id, market, selection, odds, stake) values ('00000000-0000-0000-0000-0000000000f1','FT_1X2','draw',1.0,1000)"))) &&
        (await refusedBy(() => q("insert into public.bets_journal (match_id, market, selection, odds, stake) values ('00000000-0000-0000-0000-0000000000f1','FT_1X2','draw',3.0,0)"))),
    );
  });
  await as(PJ2, async () => {
    ok("autre compte : entrées d'un analyste invisibles", (await q("select count(*)::int n from public.bets_journal")).rows[0].n === 0);
    ok("autre compte : journal vide", (await q("select public.get_bet_journal() r")).rows[0].r.length === 0);
    ok(
      "autre compte : suppression de l'entrée d'autrui sans effet",
      (await q("delete from public.bets_journal where id=$1", [betId])).rowCount === 0,
    );
  });
  await as(PW1, async () => {
    ok("analyste : suppression avant le coup d'envoi autorisée", (await q("delete from public.bets_journal where id=$1", [betId])).rowCount === 1);
  });
  await db.exec("insert into public.bets_journal (match_id, market, selection, odds, stake, user_id) values ('00000000-0000-0000-0000-0000000000f1','FT_1X2','draw',3.2,500, '" + PW1 + "')");
  const lockedId = (await q("select id from public.bets_journal where user_id=$1 limit 1", [PW1])).rows[0].id;
  await db.exec("update public.matches set status='finished', home_score=1, away_score=1, decided_in='regular', kickoff_at=now() - interval '1 hour' where id='00000000-0000-0000-0000-0000000000f1'");
  await as(PW1, async () => {
    ok("analyste : suppression refusée une fois le match commencé", (await q("delete from public.bets_journal where id=$1", [lockedId])).rowCount === 0);
  });

  // Fraîcheur des synchronisations : aucun visiteur, et pour un compte, seulement les dates (pas d'erreur fournisseur)
  await q("insert into public.sync_runs (provider_id, job, status, finished_at, error) values ((select id from public.provider_status limit 1), 'fixtures', 'failed', now(), 'secret fournisseur')");
  await as(null, async () => {
    let refused = false;
    try {
      await q("select public.get_sync_freshness() r");
    } catch (e) {
      refused = /permission denied/i.test(String(e.message));
    }
    ok("visiteur : fraîcheur des synchronisations refusée (permission)", refused);
  });
  await as(PW1, async () => {
    const rows = (await q("select public.get_sync_freshness() r")).rows[0].r;
    const fx = rows.find((r) => r.job === "fixtures");
    ok("compte : dernier échec de calendrier visible", Boolean(fx && fx.last_failure_at));
    ok("compte : aucun message d'erreur exposé", rows.every((r) => !("error" in r) && !JSON.stringify(r).includes("secret fournisseur")));
  });

  // Promotions publiques : fonction en lecture seule, sans identifiant ni auteur, promotions en cours uniquement
  await as(null, async () => {
    const pubPromos = (await q("select public.get_public_promotions() r")).rows[0].r;
    ok(
      "visiteur : promotion en cours visible",
      pubPromos.some((p) => p.plan_id === "expert" && p.percent === 20 && p.months === null),
    );
    ok("visiteur : promotion arrêtée absente", !pubPromos.some((p) => p.months === 3));
    ok("visiteur : promotion à venir absente", !pubPromos.some((p) => p.label === "À venir"));
    ok(
      "visiteur : aucun identifiant ni auteur exposé",
      pubPromos.every((p) => !("id" in p) && !("created_by" in p)),
    );
    await expectError("visiteur : table des promotions interdite", () => q("select count(*) from public.promotions"), "permission denied");
  });

  await as(PW1, async () => {
    ok("utilisateur : grille des prix lisible", (await q("select count(*)::int n from public.plan_prices where plan_id='expert'")).rows[0].n === 2);
    ok("utilisateur : promotions non lisibles", (await q("select count(*)::int n from public.promotions")).rows[0].n === 0);
    ok("utilisateur : liste des promotions vide", (await q("select public.admin_list_promotions() r")).rows[0].r.length === 0);
    await expectError(
      "utilisateur : écriture directe des prix interdite",
      () => q("insert into public.plan_prices (plan_id, months, price_xof) values ('expert', 1, 1000)"),
      "permission denied",
    );
  });
  ok("compatibilité : offre sans prix par durée = prix mensuel × durée", (await quoteAs(PW1, "starter", 3)).amount_xof === 6000);

  await as(PADM, async () => await q("select public.admin_set_plan_prices('expert', '{}')"));
  ok("prix retirés : sans prix d'un mois, la durée affiche « Prix à venir »", (await quoteAs(PW1, "expert", 3)).reason === "price");
}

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

// ── Garde : toute fonction SECURITY DEFINER ouverte aux connectés vérifie son appelant ──
// Une fonction publique (schéma public) exécutable par « authenticated » doit contrôler
// private.is_admin() ou auth.uid() dans son corps. Les deux exceptions ci-dessous sont
// des lectures publiques volontaires, sans donnée personnelle ni paramètre.
const PUBLIC_BY_DESIGN = new Set(["get_public_settings", "get_public_promotions"]);
const exposed = (
  await q(`
  select p.proname, (p.prosrc ~* 'private\\.is_admin\\(' or p.prosrc ~* 'auth\\.uid\\(\\)') as checks_caller
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prosecdef and has_function_privilege('authenticated', p.oid, 'EXECUTE')`)
).rows;
// Réglages : ces fonctions délèguent à private.save_settings, qui contrôle private.is_admin().
const DELEGATES_TO_SAVE_SETTINGS = new Set([
  "admin_set_alert_settings",
  "admin_set_billing_settings",
  "admin_set_email_settings",
  "admin_set_legal_settings",
  "admin_set_live_settings",
  "admin_set_rg_settings",
]);
const saveSettingsChecks =
  (
    await q(
      `select (prosrc ~* 'private\\.is_admin\\(') as ok from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'save_settings'`,
    )
  ).rows[0]?.ok === true;
ok("réglages administrateur : private.save_settings contrôle l'administrateur", saveSettingsChecks);
const unchecked = exposed
  .filter((r) => !r.checks_caller && !PUBLIC_BY_DESIGN.has(r.proname) && !(DELEGATES_TO_SAVE_SETTINGS.has(r.proname) && saveSettingsChecks))
  .map((r) => r.proname);
ok(`fonctions SECURITY DEFINER connectées : contrôle de l'appelant (${exposed.length} vérifiées)`, unchecked.length === 0, unchecked.join(", "));
const anonExposed = (
  await q(`
  select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'EXECUTE')`)
).rows.map((r) => r.proname);
ok(
  "fonctions SECURITY DEFINER ouvertes aux visiteurs : liste blanche uniquement",
  anonExposed.every((n) => PUBLIC_BY_DESIGN.has(n)),
  anonExposed.join(", "),
);

  // Alertes de cotes : privées, plafond de 20 actives, déclenchement unique via private.notify
  console.log("\nAlertes de cotes");
  await db.exec(`
    insert into public.matches (id, sport_id, competition_id, kickoff_at, home_team_id, away_team_id, status)
      select '00000000-0000-0000-0000-0000000000f4','football', competition_id, now() + interval '2 days', home_team_id, away_team_id, 'scheduled'
        from public.matches where id='00000000-0000-0000-0000-0000000000f2';
  `);
  const refusedBy = async (fn) => {
    try {
      await fn();
      return false;
    } catch {
      return true;
    }
  };
  const PAL = (await q(`insert into auth.users (email, raw_user_meta_data) values ('al@test.ci', '{"full_name":"Alertes","age_confirmed":"true","terms_accepted":"true"}') returning id`)).rows[0].id;
  await as(PAL, async () => {
    const first = await q(
      "insert into public.odds_alerts (match_id, selection, direction, threshold) values ('00000000-0000-0000-0000-0000000000f4','home','at_least',2.00) returning id",
    );
    ok("analyste : alerte créée sur un match à venir, à son nom", first.rows.length === 1);
    for (let i = 0; i < 19; i++) {
      await q("insert into public.odds_alerts (match_id, selection, direction, threshold) values ('00000000-0000-0000-0000-0000000000f4','away','at_most',2.50)");
    }
    ok(
      "analyste : refus de la 21e alerte active",
      await refusedBy(() => q("insert into public.odds_alerts (match_id, selection, direction, threshold) values ('00000000-0000-0000-0000-0000000000f4','draw','at_least',3.00)")),
    );
    ok(
      "analyste : refus d'une alerte sur un match déjà commencé",
      await refusedBy(() => q("insert into public.odds_alerts (match_id, selection, direction, threshold) values ('00000000-0000-0000-0000-0000000000f3','home','at_least',2.00)")),
    );
  });
  await as(A, async () => {
    const seen = (await q("select count(*)::int n from public.odds_alerts where user_id = $1", [PAL])).rows[0].n;
    ok("autre utilisateur : alertes d'un tiers invisibles", seen === 0);
  });

  await db.exec(`
    insert into public.odds_snapshots (match_id, market, selection, bookmaker, odds, observed_at, source)
      values ('00000000-0000-0000-0000-0000000000f4','FT_1X2','home','alerte-test',2.40,now(),'test');
  `);
  const sent = (await q("select private.check_odds_alerts() n")).rows[0].n;
  ok("vérification : alerte « au moins » déclenchée par une cote atteinte", sent >= 1);
  const notif = (
    await q("select count(*)::int n from public.notifications where user_id = $1 and dedup_key like 'odds-alert:%'", [PAL])
  ).rows[0].n;
  ok("vérification : une notification de cote créée par alerte déclenchée", notif >= 1);
  const stillActive = (
    await q("select count(*)::int n from public.odds_alerts where user_id = $1 and selection = 'home' and active", [PAL])
  ).rows[0].n;
  ok("alerte déclenchée : désactivée et horodatée", stillActive === 0);
  await q("select private.check_odds_alerts()");
  const notifAgain = (
    await q("select count(*)::int n from public.notifications where user_id = $1 and dedup_key like 'odds-alert:%'", [PAL])
  ).rows[0].n;
  ok("nouvelle vérification : aucune notification en double", notifAgain === notif);
  const stillWaiting = (
    await q("select count(*)::int n from public.odds_alerts where user_id = $1 and selection = 'away' and active", [PAL])
  ).rows[0].n;
  ok("alerte « au plus » non atteinte : reste active", stillWaiting === 19);

  // Notes personnelles : privées par utilisateur, longueur bornée
  console.log("\nNotes personnelles");
  await as(PAL, async () => {
    await q("insert into public.match_notes (match_id, body) values ('00000000-0000-0000-0000-0000000000f4', 'Blessure annoncée à vérifier')");
    ok("analyste : note créée à son nom", (await q("select count(*)::int n from public.match_notes where match_id = '00000000-0000-0000-0000-0000000000f4'")).rows[0].n === 1);
    ok("analyste : note vide refusée", await refusedBy(() => q("insert into public.match_notes (match_id, body) values ('00000000-0000-0000-0000-0000000000f2', '   ')")));
    ok("analyste : note de plus de 1000 caractères refusée", await refusedBy(() => q("insert into public.match_notes (match_id, body) values ('00000000-0000-0000-0000-0000000000f2', $1)", ["x".repeat(1001)])));
  });
  await as(A, async () => {
    const seen = (await q("select count(*)::int n from public.match_notes where user_id = $1", [PAL])).rows[0].n;
    ok("autre utilisateur : note d'un tiers invisible", seen === 0);
    await q("update public.match_notes set body = 'modifiée par un tiers' where user_id = $1", [PAL]);
    ok("autre utilisateur : note d'un tiers non modifiable", (await q("select count(*)::int n from public.match_notes where body = 'modifiée par un tiers'")).rows[0].n === 0);
  });
  await as(PAL, async () => {
    await q("insert into public.match_notes (match_id, body) values ('00000000-0000-0000-0000-0000000000f4', 'Nouvelle note') on conflict (user_id, match_id) do update set body = excluded.body");
    ok("analyste : note mise à jour (une seule par rencontre)", (await q("select count(*)::int n from public.match_notes where match_id = '00000000-0000-0000-0000-0000000000f4'")).rows[0].n === 1);
    await q("delete from public.match_notes where match_id = '00000000-0000-0000-0000-0000000000f4'");
    ok("analyste : note supprimée", (await q("select count(*)::int n from public.match_notes where user_id = $1", [PAL])).rows[0].n === 0);
  });

console.log(`\n${pass} réussis, ${fail} échoués`);
process.exit(fail ? 1 : 0);
