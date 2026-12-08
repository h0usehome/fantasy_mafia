-- Reproduces the MafiaFantasy relational schema already present in the hosted project.
-- Base tables are created first so foreign keys can be installed independently of declaration order.

create table if not exists fantasy_private.admins (
  user_id uuid not null,
  role text default 'admin'::text not null,
  granted_by uuid,
  created_at timestamp with time zone default now() not null,
  constraint admins_pkey PRIMARY KEY (user_id),
  constraint admins_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text])))
);
alter table fantasy_private.admins enable row level security;
revoke all on fantasy_private.admins from public, anon, authenticated;

create table if not exists fantasy_private.audit_logs (
  id uuid default gen_random_uuid() not null,
  actor_id uuid,
  tournament_id uuid,
  lobby_id uuid,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  details jsonb default '{}'::jsonb not null,
  created_at timestamp with time zone default now() not null,
  constraint audit_logs_pkey PRIMARY KEY (id)
);
alter table fantasy_private.audit_logs enable row level security;
revoke all on fantasy_private.audit_logs from public, anon, authenticated;

create table if not exists fantasy_private.draft_player_picks (
  id uuid default gen_random_uuid() not null,
  draft_id uuid not null,
  lobby_id uuid not null,
  tournament_id uuid not null,
  member_id uuid not null,
  player_id uuid not null,
  turn_number integer not null,
  kind text default 'players'::text not null,
  picked_at timestamp with time zone default now() not null,
  constraint draft_player_picks_draft_id_turn_number_key UNIQUE (draft_id, turn_number),
  constraint draft_player_picks_kind_check CHECK ((kind = 'players'::text)),
  constraint draft_player_picks_lobby_id_player_id_key UNIQUE (lobby_id, player_id),
  constraint draft_player_picks_pkey PRIMARY KEY (id)
);
alter table fantasy_private.draft_player_picks enable row level security;
revoke all on fantasy_private.draft_player_picks from public, anon, authenticated;

create table if not exists fantasy_private.draft_skill_picks (
  id uuid default gen_random_uuid() not null,
  draft_id uuid not null,
  lobby_id uuid not null,
  member_id uuid not null,
  skill_slot_id uuid not null,
  turn_number integer not null,
  kind text default 'skills'::text not null,
  picked_at timestamp with time zone default now() not null,
  constraint draft_skill_picks_draft_id_turn_number_key UNIQUE (draft_id, turn_number),
  constraint draft_skill_picks_kind_check CHECK ((kind = 'skills'::text)),
  constraint draft_skill_picks_lobby_id_member_id_skill_slot_id_key UNIQUE (lobby_id, member_id, skill_slot_id),
  constraint draft_skill_picks_lobby_id_skill_slot_id_key UNIQUE (lobby_id, skill_slot_id),
  constraint draft_skill_picks_pkey PRIMARY KEY (id)
);
alter table fantasy_private.draft_skill_picks enable row level security;
revoke all on fantasy_private.draft_skill_picks from public, anon, authenticated;

create table if not exists fantasy_private.draft_turns (
  draft_id uuid not null,
  lobby_id uuid not null,
  member_id uuid not null,
  kind text not null,
  turn_number integer not null,
  round_number integer not null,
  completed_at timestamp with time zone,
  constraint draft_turns_draft_id_turn_number_lobby_id_member_id_kind_key UNIQUE (draft_id, turn_number, lobby_id, member_id, kind),
  constraint draft_turns_kind_check CHECK ((kind = ANY (ARRAY['players'::text, 'skills'::text]))),
  constraint draft_turns_pkey PRIMARY KEY (draft_id, turn_number),
  constraint draft_turns_round_number_check CHECK ((round_number > 0)),
  constraint draft_turns_turn_number_check CHECK ((turn_number > 0))
);
alter table fantasy_private.draft_turns enable row level security;
revoke all on fantasy_private.draft_turns from public, anon, authenticated;

create table if not exists fantasy_private.drafts (
  id uuid default gen_random_uuid() not null,
  lobby_id uuid not null,
  kind text not null,
  status text default 'pending'::text not null,
  current_turn integer default 1 not null,
  revision bigint default 0 not null,
  started_at timestamp with time zone,
  paused_at timestamp with time zone,
  completed_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  constraint drafts_current_turn_check CHECK ((current_turn > 0)),
  constraint drafts_id_lobby_id_kind_key UNIQUE (id, lobby_id, kind),
  constraint drafts_kind_check CHECK ((kind = ANY (ARRAY['players'::text, 'skills'::text]))),
  constraint drafts_lobby_id_kind_key UNIQUE (lobby_id, kind),
  constraint drafts_pkey PRIMARY KEY (id),
  constraint drafts_revision_check CHECK ((revision >= 0)),
  constraint drafts_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'paused'::text, 'completed'::text, 'cancelled'::text])))
);
alter table fantasy_private.drafts enable row level security;
revoke all on fantasy_private.drafts from public, anon, authenticated;

create table if not exists fantasy_private.fantasy_player_scores (
  publication_id uuid not null,
  tournament_id uuid not null,
  lobby_id uuid not null,
  member_id uuid not null,
  player_id uuid not null,
  base_points numeric(14,4) default 0 not null,
  skill_points numeric(14,4) default 0 not null,
  total_points numeric(14,4) generated always as ((base_points + skill_points)) stored,
  calculation_details jsonb default '{}'::jsonb not null,
  constraint fantasy_player_scores_calculation_details_check CHECK ((jsonb_typeof(calculation_details) = 'object'::text)),
  constraint fantasy_player_scores_pkey PRIMARY KEY (publication_id, lobby_id, member_id, player_id)
);
alter table fantasy_private.fantasy_player_scores enable row level security;
revoke all on fantasy_private.fantasy_player_scores from public, anon, authenticated;

create table if not exists fantasy_private.fantasy_team_players (
  lobby_id uuid not null,
  member_id uuid not null,
  tournament_id uuid not null,
  player_id uuid not null,
  slot_number integer not null,
  assigned_at timestamp with time zone default now() not null,
  constraint fantasy_team_players_lobby_id_player_id_key UNIQUE (lobby_id, player_id),
  constraint fantasy_team_players_pkey PRIMARY KEY (lobby_id, member_id, slot_number),
  constraint fantasy_team_players_slot_number_check CHECK ((slot_number > 0))
);
alter table fantasy_private.fantasy_team_players enable row level security;
revoke all on fantasy_private.fantasy_team_players from public, anon, authenticated;

create table if not exists fantasy_private.fantasy_teams (
  lobby_id uuid not null,
  member_id uuid not null,
  is_locked boolean default false not null,
  created_at timestamp with time zone default now() not null,
  constraint fantasy_teams_pkey PRIMARY KEY (lobby_id, member_id)
);
alter table fantasy_private.fantasy_teams enable row level security;
revoke all on fantasy_private.fantasy_teams from public, anon, authenticated;

