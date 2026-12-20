-- GermySoft-Predict — Journal de paris personnel.
-- Le journal enregistre les sélections que l'utilisateur note lui-même : aucun pari n'est placé.
-- Règles :
--   · une entrée ne s'ajoute et ne s'efface qu'avant le coup d'envoi (sinon le journal serait réécrit après coup) ;
--   · les entrées ne sont visibles que par leur propriétaire (RLS) ;
--   · le règlement se fait côté application à partir du score réglementaire (src/lib/stats/settlement.ts).

create table public.bets_journal (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  match_id uuid not null references public.matches (id) on delete cascade,
  market text not null references public.markets (code),
  selection text not null,
  odds numeric(8, 3) not null check (odds > 1 and odds <= 1000),
  stake numeric(12, 2) not null check (stake > 0 and stake <= 1000000),
  note text check (note is null or char_length(note) <= 240),
  created_at timestamptz not null default now(),
  check (market <> 'FT_1X2' or selection in ('home', 'draw', 'away'))
);

create index bets_journal_user_idx on public.bets_journal (user_id, created_at desc);

alter table public.bets_journal enable row level security;

create policy "bets_journal_select_own" on public.bets_journal
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy "bets_journal_insert_before_kickoff" on public.bets_journal
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.matches m where m.id = match_id and m.status = 'scheduled' and m.kickoff_at > now())
  );

create policy "bets_journal_delete_before_kickoff" on public.bets_journal
  for delete to authenticated
  using (
    user_id = (select auth.uid())
    and exists (select 1 from public.matches m where m.id = match_id and m.status = 'scheduled' and m.kickoff_at > now())
  );

revoke all on public.bets_journal from anon;
grant select, insert, delete on public.bets_journal to authenticated;

-- Entrées de l'utilisateur avec les faits nécessaires au règlement. SECURITY INVOKER : la RLS s'applique.
create or replace function public.get_bet_journal()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id', b.id,
             'match_id', b.match_id,
             'market', b.market,
             'selection', b.selection,
             'odds', b.odds,
             'stake', b.stake,
             'note', b.note,
             'created_at', b.created_at,
             'kickoff_at', m.kickoff_at,
             'status', m.status,
             'home_name', th.name,
             'away_name', ta.name,
             'home_score', m.home_score,
             'away_score', m.away_score,
             'decided_in', m.decided_in,
             'regular_home_score', m.regular_home_score,
             'regular_away_score', m.regular_away_score,
             'competition_kind', c.kind
           )
           order by b.created_at desc
         ), '[]'::jsonb)
    from public.bets_journal b
    join public.matches m on m.id = b.match_id
    join public.teams th on th.id = m.home_team_id
    join public.teams ta on ta.id = m.away_team_id
    join public.competitions c on c.id = m.competition_id;
$$;

revoke all on function public.get_bet_journal() from public;
revoke all on function public.get_bet_journal() from anon;
grant execute on function public.get_bet_journal() to authenticated;
