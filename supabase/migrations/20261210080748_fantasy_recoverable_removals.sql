set local lock_timeout = '5s';

alter table fantasy_private.tournaments add column if not exists deleted_at timestamptz;
alter table fantasy_private.lobbies add column if not exists deleted_at timestamptz;