create table if not exists fantasy_private.lobbies (
  id uuid default gen_random_uuid() not null,
  tournament_id uuid not null,
  name text not null,
  max_members integer not null,
  status text default 'waiting'::text not null,
  allow_spectators boolean default true not null,
  created_by uuid,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  constraint lobbies_id_tournament_id_key UNIQUE (id, tournament_id),
  constraint lobbies_max_members_check CHECK ((max_members >= 2)),
  constraint lobbies_name_check CHECK ((length(TRIM(BOTH FROM name)) > 0)),
  constraint lobbies_pkey PRIMARY KEY (id),
  constraint lobbies_status_check CHECK ((status = ANY (ARRAY['waiting'::text, 'player_draft'::text, 'skill_draft'::text, 'team_setup'::text, 'ready'::text, 'active'::text, 'completed'::text, 'cancelled'::text])))
);
alter table fantasy_private.lobbies enable row level security;
revoke all on fantasy_private.lobbies from public, anon, authenticated;

create table if not exists fantasy_private.lobby_invites (
  lobby_id uuid not null,
  password_hash text not null,
  is_active boolean default true not null,
  expires_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  constraint lobby_invites_pkey PRIMARY KEY (lobby_id)
);
alter table fantasy_private.lobby_invites enable row level security;
revoke all on fantasy_private.lobby_invites from public, anon, authenticated;

create table if not exists fantasy_private.lobby_members (
  id uuid default gen_random_uuid() not null,
  lobby_id uuid not null,
  user_id uuid not null,
  status text default 'active'::text not null,
  joined_at timestamp with time zone default now() not null,
  removed_at timestamp with time zone,
  constraint lobby_members_lobby_id_id_key UNIQUE (lobby_id, id),
  constraint lobby_members_lobby_id_user_id_key UNIQUE (lobby_id, user_id),
  constraint lobby_members_pkey PRIMARY KEY (id),
  constraint lobby_members_status_check CHECK ((status = ANY (ARRAY['active'::text, 'removed'::text, 'left'::text])))
);
alter table fantasy_private.lobby_members enable row level security;
revoke all on fantasy_private.lobby_members from public, anon, authenticated;

create table if not exists fantasy_private.lobby_settings (
  lobby_id uuid not null,
  tournament_id uuid not null,
  skill_set_id uuid,
  players_per_team integer not null,
  skills_per_player integer default 1 not null,
  draft_order text default 'snake'::text not null,
  allow_skill_reassignment boolean default true not null,
  updated_at timestamp with time zone default now() not null,
  constraint lobby_settings_draft_order_check CHECK ((draft_order = 'snake'::text)),
  constraint lobby_settings_lobby_id_skill_set_id_key UNIQUE (lobby_id, skill_set_id),
  constraint lobby_settings_pkey PRIMARY KEY (lobby_id),
  constraint lobby_settings_players_per_team_check CHECK ((players_per_team > 0)),
  constraint lobby_settings_skills_per_player_check CHECK ((skills_per_player = ANY (ARRAY[1, 2])))
);
alter table fantasy_private.lobby_settings enable row level security;
revoke all on fantasy_private.lobby_settings from public, anon, authenticated;

create table if not exists fantasy_private.lobby_skill_slots (
  id uuid default gen_random_uuid() not null,
  lobby_id uuid not null,
  skill_set_id uuid not null,
  skill_version_id uuid not null,
  copy_number integer not null,
  constraint lobby_skill_slots_copy_number_check CHECK ((copy_number > 0)),
  constraint lobby_skill_slots_lobby_id_id_key UNIQUE (lobby_id, id),
  constraint lobby_skill_slots_lobby_id_skill_version_id_copy_number_key UNIQUE (lobby_id, skill_version_id, copy_number),
  constraint lobby_skill_slots_pkey PRIMARY KEY (id)
);
alter table fantasy_private.lobby_skill_slots enable row level security;
revoke all on fantasy_private.lobby_skill_slots from public, anon, authenticated;

create table if not exists fantasy_private.lobby_standings (
  publication_id uuid not null,
  tournament_id uuid not null,
  lobby_id uuid not null,
  member_id uuid not null,
  "position" integer not null,
  base_points numeric(14,4) default 0 not null,
  skill_points numeric(14,4) default 0 not null,
  adjustment_points numeric(14,4) default 0 not null,
  total_points numeric(14,4) generated always as (((base_points + skill_points) + adjustment_points)) stored,
  created_at timestamp with time zone default now() not null,
  constraint lobby_standings_pkey PRIMARY KEY (publication_id, lobby_id, member_id),
  constraint lobby_standings_position_check CHECK (("position" > 0))
);
alter table fantasy_private.lobby_standings enable row level security;
revoke all on fantasy_private.lobby_standings from public, anon, authenticated;

create table if not exists fantasy_private.notification_logs (
  id uuid default gen_random_uuid() not null,
  notification_id uuid not null,
  attempt_number integer not null,
  is_success boolean not null,
  telegram_message_id bigint,
  error_message text,
  created_at timestamp with time zone default now() not null,
  constraint notification_logs_attempt_number_check CHECK ((attempt_number > 0)),
  constraint notification_logs_notification_id_attempt_number_key UNIQUE (notification_id, attempt_number),
  constraint notification_logs_pkey PRIMARY KEY (id)
);
alter table fantasy_private.notification_logs enable row level security;
revoke all on fantasy_private.notification_logs from public, anon, authenticated;

create table if not exists fantasy_private.notification_queue (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  tournament_id uuid,
  lobby_id uuid,
  notification_type text not null,
  deduplication_key text not null,
  payload jsonb default '{}'::jsonb not null,
  status text default 'pending'::text not null,
  attempts integer default 0 not null,
  scheduled_at timestamp with time zone default now() not null,
  processing_at timestamp with time zone,
  sent_at timestamp with time zone,
  last_error text,
  created_at timestamp with time zone default now() not null,
  constraint notification_queue_attempts_check CHECK ((attempts >= 0)),
  constraint notification_queue_deduplication_key_key UNIQUE (deduplication_key),
  constraint notification_queue_notification_type_check CHECK ((notification_type = ANY (ARRAY['new_tournament'::text, 'draft_turn'::text, 'standings_update'::text, 'final_results'::text]))),
  constraint notification_queue_pkey PRIMARY KEY (id),
  constraint notification_queue_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'sent'::text, 'failed'::text, 'cancelled'::text])))
);
alter table fantasy_private.notification_queue enable row level security;
revoke all on fantasy_private.notification_queue from public, anon, authenticated;

create table if not exists fantasy_private.notification_settings (
  user_id uuid not null,
  new_tournaments boolean default true not null,
  draft_turn boolean default true not null,
  standings_update boolean default true not null,
  final_results boolean default true not null,
  updated_at timestamp with time zone default now() not null,
  constraint notification_settings_pkey PRIMARY KEY (user_id)
);
alter table fantasy_private.notification_settings enable row level security;
revoke all on fantasy_private.notification_settings from public, anon, authenticated;

