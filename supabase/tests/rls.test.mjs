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

console.log(`\n${pass} réussis, ${fail} échoués`);
process.exit(fail ? 1 : 0);
