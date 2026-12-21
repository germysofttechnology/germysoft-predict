-- GermySoft-Predict — Notes personnelles par rencontre.
-- Une note par utilisateur et par rencontre, visible seulement par son auteur (RLS).
create table public.match_notes (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  match_id uuid not null references public.matches (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  updated_at timestamptz not null default now(),
  primary key (user_id, match_id)
);

alter table public.match_notes enable row level security;

create policy "match_notes_select_own" on public.match_notes
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy "match_notes_insert_own" on public.match_notes
  for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "match_notes_update_own" on public.match_notes
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "match_notes_delete_own" on public.match_notes
  for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.match_notes from anon;
grant select, insert, update, delete on public.match_notes to authenticated;