create table if not exists fantasy_private.player_game_results (
  tournament_id uuid not null,
  game_id uuid not null,
  player_id uuid not null,
  role text,
  is_win boolean,
  base_points numeric(14,4) default 0 not null,
  bonus_points numeric(14,4) default 0 not null,
  penalty_points numeric(14,4) default 0 not null,
  flags jsonb default '{}'::jsonb not null,
  additional_data jsonb default '{}'::jsonb not null,
  entered_by uuid,
  updated_at timestamp with time zone default now() not null,
  constraint player_game_results_additional_data_check CHECK ((jsonb_typeof(additional_data) = 'object'::text)),
  constraint player_game_results_flags_check CHECK ((jsonb_typeof(flags) = 'object'::text)),
  constraint player_game_results_penalty_points_check CHECK ((penalty_points >= (0)::numeric)),
  constraint player_game_results_pkey PRIMARY KEY (game_id, player_id)
);
alter table fantasy_private.player_game_results enable row level security;
revoke all on fantasy_private.player_game_results from public, anon, authenticated;

create table if not exists fantasy_private.player_skill_assignments (
  lobby_id uuid not null,
  member_id uuid not null,
  player_slot_number integer not null,
  skill_slot_id uuid not null,
  assignment_number integer not null,
  assigned_at timestamp with time zone default now() not null,
  constraint player_skill_assignments_assignment_number_check CHECK ((assignment_number = ANY (ARRAY[1, 2]))),
  constraint player_skill_assignments_lobby_id_member_id_player_slot_num_key UNIQUE (lobby_id, member_id, player_slot_number, assignment_number),
  constraint player_skill_assignments_pkey PRIMARY KEY (lobby_id, skill_slot_id)
);
alter table fantasy_private.player_skill_assignments enable row level security;
revoke all on fantasy_private.player_skill_assignments from public, anon, authenticated;

create table if not exists fantasy_private.players (
  id uuid default gen_random_uuid() not null,
  nickname text not null,
  photo_url text,
  is_active boolean default true not null,
  created_by uuid,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  constraint players_nickname_check CHECK ((length(TRIM(BOTH FROM nickname)) > 0)),
  constraint players_pkey PRIMARY KEY (id)
);
alter table fantasy_private.players enable row level security;
revoke all on fantasy_private.players from public, anon, authenticated;

create table if not exists fantasy_private.result_publications (
  id uuid default gen_random_uuid() not null,
  tournament_id uuid not null,
  scoring_rule_id uuid not null,
  version integer not null,
  status text default 'draft'::text not null,
  is_final boolean default false not null,
  source_snapshot jsonb default '{}'::jsonb not null,
  comment text,
  published_by uuid,
  published_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  constraint result_publications_check CHECK (((status <> 'published'::text) OR ((published_at IS NOT NULL) AND (published_by IS NOT NULL)))),
  constraint result_publications_pkey PRIMARY KEY (id),
  constraint result_publications_source_snapshot_check CHECK ((jsonb_typeof(source_snapshot) = 'object'::text)),
  constraint result_publications_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text]))),
  constraint result_publications_tournament_id_id_key UNIQUE (tournament_id, id),
  constraint result_publications_tournament_id_version_key UNIQUE (tournament_id, version),
  constraint result_publications_version_check CHECK ((version > 0))
);
alter table fantasy_private.result_publications enable row level security;
revoke all on fantasy_private.result_publications from public, anon, authenticated;

create table if not exists fantasy_private.score_adjustments (
  id uuid default gen_random_uuid() not null,
  lobby_id uuid not null,
  member_id uuid not null,
  points numeric(14,4) not null,
  reason text not null,
  created_by uuid not null,
  created_at timestamp with time zone default now() not null,
  revoked_at timestamp with time zone,
  constraint score_adjustments_pkey PRIMARY KEY (id),
  constraint score_adjustments_reason_check CHECK ((length(TRIM(BOTH FROM reason)) > 0))
);
alter table fantasy_private.score_adjustments enable row level security;
revoke all on fantasy_private.score_adjustments from public, anon, authenticated;

create table if not exists fantasy_private.scoring_rules (
  id uuid default gen_random_uuid() not null,
  tournament_id uuid not null,
  version integer default 1 not null,
  name text not null,
  rules jsonb default '{}'::jsonb not null,
  created_by uuid,
  created_at timestamp with time zone default now() not null,
  constraint scoring_rules_pkey PRIMARY KEY (id),
  constraint scoring_rules_rules_check CHECK ((jsonb_typeof(rules) = 'object'::text)),
  constraint scoring_rules_tournament_id_id_key UNIQUE (tournament_id, id),
  constraint scoring_rules_tournament_id_version_key UNIQUE (tournament_id, version),
  constraint scoring_rules_version_check CHECK ((version > 0))
);
alter table fantasy_private.scoring_rules enable row level security;
revoke all on fantasy_private.scoring_rules from public, anon, authenticated;

create table if not exists fantasy_private.skill_set_items (
  skill_set_id uuid not null,
  skill_version_id uuid not null,
  available_copies integer default 1 not null,
  constraint skill_set_items_available_copies_check CHECK ((available_copies > 0)),
  constraint skill_set_items_pkey PRIMARY KEY (skill_set_id, skill_version_id)
);
alter table fantasy_private.skill_set_items enable row level security;
revoke all on fantasy_private.skill_set_items from public, anon, authenticated;

create table if not exists fantasy_private.skill_sets (
  id uuid default gen_random_uuid() not null,
  name text not null,
  description text,
  version integer default 1 not null,
  is_default boolean default false not null,
  is_active boolean default true not null,
  created_by uuid,
  created_at timestamp with time zone default now() not null,
  constraint skill_sets_name_version_key UNIQUE (name, version),
  constraint skill_sets_pkey PRIMARY KEY (id),
  constraint skill_sets_version_check CHECK ((version > 0))
);
alter table fantasy_private.skill_sets enable row level security;
revoke all on fantasy_private.skill_sets from public, anon, authenticated;

create table if not exists fantasy_private.skill_versions (
  id uuid default gen_random_uuid() not null,
  skill_id uuid not null,
  version integer not null,
  name text not null,
  description text,
  effect_type text not null,
  parameters jsonb default '{}'::jsonb not null,
  conditions jsonb default '{}'::jsonb not null,
  created_at timestamp with time zone default now() not null,
  constraint skill_versions_conditions_check CHECK ((jsonb_typeof(conditions) = 'object'::text)),
  constraint skill_versions_parameters_check CHECK ((jsonb_typeof(parameters) = 'object'::text)),
  constraint skill_versions_pkey PRIMARY KEY (id),
  constraint skill_versions_skill_id_version_key UNIQUE (skill_id, version),
  constraint skill_versions_version_check CHECK ((version > 0))
);
alter table fantasy_private.skill_versions enable row level security;
revoke all on fantasy_private.skill_versions from public, anon, authenticated;

