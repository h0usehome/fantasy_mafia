alter table fantasy_private.lobby_members
  add column if not exists is_ready boolean not null default false;
