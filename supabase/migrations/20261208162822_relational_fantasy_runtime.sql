-- Game-specific additions. Apply together with the relational server release.
alter table fantasy_private.users
  alter column telegram_id drop not null,
  add column if not exists is_test boolean not null default false,
  add column if not exists auth_user_id uuid;
alter table fantasy_private.users add constraint fantasy_user_identity_kind
  check ((is_test and telegram_id is null and auth_user_id is null) or (not is_test and telegram_id is not null));
create unique index if not exists fantasy_user_auth_id on fantasy_private.users(auth_user_id);
update fantasy_private.users u set auth_user_id = u.id
  where not u.is_test and u.auth_user_id is null and exists (select from auth.users a where a.id = u.id);

alter table fantasy_private.players add column if not exists note text not null default '';
alter table fantasy_private.tournaments add column if not exists game_count integer check (game_count > 0);
alter table fantasy_private.tournament_players add column if not exists note_override text;
alter table fantasy_private.tournament_players add column if not exists score_player_ids uuid[];
alter table fantasy_private.lobbies add column if not exists turn_revision integer not null default 0 check (turn_revision >= 0);
alter table fantasy_private.lobbies add column if not exists last_test_reset_at timestamptz;
alter table fantasy_private.fantasy_teams add column if not exists confirmed boolean not null default false;
alter table fantasy_private.draft_player_picks add column if not exists turn_revision integer;
alter table fantasy_private.draft_skill_picks add column if not exists turn_revision integer;

create table if not exists fantasy_private.lobby_join_attempts (
  user_id uuid not null references fantasy_private.users(id),
  lobby_id uuid not null references fantasy_private.lobbies(id),
  attempts timestamptz[] not null default '{}',
  primary key (user_id, lobby_id)
);
alter table fantasy_private.lobby_join_attempts enable row level security;
revoke all on fantasy_private.lobby_join_attempts from public, anon, authenticated;

-- Persist the exact decimal values used to rank teams, including fractional multipliers.
alter table fantasy_private.fantasy_player_scores
  alter column total_points drop expression if exists,
  alter column total_points type numeric,
  alter column base_points type numeric,
  alter column skill_points type numeric;
alter table fantasy_private.fantasy_player_scores
  alter column total_points set not null,
  add constraint fantasy_player_exact_total check (total_points = base_points + skill_points);
alter table fantasy_private.lobby_standings
  alter column total_points drop expression if exists,
  alter column total_points type numeric,
  alter column base_points type numeric,
  alter column skill_points type numeric,
  alter column adjustment_points type numeric;
alter table fantasy_private.lobby_standings
  alter column total_points set not null,
  add constraint fantasy_lobby_exact_total check (total_points = base_points + skill_points + adjustment_points);

create function fantasy_private.immutable_publication() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status = 'published' then
    raise exception 'Published fantasy results are immutable' using errcode = '55000';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger fantasy_freeze_publication before update or delete on fantasy_private.result_publications
  for each row execute function fantasy_private.immutable_publication();

create function fantasy_private.immutable_publication_rows() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then
    if exists (select from fantasy_private.result_publications where id = old.publication_id and status = 'published') then
      raise exception 'Published fantasy scores are immutable' using errcode = '55000';
    end if;
  end if;
  if tg_op <> 'DELETE' then
    if exists (select from fantasy_private.result_publications where id = new.publication_id and status = 'published') then
      raise exception 'Published fantasy scores are immutable' using errcode = '55000';
    end if;
    return new;
  end if;
  return old;
end $$;
create trigger fantasy_freeze_team_scores before insert or update or delete on fantasy_private.lobby_standings
  for each row execute function fantasy_private.immutable_publication_rows();
create trigger fantasy_freeze_player_scores before insert or update or delete on fantasy_private.fantasy_player_scores
  for each row execute function fantasy_private.immutable_publication_rows();

-- Abort instead of quietly losing any legacy gameplay added after the audit.
do $$
begin
  lock table fantasy_private.state in access exclusive mode;
  if exists (
    select from fantasy_private.state s
    where coalesce(s.document->'tournaments', '{}'::jsonb) <> '{}'::jsonb
       or coalesce(s.document->'lobbies', '{}'::jsonb) <> '{}'::jsonb
       or coalesce(s.document->'players', '{}'::jsonb) <> '{}'::jsonb
       or coalesce(s.document->'abilities', '{}'::jsonb) <> '{}'::jsonb
       or coalesce(s.document->'results', '{}'::jsonb) <> '{}'::jsonb
       or coalesce(s.document->'published', '{}'::jsonb) <> '{}'::jsonb
       or coalesce(s.document->'adjustments', '[]'::jsonb) <> '[]'::jsonb
       or coalesce(s.document->'audit', '[]'::jsonb) <> '[]'::jsonb
       or coalesce(s.document->'outbox', '[]'::jsonb) <> '[]'::jsonb
       or coalesce(s.document->'attempts', '{}'::jsonb) <> '{}'::jsonb
       or exists (
         select from jsonb_each(coalesce(s.document->'people', '{}'::jsonb)) p
         where not exists (
           select from fantasy_private.users u
           where u.id::text = p.key and u.telegram_id::text = p.value->>'telegramId'
         )
       )
  ) then
    raise exception 'Unmapped legacy MafiaFantasy data. Stop and reconcile before cutover.' using errcode = '55000';
  end if;
end $$;

create function fantasy_private.legacy_snapshot_read_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'MafiaFantasy legacy state is a read-only cutover snapshot' using errcode = '55000';
end $$;
create trigger fantasy_freeze_legacy before insert or update or delete or truncate on fantasy_private.state
  for each statement execute function fantasy_private.legacy_snapshot_read_only();