create table if not exists fantasy_private.skills (
  id uuid default gen_random_uuid() not null,
  name text not null,
  description text,
  icon_url text,
  is_active boolean default true not null,
  created_by uuid,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  constraint skills_pkey PRIMARY KEY (id)
);
alter table fantasy_private.skills enable row level security;
revoke all on fantasy_private.skills from public, anon, authenticated;

create table if not exists fantasy_private.tournament_admins (
  tournament_id uuid not null,
  user_id uuid not null,
  assigned_by uuid,
  created_at timestamp with time zone default now() not null,
  constraint tournament_admins_pkey PRIMARY KEY (tournament_id, user_id)
);
alter table fantasy_private.tournament_admins enable row level security;
revoke all on fantasy_private.tournament_admins from public, anon, authenticated;

create table if not exists fantasy_private.tournament_games (
  id uuid default gen_random_uuid() not null,
  tournament_id uuid not null,
  game_number integer not null,
  table_number integer default 1 not null,
  winning_side text,
  played_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  constraint tournament_games_game_number_check CHECK ((game_number > 0)),
  constraint tournament_games_pkey PRIMARY KEY (id),
  constraint tournament_games_table_number_check CHECK ((table_number > 0)),
  constraint tournament_games_tournament_id_game_number_table_number_key UNIQUE (tournament_id, game_number, table_number),
  constraint tournament_games_tournament_id_id_key UNIQUE (tournament_id, id),
  constraint tournament_games_winning_side_check CHECK ((winning_side = ANY (ARRAY['red'::text, 'black'::text, 'draw'::text])))
);
alter table fantasy_private.tournament_games enable row level security;
revoke all on fantasy_private.tournament_games from public, anon, authenticated;

create table if not exists fantasy_private.tournament_players (
  tournament_id uuid not null,
  player_id uuid not null,
  nickname_override text,
  photo_override_url text,
  status text default 'active'::text not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  constraint tournament_players_pkey PRIMARY KEY (tournament_id, player_id),
  constraint tournament_players_status_check CHECK ((status = ANY (ARRAY['active'::text, 'withdrawn'::text, 'disqualified'::text])))
);
alter table fantasy_private.tournament_players enable row level security;
revoke all on fantasy_private.tournament_players from public, anon, authenticated;

create table if not exists fantasy_private.tournament_result_totals (
  tournament_id uuid not null,
  player_id uuid not null,
  games_played integer default 0 not null,
  wins integer default 0 not null,
  losses integer default 0 not null,
  base_points numeric(14,4) default 0 not null,
  bonus_points numeric(14,4) default 0 not null,
  penalty_points numeric(14,4) default 0 not null,
  additional_data jsonb default '{}'::jsonb not null,
  entered_by uuid,
  updated_at timestamp with time zone default now() not null,
  constraint tournament_result_totals_additional_data_check CHECK ((jsonb_typeof(additional_data) = 'object'::text)),
  constraint tournament_result_totals_check CHECK (((wins + losses) <= games_played)),
  constraint tournament_result_totals_games_played_check CHECK ((games_played >= 0)),
  constraint tournament_result_totals_losses_check CHECK ((losses >= 0)),
  constraint tournament_result_totals_penalty_points_check CHECK ((penalty_points >= (0)::numeric)),
  constraint tournament_result_totals_pkey PRIMARY KEY (tournament_id, player_id),
  constraint tournament_result_totals_wins_check CHECK ((wins >= 0))
);
alter table fantasy_private.tournament_result_totals enable row level security;
revoke all on fantasy_private.tournament_result_totals from public, anon, authenticated;

create table if not exists fantasy_private.tournament_settings (
  tournament_id uuid not null,
  scoring_rule_id uuid,
  results_mode text default 'per_game'::text not null,
  updated_at timestamp with time zone default now() not null,
  constraint tournament_settings_pkey PRIMARY KEY (tournament_id),
  constraint tournament_settings_results_mode_check CHECK ((results_mode = ANY (ARRAY['per_game'::text, 'cumulative'::text])))
);
alter table fantasy_private.tournament_settings enable row level security;
revoke all on fantasy_private.tournament_settings from public, anon, authenticated;

create table if not exists fantasy_private.tournament_skill_sets (
  tournament_id uuid not null,
  skill_set_id uuid not null,
  constraint tournament_skill_sets_pkey PRIMARY KEY (tournament_id, skill_set_id)
);
alter table fantasy_private.tournament_skill_sets enable row level security;
revoke all on fantasy_private.tournament_skill_sets from public, anon, authenticated;

create table if not exists fantasy_private.tournaments (
  id uuid default gen_random_uuid() not null,
  name text not null,
  description text,
  cover_url text,
  location text,
  starts_at timestamp with time zone,
  ends_at timestamp with time zone,
  status text default 'draft'::text not null,
  is_test boolean default false not null,
  created_by uuid,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  constraint tournaments_check CHECK ((ends_at >= starts_at)),
  constraint tournaments_name_check CHECK ((length(TRIM(BOTH FROM name)) > 0)),
  constraint tournaments_pkey PRIMARY KEY (id),
  constraint tournaments_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'registration'::text, 'upcoming'::text, 'active'::text, 'completed'::text, 'cancelled'::text])))
);
alter table fantasy_private.tournaments enable row level security;
revoke all on fantasy_private.tournaments from public, anon, authenticated;

