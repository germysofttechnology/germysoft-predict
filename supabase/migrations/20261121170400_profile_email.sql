-- ════════════════════════════════════════════════════════════════════
-- GermySoft-Predict — Phase 2.5 : e-mail recopié dans le profil
-- (lecture : l'utilisateur lui-même et les administrateurs ; jamais
-- modifiable depuis le client, synchronisé depuis auth.users).
-- ════════════════════════════════════════════════════════════════════

alter table public.profiles add column email text;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  _meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into public.profiles (id, email, display_name, age_confirmed_at, terms_accepted_at)
  values (
    new.id,
    new.email,
    left(coalesce(nullif(trim(_meta ->> 'full_name'), ''), split_part(coalesce(new.email, 'utilisateur'), '@', 1)), 80),
    case when coalesce(_meta ->> 'age_confirmed', '') = 'true' then now() end,
    case when coalesce(_meta ->> 'terms_accepted', '') = 'true' then now() end
  );
  insert into public.subscriptions (user_id, plan_id, provider) values (new.id, 'free', 'signup');
  insert into public.responsible_gaming (user_id) values (new.id);
  return new;
end;
$$;

create or replace function public.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles set email = new.email where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function public.handle_user_email_change();

revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.handle_user_email_change() from public, anon, authenticated;

update public.profiles p set email = u.email from auth.users u where u.id = p.id and p.email is null;
