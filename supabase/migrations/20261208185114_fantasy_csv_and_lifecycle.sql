alter table fantasy_private.tournaments add column if not exists archived boolean not null default false;
alter table fantasy_private.tournament_players add column if not exists replacements jsonb;
create table if not exists fantasy_private.result_imports (
  id uuid primary key,
  tournament_id uuid not null references fantasy_private.tournaments(id) on delete cascade,
  imported_by uuid not null references fantasy_private.users(id),
  file_name text not null,
  games integer not null,
  rows integer not null,
  imported_at timestamptz not null
);
alter table fantasy_private.result_imports enable row level security;
revoke all on fantasy_private.result_imports from public, anon, authenticated;

alter table fantasy_private.skill_sets add column if not exists is_test boolean not null default false;
update fantasy_private.skill_sets s set is_test = true
where s.name like '[TEST] %' or exists (
  select 1 from fantasy_private.skill_set_items i
  join fantasy_private.skill_versions v on v.id = i.skill_version_id
  where i.skill_set_id = s.id and v.parameters->>'test_only' = 'true'
);

-- Existing draft slots retain their IDs and versions. Offer the same coefficients in a separate normal set.
insert into fantasy_private.skill_sets (id, name, version, description, is_active, is_test)
select '4a46f144-e093-4cac-8713-2da8d6595bce', 'MafiaFantasy — 20 способностей', 1, s.description, true, false
from fantasy_private.skill_sets s
where s.name = '[TEST] MafiaFantasy — 20 способностей' and s.is_active
order by s.version desc limit 1
on conflict do nothing;

with source as (
  select id from fantasy_private.skill_sets where name = '[TEST] MafiaFantasy — 20 способностей' and is_active
  order by version desc limit 1
), test_versions as (
  select v.*, row_number() over (partition by v.skill_id order by v.version, v.id) as version_offset
  from source join fantasy_private.skill_set_items i on i.skill_set_id = source.id
  join fantasy_private.skill_versions v on v.id = i.skill_version_id
  where v.parameters->>'test_only' = 'true'
)
insert into fantasy_private.skill_versions (id, skill_id, version, name, description, effect_type, parameters, conditions)
select md5('mafia-fantasy-standard:' || v.id)::uuid, v.skill_id,
  (select max(version) from fantasy_private.skill_versions where skill_id = v.skill_id) + v.version_offset,
  v.name, v.description, v.effect_type, jsonb_set(v.parameters, '{test_only}', 'false'::jsonb), v.conditions
from test_versions v
on conflict (id) do nothing;

insert into fantasy_private.skill_set_items (skill_set_id, skill_version_id, available_copies)
select target.id, case when v.parameters->>'test_only' = 'true' then md5('mafia-fantasy-standard:' || v.id)::uuid else v.id end,
  i.available_copies
from fantasy_private.skill_sets target
cross join lateral (
  select id from fantasy_private.skill_sets where name = '[TEST] MafiaFantasy — 20 способностей' and is_active
  order by version desc limit 1
) source
join fantasy_private.skill_set_items i on i.skill_set_id = source.id
join fantasy_private.skill_versions v on v.id = i.skill_version_id
where target.id = '4a46f144-e093-4cac-8713-2da8d6595bce'
on conflict do nothing;

create or replace function fantasy_private.immutable_publication() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and current_setting('fantasy_private.test_cleanup', true) = old.tournament_id::text
    and exists (select 1 from fantasy_private.tournaments where id = old.tournament_id and is_test) then
    return old;
  end if;
  if old.status = 'published' then
    raise exception 'Published fantasy results are immutable' using errcode = '55000';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

create or replace function fantasy_private.immutable_publication_rows() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and current_setting('fantasy_private.test_lobby_cleanup', true) = old.lobby_id::text
    and exists (select 1 from fantasy_private.tournaments where id = old.tournament_id and is_test) then
    return old;
  end if;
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

