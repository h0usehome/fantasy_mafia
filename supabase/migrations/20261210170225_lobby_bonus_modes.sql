alter table fantasy_private.lobby_settings
  add column bonus_mode text not null default 'exclusive',
  drop constraint lobby_settings_skills_per_player_check,
  add constraint lobby_settings_bonus_mode_check check (
    (bonus_mode = 'none' and skills_per_player = 0 and skill_set_id is null)
    or (bonus_mode in ('free', 'exclusive') and skills_per_player in (1, 2))
  );

create table fantasy_private.shared_skill_assignments (
  lobby_id uuid not null,
  member_id uuid not null,
  player_slot_number integer not null,
  skill_slot_id uuid not null,
  assignment_number integer not null check (assignment_number in (1, 2)),
  primary key (lobby_id, member_id, skill_slot_id),
  unique (lobby_id, member_id, player_slot_number, assignment_number),
  foreign key (lobby_id, member_id, player_slot_number)
    references fantasy_private.fantasy_team_players (lobby_id, member_id, slot_number) on delete cascade,
  foreign key (lobby_id, skill_slot_id)
    references fantasy_private.lobby_skill_slots (lobby_id, id)
);

create index shared_skill_assignments_slot_idx on fantasy_private.shared_skill_assignments (lobby_id, skill_slot_id);
alter table fantasy_private.shared_skill_assignments enable row level security;
revoke all on fantasy_private.shared_skill_assignments from public, anon, authenticated;
