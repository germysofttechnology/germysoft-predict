-- ════════════════════════════════════════════════════════════════════
-- GermySoft-Predict — Phase 3.2 : secret des tâches planifiées.
-- Généré aléatoirement en base, jamais exposé : les tâches pg_cron l'envoient
-- à l'Edge Function, qui le vérifie via verify_cron_secret (service_role).
-- ════════════════════════════════════════════════════════════════════

create table private.app_secrets (
  name text primary key,
  value text not null,
  created_at timestamptz not null default now()
);
revoke all on private.app_secrets from public, anon, authenticated, service_role;

insert into private.app_secrets (name, value)
values ('cron_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (name) do nothing;

create or replace function public.verify_cron_secret(_secret text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(length(_secret) >= 32, false)
     and exists (select 1 from private.app_secrets where name = 'cron_secret' and value = _secret);
$$;

revoke execute on function public.verify_cron_secret(text) from public, anon, authenticated;
grant execute on function public.verify_cron_secret(text) to service_role;