create or replace function fantasy_private.delete_test_lobby(target uuid, actor uuid) returns void
language plpgsql set search_path = '' as $$
begin
  if not exists (select from fantasy_private.admins where user_id = actor and role = 'owner')
    or not exists (
      select from fantasy_private.lobbies l join fantasy_private.tournaments t on t.id = l.tournament_id
      where l.id = target and t.is_test
    ) then
    raise exception 'Only the owner can delete test lobbies' using errcode = '42501';
  end if;
  perform set_config('fantasy_private.test_lobby_cleanup', target::text, true);
  update fantasy_private.audit_logs set lobby_id = null where lobby_id = target;
  delete from fantasy_private.notification_logs n using fantasy_private.notification_queue q
    where n.notification_id = q.id and q.lobby_id = target;
  delete from fantasy_private.notification_queue where lobby_id = target;
  delete from fantasy_private.fantasy_player_scores where lobby_id = target;
  delete from fantasy_private.lobby_standings where lobby_id = target;
  delete from fantasy_private.score_adjustments where lobby_id = target;
  delete from fantasy_private.player_skill_assignments where lobby_id = target;
  delete from fantasy_private.fantasy_team_players where lobby_id = target;
  delete from fantasy_private.fantasy_teams where lobby_id = target;
  delete from fantasy_private.draft_skill_picks where lobby_id = target;
  delete from fantasy_private.draft_player_picks where lobby_id = target;
  delete from fantasy_private.draft_turns where lobby_id = target;
  delete from fantasy_private.drafts where lobby_id = target;
  delete from fantasy_private.lobby_join_attempts where lobby_id = target;
  delete from fantasy_private.lobby_members where lobby_id = target;
  delete from fantasy_private.lobby_skill_slots where lobby_id = target;
  delete from fantasy_private.lobby_settings where lobby_id = target;
  delete from fantasy_private.lobby_invites where lobby_id = target;
  delete from fantasy_private.lobbies where id = target;
  perform set_config('fantasy_private.test_lobby_cleanup', '', true);
end $$;

create or replace function fantasy_private.delete_test_tournament(target uuid, actor uuid) returns void
language plpgsql set search_path = '' as $$
declare room uuid;
begin
  if not exists (select from fantasy_private.admins where user_id = actor and role = 'owner')
    or not exists (select from fantasy_private.tournaments where id = target and is_test) then
    raise exception 'Only the owner can delete test tournaments' using errcode = '42501';
  end if;
  perform set_config('fantasy_private.test_cleanup', target::text, true);
  for room in select id from fantasy_private.lobbies where tournament_id = target loop
    perform fantasy_private.delete_test_lobby(room, actor);
  end loop;
  update fantasy_private.audit_logs set tournament_id = null where tournament_id = target;
  delete from fantasy_private.notification_logs n using fantasy_private.notification_queue q
    where n.notification_id = q.id and q.tournament_id = target;
  delete from fantasy_private.notification_queue where tournament_id = target;
  delete from fantasy_private.result_publications where tournament_id = target;
  delete from fantasy_private.player_game_results where tournament_id = target;
  delete from fantasy_private.tournament_result_totals where tournament_id = target;
  delete from fantasy_private.tournament_games where tournament_id = target;
  delete from fantasy_private.tournament_players where tournament_id = target;
  delete from fantasy_private.tournament_settings where tournament_id = target;
  delete from fantasy_private.scoring_rules where tournament_id = target;
  delete from fantasy_private.tournament_skill_sets where tournament_id = target;
  delete from fantasy_private.tournament_admins where tournament_id = target;
  delete from fantasy_private.tournaments where id = target;
  perform set_config('fantasy_private.test_cleanup', '', true);
end $$;

revoke all on function fantasy_private.delete_test_lobby(uuid, uuid) from public, anon, authenticated;
revoke all on function fantasy_private.delete_test_tournament(uuid, uuid) from public, anon, authenticated;