create table if not exists fantasy_private.users (
  id uuid default gen_random_uuid() not null,
  telegram_id bigint not null,
  username text,
  display_name text not null,
  avatar_url text,
  is_blocked boolean default false not null,
  created_at timestamp with time zone default now() not null,
  last_seen_at timestamp with time zone,
  constraint users_pkey PRIMARY KEY (id),
  constraint users_telegram_id_check CHECK ((telegram_id > 0)),
  constraint users_telegram_id_key UNIQUE (telegram_id)
);
alter table fantasy_private.users enable row level security;
revoke all on fantasy_private.users from public, anon, authenticated;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'admins_granted_by_fkey' and conrelid = 'fantasy_private.admins'::regclass) then
    alter table fantasy_private.admins add constraint admins_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES fantasy_private.users(id) ON DELETE SET NULL;
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'admins_user_id_fkey' and conrelid = 'fantasy_private.admins'::regclass) then
    alter table fantasy_private.admins add constraint admins_user_id_fkey FOREIGN KEY (user_id) REFERENCES fantasy_private.users(id) ON DELETE CASCADE;
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'audit_logs_actor_id_fkey' and conrelid = 'fantasy_private.audit_logs'::regclass) then
    alter table fantasy_private.audit_logs add constraint audit_logs_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES fantasy_private.users(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'audit_logs_lobby_id_fkey' and conrelid = 'fantasy_private.audit_logs'::regclass) then
    alter table fantasy_private.audit_logs add constraint audit_logs_lobby_id_fkey FOREIGN KEY (lobby_id) REFERENCES fantasy_private.lobbies(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'audit_logs_tournament_id_fkey' and conrelid = 'fantasy_private.audit_logs'::regclass) then
    alter table fantasy_private.audit_logs add constraint audit_logs_tournament_id_fkey FOREIGN KEY (tournament_id) REFERENCES fantasy_private.tournaments(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'draft_player_picks_draft_id_turn_number_lobby_id_member_id_fkey' and conrelid = 'fantasy_private.draft_player_picks'::regclass) then
    alter table fantasy_private.draft_player_picks add constraint draft_player_picks_draft_id_turn_number_lobby_id_member_id_fkey FOREIGN KEY (draft_id, turn_number, lobby_id, member_id, kind) REFERENCES fantasy_private.draft_turns(draft_id, turn_number, lobby_id, member_id, kind);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'draft_player_picks_lobby_id_tournament_id_fkey' and conrelid = 'fantasy_private.draft_player_picks'::regclass) then
    alter table fantasy_private.draft_player_picks add constraint draft_player_picks_lobby_id_tournament_id_fkey FOREIGN KEY (lobby_id, tournament_id) REFERENCES fantasy_private.lobbies(id, tournament_id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'draft_player_picks_tournament_id_player_id_fkey' and conrelid = 'fantasy_private.draft_player_picks'::regclass) then
    alter table fantasy_private.draft_player_picks add constraint draft_player_picks_tournament_id_player_id_fkey FOREIGN KEY (tournament_id, player_id) REFERENCES fantasy_private.tournament_players(tournament_id, player_id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'draft_skill_picks_draft_id_turn_number_lobby_id_member_id__fkey' and conrelid = 'fantasy_private.draft_skill_picks'::regclass) then
    alter table fantasy_private.draft_skill_picks add constraint draft_skill_picks_draft_id_turn_number_lobby_id_member_id__fkey FOREIGN KEY (draft_id, turn_number, lobby_id, member_id, kind) REFERENCES fantasy_private.draft_turns(draft_id, turn_number, lobby_id, member_id, kind);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'draft_skill_picks_lobby_id_skill_slot_id_fkey' and conrelid = 'fantasy_private.draft_skill_picks'::regclass) then
    alter table fantasy_private.draft_skill_picks add constraint draft_skill_picks_lobby_id_skill_slot_id_fkey FOREIGN KEY (lobby_id, skill_slot_id) REFERENCES fantasy_private.lobby_skill_slots(lobby_id, id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'draft_turns_draft_id_lobby_id_kind_fkey' and conrelid = 'fantasy_private.draft_turns'::regclass) then
    alter table fantasy_private.draft_turns add constraint draft_turns_draft_id_lobby_id_kind_fkey FOREIGN KEY (draft_id, lobby_id, kind) REFERENCES fantasy_private.drafts(id, lobby_id, kind);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'draft_turns_lobby_id_member_id_fkey' and conrelid = 'fantasy_private.draft_turns'::regclass) then
    alter table fantasy_private.draft_turns add constraint draft_turns_lobby_id_member_id_fkey FOREIGN KEY (lobby_id, member_id) REFERENCES fantasy_private.lobby_members(lobby_id, id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'drafts_lobby_id_fkey' and conrelid = 'fantasy_private.drafts'::regclass) then
    alter table fantasy_private.drafts add constraint drafts_lobby_id_fkey FOREIGN KEY (lobby_id) REFERENCES fantasy_private.lobbies(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'fantasy_player_scores_publication_id_lobby_id_member_id_fkey' and conrelid = 'fantasy_private.fantasy_player_scores'::regclass) then
    alter table fantasy_private.fantasy_player_scores add constraint fantasy_player_scores_publication_id_lobby_id_member_id_fkey FOREIGN KEY (publication_id, lobby_id, member_id) REFERENCES fantasy_private.lobby_standings(publication_id, lobby_id, member_id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'fantasy_player_scores_tournament_id_player_id_fkey' and conrelid = 'fantasy_private.fantasy_player_scores'::regclass) then
    alter table fantasy_private.fantasy_player_scores add constraint fantasy_player_scores_tournament_id_player_id_fkey FOREIGN KEY (tournament_id, player_id) REFERENCES fantasy_private.tournament_players(tournament_id, player_id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'fantasy_player_scores_tournament_id_publication_id_fkey' and conrelid = 'fantasy_private.fantasy_player_scores'::regclass) then
    alter table fantasy_private.fantasy_player_scores add constraint fantasy_player_scores_tournament_id_publication_id_fkey FOREIGN KEY (tournament_id, publication_id) REFERENCES fantasy_private.result_publications(tournament_id, id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'fantasy_team_players_lobby_id_member_id_fkey' and conrelid = 'fantasy_private.fantasy_team_players'::regclass) then
    alter table fantasy_private.fantasy_team_players add constraint fantasy_team_players_lobby_id_member_id_fkey FOREIGN KEY (lobby_id, member_id) REFERENCES fantasy_private.fantasy_teams(lobby_id, member_id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'fantasy_team_players_lobby_id_tournament_id_fkey' and conrelid = 'fantasy_private.fantasy_team_players'::regclass) then
    alter table fantasy_private.fantasy_team_players add constraint fantasy_team_players_lobby_id_tournament_id_fkey FOREIGN KEY (lobby_id, tournament_id) REFERENCES fantasy_private.lobbies(id, tournament_id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'fantasy_team_players_tournament_id_player_id_fkey' and conrelid = 'fantasy_private.fantasy_team_players'::regclass) then
    alter table fantasy_private.fantasy_team_players add constraint fantasy_team_players_tournament_id_player_id_fkey FOREIGN KEY (tournament_id, player_id) REFERENCES fantasy_private.tournament_players(tournament_id, player_id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'fantasy_teams_lobby_id_member_id_fkey' and conrelid = 'fantasy_private.fantasy_teams'::regclass) then
    alter table fantasy_private.fantasy_teams add constraint fantasy_teams_lobby_id_member_id_fkey FOREIGN KEY (lobby_id, member_id) REFERENCES fantasy_private.lobby_members(lobby_id, id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'lobbies_created_by_fkey' and conrelid = 'fantasy_private.lobbies'::regclass) then
    alter table fantasy_private.lobbies add constraint lobbies_created_by_fkey FOREIGN KEY (created_by) REFERENCES fantasy_private.users(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'lobbies_tournament_id_fkey' and conrelid = 'fantasy_private.lobbies'::regclass) then
    alter table fantasy_private.lobbies add constraint lobbies_tournament_id_fkey FOREIGN KEY (tournament_id) REFERENCES fantasy_private.tournaments(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'lobby_invites_lobby_id_fkey' and conrelid = 'fantasy_private.lobby_invites'::regclass) then
    alter table fantasy_private.lobby_invites add constraint lobby_invites_lobby_id_fkey FOREIGN KEY (lobby_id) REFERENCES fantasy_private.lobbies(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'lobby_members_lobby_id_fkey' and conrelid = 'fantasy_private.lobby_members'::regclass) then
    alter table fantasy_private.lobby_members add constraint lobby_members_lobby_id_fkey FOREIGN KEY (lobby_id) REFERENCES fantasy_private.lobbies(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'lobby_members_user_id_fkey' and conrelid = 'fantasy_private.lobby_members'::regclass) then
    alter table fantasy_private.lobby_members add constraint lobby_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES fantasy_private.users(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'lobby_settings_lobby_id_fkey' and conrelid = 'fantasy_private.lobby_settings'::regclass) then
    alter table fantasy_private.lobby_settings add constraint lobby_settings_lobby_id_fkey FOREIGN KEY (lobby_id) REFERENCES fantasy_private.lobbies(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'lobby_settings_lobby_id_tournament_id_fkey' and conrelid = 'fantasy_private.lobby_settings'::regclass) then
    alter table fantasy_private.lobby_settings add constraint lobby_settings_lobby_id_tournament_id_fkey FOREIGN KEY (lobby_id, tournament_id) REFERENCES fantasy_private.lobbies(id, tournament_id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'lobby_settings_tournament_id_skill_set_id_fkey' and conrelid = 'fantasy_private.lobby_settings'::regclass) then
    alter table fantasy_private.lobby_settings add constraint lobby_settings_tournament_id_skill_set_id_fkey FOREIGN KEY (tournament_id, skill_set_id) REFERENCES fantasy_private.tournament_skill_sets(tournament_id, skill_set_id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'lobby_skill_slots_lobby_id_skill_set_id_fkey' and conrelid = 'fantasy_private.lobby_skill_slots'::regclass) then
    alter table fantasy_private.lobby_skill_slots add constraint lobby_skill_slots_lobby_id_skill_set_id_fkey FOREIGN KEY (lobby_id, skill_set_id) REFERENCES fantasy_private.lobby_settings(lobby_id, skill_set_id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'lobby_skill_slots_skill_set_id_skill_version_id_fkey' and conrelid = 'fantasy_private.lobby_skill_slots'::regclass) then
    alter table fantasy_private.lobby_skill_slots add constraint lobby_skill_slots_skill_set_id_skill_version_id_fkey FOREIGN KEY (skill_set_id, skill_version_id) REFERENCES fantasy_private.skill_set_items(skill_set_id, skill_version_id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'lobby_standings_lobby_id_member_id_fkey' and conrelid = 'fantasy_private.lobby_standings'::regclass) then
    alter table fantasy_private.lobby_standings add constraint lobby_standings_lobby_id_member_id_fkey FOREIGN KEY (lobby_id, member_id) REFERENCES fantasy_private.fantasy_teams(lobby_id, member_id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'lobby_standings_lobby_id_tournament_id_fkey' and conrelid = 'fantasy_private.lobby_standings'::regclass) then
    alter table fantasy_private.lobby_standings add constraint lobby_standings_lobby_id_tournament_id_fkey FOREIGN KEY (lobby_id, tournament_id) REFERENCES fantasy_private.lobbies(id, tournament_id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'lobby_standings_tournament_id_publication_id_fkey' and conrelid = 'fantasy_private.lobby_standings'::regclass) then
    alter table fantasy_private.lobby_standings add constraint lobby_standings_tournament_id_publication_id_fkey FOREIGN KEY (tournament_id, publication_id) REFERENCES fantasy_private.result_publications(tournament_id, id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'notification_logs_notification_id_fkey' and conrelid = 'fantasy_private.notification_logs'::regclass) then
    alter table fantasy_private.notification_logs add constraint notification_logs_notification_id_fkey FOREIGN KEY (notification_id) REFERENCES fantasy_private.notification_queue(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'notification_queue_lobby_id_fkey' and conrelid = 'fantasy_private.notification_queue'::regclass) then
    alter table fantasy_private.notification_queue add constraint notification_queue_lobby_id_fkey FOREIGN KEY (lobby_id) REFERENCES fantasy_private.lobbies(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'notification_queue_tournament_id_fkey' and conrelid = 'fantasy_private.notification_queue'::regclass) then
    alter table fantasy_private.notification_queue add constraint notification_queue_tournament_id_fkey FOREIGN KEY (tournament_id) REFERENCES fantasy_private.tournaments(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'notification_queue_user_id_fkey' and conrelid = 'fantasy_private.notification_queue'::regclass) then
    alter table fantasy_private.notification_queue add constraint notification_queue_user_id_fkey FOREIGN KEY (user_id) REFERENCES fantasy_private.users(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'notification_settings_user_id_fkey' and conrelid = 'fantasy_private.notification_settings'::regclass) then
    alter table fantasy_private.notification_settings add constraint notification_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES fantasy_private.users(id) ON DELETE CASCADE;
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'player_game_results_entered_by_fkey' and conrelid = 'fantasy_private.player_game_results'::regclass) then
    alter table fantasy_private.player_game_results add constraint player_game_results_entered_by_fkey FOREIGN KEY (entered_by) REFERENCES fantasy_private.users(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'player_game_results_tournament_id_game_id_fkey' and conrelid = 'fantasy_private.player_game_results'::regclass) then
    alter table fantasy_private.player_game_results add constraint player_game_results_tournament_id_game_id_fkey FOREIGN KEY (tournament_id, game_id) REFERENCES fantasy_private.tournament_games(tournament_id, id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'player_game_results_tournament_id_player_id_fkey' and conrelid = 'fantasy_private.player_game_results'::regclass) then
    alter table fantasy_private.player_game_results add constraint player_game_results_tournament_id_player_id_fkey FOREIGN KEY (tournament_id, player_id) REFERENCES fantasy_private.tournament_players(tournament_id, player_id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'player_skill_assignments_lobby_id_member_id_player_slot_nu_fkey' and conrelid = 'fantasy_private.player_skill_assignments'::regclass) then
    alter table fantasy_private.player_skill_assignments add constraint player_skill_assignments_lobby_id_member_id_player_slot_nu_fkey FOREIGN KEY (lobby_id, member_id, player_slot_number) REFERENCES fantasy_private.fantasy_team_players(lobby_id, member_id, slot_number);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'player_skill_assignments_lobby_id_member_id_skill_slot_id_fkey' and conrelid = 'fantasy_private.player_skill_assignments'::regclass) then
    alter table fantasy_private.player_skill_assignments add constraint player_skill_assignments_lobby_id_member_id_skill_slot_id_fkey FOREIGN KEY (lobby_id, member_id, skill_slot_id) REFERENCES fantasy_private.draft_skill_picks(lobby_id, member_id, skill_slot_id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'players_created_by_fkey' and conrelid = 'fantasy_private.players'::regclass) then
    alter table fantasy_private.players add constraint players_created_by_fkey FOREIGN KEY (created_by) REFERENCES fantasy_private.users(id) ON DELETE SET NULL;
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'result_publications_published_by_fkey' and conrelid = 'fantasy_private.result_publications'::regclass) then
    alter table fantasy_private.result_publications add constraint result_publications_published_by_fkey FOREIGN KEY (published_by) REFERENCES fantasy_private.users(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'result_publications_tournament_id_fkey' and conrelid = 'fantasy_private.result_publications'::regclass) then
    alter table fantasy_private.result_publications add constraint result_publications_tournament_id_fkey FOREIGN KEY (tournament_id) REFERENCES fantasy_private.tournaments(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'result_publications_tournament_id_scoring_rule_id_fkey' and conrelid = 'fantasy_private.result_publications'::regclass) then
    alter table fantasy_private.result_publications add constraint result_publications_tournament_id_scoring_rule_id_fkey FOREIGN KEY (tournament_id, scoring_rule_id) REFERENCES fantasy_private.scoring_rules(tournament_id, id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'score_adjustments_created_by_fkey' and conrelid = 'fantasy_private.score_adjustments'::regclass) then
    alter table fantasy_private.score_adjustments add constraint score_adjustments_created_by_fkey FOREIGN KEY (created_by) REFERENCES fantasy_private.users(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'score_adjustments_lobby_id_member_id_fkey' and conrelid = 'fantasy_private.score_adjustments'::regclass) then
    alter table fantasy_private.score_adjustments add constraint score_adjustments_lobby_id_member_id_fkey FOREIGN KEY (lobby_id, member_id) REFERENCES fantasy_private.fantasy_teams(lobby_id, member_id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'scoring_rules_created_by_fkey' and conrelid = 'fantasy_private.scoring_rules'::regclass) then
    alter table fantasy_private.scoring_rules add constraint scoring_rules_created_by_fkey FOREIGN KEY (created_by) REFERENCES fantasy_private.users(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'scoring_rules_tournament_id_fkey' and conrelid = 'fantasy_private.scoring_rules'::regclass) then
    alter table fantasy_private.scoring_rules add constraint scoring_rules_tournament_id_fkey FOREIGN KEY (tournament_id) REFERENCES fantasy_private.tournaments(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'skill_set_items_skill_set_id_fkey' and conrelid = 'fantasy_private.skill_set_items'::regclass) then
    alter table fantasy_private.skill_set_items add constraint skill_set_items_skill_set_id_fkey FOREIGN KEY (skill_set_id) REFERENCES fantasy_private.skill_sets(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'skill_set_items_skill_version_id_fkey' and conrelid = 'fantasy_private.skill_set_items'::regclass) then
    alter table fantasy_private.skill_set_items add constraint skill_set_items_skill_version_id_fkey FOREIGN KEY (skill_version_id) REFERENCES fantasy_private.skill_versions(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'skill_sets_created_by_fkey' and conrelid = 'fantasy_private.skill_sets'::regclass) then
    alter table fantasy_private.skill_sets add constraint skill_sets_created_by_fkey FOREIGN KEY (created_by) REFERENCES fantasy_private.users(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'skill_versions_skill_id_fkey' and conrelid = 'fantasy_private.skill_versions'::regclass) then
    alter table fantasy_private.skill_versions add constraint skill_versions_skill_id_fkey FOREIGN KEY (skill_id) REFERENCES fantasy_private.skills(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'skills_created_by_fkey' and conrelid = 'fantasy_private.skills'::regclass) then
    alter table fantasy_private.skills add constraint skills_created_by_fkey FOREIGN KEY (created_by) REFERENCES fantasy_private.users(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'tournament_admins_assigned_by_fkey' and conrelid = 'fantasy_private.tournament_admins'::regclass) then
    alter table fantasy_private.tournament_admins add constraint tournament_admins_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES fantasy_private.users(id) ON DELETE SET NULL;
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'tournament_admins_tournament_id_fkey' and conrelid = 'fantasy_private.tournament_admins'::regclass) then
    alter table fantasy_private.tournament_admins add constraint tournament_admins_tournament_id_fkey FOREIGN KEY (tournament_id) REFERENCES fantasy_private.tournaments(id) ON DELETE RESTRICT;
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'tournament_admins_user_id_fkey' and conrelid = 'fantasy_private.tournament_admins'::regclass) then
    alter table fantasy_private.tournament_admins add constraint tournament_admins_user_id_fkey FOREIGN KEY (user_id) REFERENCES fantasy_private.users(id) ON DELETE RESTRICT;
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'tournament_games_tournament_id_fkey' and conrelid = 'fantasy_private.tournament_games'::regclass) then
    alter table fantasy_private.tournament_games add constraint tournament_games_tournament_id_fkey FOREIGN KEY (tournament_id) REFERENCES fantasy_private.tournaments(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'tournament_players_player_id_fkey' and conrelid = 'fantasy_private.tournament_players'::regclass) then
    alter table fantasy_private.tournament_players add constraint tournament_players_player_id_fkey FOREIGN KEY (player_id) REFERENCES fantasy_private.players(id) ON DELETE RESTRICT;
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'tournament_players_tournament_id_fkey' and conrelid = 'fantasy_private.tournament_players'::regclass) then
    alter table fantasy_private.tournament_players add constraint tournament_players_tournament_id_fkey FOREIGN KEY (tournament_id) REFERENCES fantasy_private.tournaments(id) ON DELETE RESTRICT;
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'tournament_result_totals_entered_by_fkey' and conrelid = 'fantasy_private.tournament_result_totals'::regclass) then
    alter table fantasy_private.tournament_result_totals add constraint tournament_result_totals_entered_by_fkey FOREIGN KEY (entered_by) REFERENCES fantasy_private.users(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'tournament_result_totals_tournament_id_player_id_fkey' and conrelid = 'fantasy_private.tournament_result_totals'::regclass) then
    alter table fantasy_private.tournament_result_totals add constraint tournament_result_totals_tournament_id_player_id_fkey FOREIGN KEY (tournament_id, player_id) REFERENCES fantasy_private.tournament_players(tournament_id, player_id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'tournament_settings_tournament_id_fkey' and conrelid = 'fantasy_private.tournament_settings'::regclass) then
    alter table fantasy_private.tournament_settings add constraint tournament_settings_tournament_id_fkey FOREIGN KEY (tournament_id) REFERENCES fantasy_private.tournaments(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'tournament_settings_tournament_id_scoring_rule_id_fkey' and conrelid = 'fantasy_private.tournament_settings'::regclass) then
    alter table fantasy_private.tournament_settings add constraint tournament_settings_tournament_id_scoring_rule_id_fkey FOREIGN KEY (tournament_id, scoring_rule_id) REFERENCES fantasy_private.scoring_rules(tournament_id, id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'tournament_skill_sets_skill_set_id_fkey' and conrelid = 'fantasy_private.tournament_skill_sets'::regclass) then
    alter table fantasy_private.tournament_skill_sets add constraint tournament_skill_sets_skill_set_id_fkey FOREIGN KEY (skill_set_id) REFERENCES fantasy_private.skill_sets(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'tournament_skill_sets_tournament_id_fkey' and conrelid = 'fantasy_private.tournament_skill_sets'::regclass) then
    alter table fantasy_private.tournament_skill_sets add constraint tournament_skill_sets_tournament_id_fkey FOREIGN KEY (tournament_id) REFERENCES fantasy_private.tournaments(id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conname = 'tournaments_created_by_fkey' and conrelid = 'fantasy_private.tournaments'::regclass) then
    alter table fantasy_private.tournaments add constraint tournaments_created_by_fkey FOREIGN KEY (created_by) REFERENCES fantasy_private.users(id) ON DELETE SET NULL;
  end if;
end $$;

CREATE INDEX IF NOT EXISTS fantasy_audit_created_idx ON fantasy_private.audit_logs USING btree (created_at DESC);

CREATE INDEX IF NOT EXISTS fantasy_draft_turns_member_idx ON fantasy_private.draft_turns USING btree (lobby_id, member_id);

CREATE INDEX IF NOT EXISTS fantasy_lobbies_tournament_idx ON fantasy_private.lobbies USING btree (tournament_id);

CREATE INDEX IF NOT EXISTS fantasy_lobby_members_user_idx ON fantasy_private.lobby_members USING btree (user_id);

CREATE INDEX IF NOT EXISTS fantasy_standings_position_idx ON fantasy_private.lobby_standings USING btree (lobby_id, publication_id, "position");

CREATE INDEX IF NOT EXISTS fantasy_notifications_pending_idx ON fantasy_private.notification_queue USING btree (scheduled_at) WHERE (status = 'pending'::text);

CREATE INDEX IF NOT EXISTS fantasy_player_results_player_idx ON fantasy_private.player_game_results USING btree (tournament_id, player_id);

CREATE INDEX IF NOT EXISTS fantasy_players_nickname_idx ON fantasy_private.players USING btree (lower(nickname));

CREATE INDEX IF NOT EXISTS fantasy_publications_latest_idx ON fantasy_private.result_publications USING btree (tournament_id, version DESC) WHERE (status = 'published'::text);

CREATE INDEX IF NOT EXISTS fantasy_tournament_admins_user_idx ON fantasy_private.tournament_admins USING btree (user_id);

CREATE INDEX IF NOT EXISTS fantasy_tournament_players_player_idx ON fantasy_private.tournament_players USING btree (player_id);

CREATE INDEX IF NOT EXISTS fantasy_tournaments_status_idx ON fantasy_private.tournaments USING btree (status, starts_at);

CREATE OR REPLACE FUNCTION fantasy_private.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION fantasy_private.create_notification_settings()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
    INSERT INTO fantasy_private.notification_settings (user_id)
    VALUES (NEW.id)
    ON CONFLICT (user_id) DO NOTHING;

    RETURN NEW;
END;
$function$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_trigger where tgname = 'fantasy_updated_at' and tgrelid = 'fantasy_private.lobbies'::regclass) then
    CREATE TRIGGER fantasy_updated_at BEFORE UPDATE ON fantasy_private.lobbies FOR EACH ROW EXECUTE FUNCTION fantasy_private.set_updated_at();
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_trigger where tgname = 'fantasy_updated_at' and tgrelid = 'fantasy_private.lobby_invites'::regclass) then
    CREATE TRIGGER fantasy_updated_at BEFORE UPDATE ON fantasy_private.lobby_invites FOR EACH ROW EXECUTE FUNCTION fantasy_private.set_updated_at();
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_trigger where tgname = 'fantasy_updated_at' and tgrelid = 'fantasy_private.lobby_settings'::regclass) then
    CREATE TRIGGER fantasy_updated_at BEFORE UPDATE ON fantasy_private.lobby_settings FOR EACH ROW EXECUTE FUNCTION fantasy_private.set_updated_at();
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_trigger where tgname = 'fantasy_updated_at' and tgrelid = 'fantasy_private.player_game_results'::regclass) then
    CREATE TRIGGER fantasy_updated_at BEFORE UPDATE ON fantasy_private.player_game_results FOR EACH ROW EXECUTE FUNCTION fantasy_private.set_updated_at();
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_trigger where tgname = 'fantasy_players_updated_at' and tgrelid = 'fantasy_private.players'::regclass) then
    CREATE TRIGGER fantasy_players_updated_at BEFORE UPDATE ON fantasy_private.players FOR EACH ROW EXECUTE FUNCTION fantasy_private.set_updated_at();
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_trigger where tgname = 'fantasy_updated_at' and tgrelid = 'fantasy_private.skills'::regclass) then
    CREATE TRIGGER fantasy_updated_at BEFORE UPDATE ON fantasy_private.skills FOR EACH ROW EXECUTE FUNCTION fantasy_private.set_updated_at();
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_trigger where tgname = 'fantasy_tournament_players_updated_at' and tgrelid = 'fantasy_private.tournament_players'::regclass) then
    CREATE TRIGGER fantasy_tournament_players_updated_at BEFORE UPDATE ON fantasy_private.tournament_players FOR EACH ROW EXECUTE FUNCTION fantasy_private.set_updated_at();
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_trigger where tgname = 'fantasy_updated_at' and tgrelid = 'fantasy_private.tournament_result_totals'::regclass) then
    CREATE TRIGGER fantasy_updated_at BEFORE UPDATE ON fantasy_private.tournament_result_totals FOR EACH ROW EXECUTE FUNCTION fantasy_private.set_updated_at();
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_trigger where tgname = 'fantasy_updated_at' and tgrelid = 'fantasy_private.tournament_settings'::regclass) then
    CREATE TRIGGER fantasy_updated_at BEFORE UPDATE ON fantasy_private.tournament_settings FOR EACH ROW EXECUTE FUNCTION fantasy_private.set_updated_at();
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_trigger where tgname = 'fantasy_tournaments_updated_at' and tgrelid = 'fantasy_private.tournaments'::regclass) then
    CREATE TRIGGER fantasy_tournaments_updated_at BEFORE UPDATE ON fantasy_private.tournaments FOR EACH ROW EXECUTE FUNCTION fantasy_private.set_updated_at();
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_catalog.pg_trigger where tgname = 'fantasy_create_user_settings' and tgrelid = 'fantasy_private.users'::regclass) then
    CREATE TRIGGER fantasy_create_user_settings AFTER INSERT ON fantasy_private.users FOR EACH ROW EXECUTE FUNCTION fantasy_private.create_notification_settings();
  end if;
end $$;
