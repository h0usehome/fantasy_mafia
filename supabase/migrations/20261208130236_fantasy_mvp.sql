-- Private transactional state for the first, low-volume version.
create schema if not exists fantasy_private;
revoke all on schema fantasy_private from public, anon, authenticated;
create table fantasy_private.state (
  singleton boolean primary key default true check (singleton),
  document jsonb not null check (jsonb_typeof(document) = 'object')
);
alter table fantasy_private.state enable row level security;
revoke all on fantasy_private.state from public, anon, authenticated;

-- Realtime carries invalidations only. Game data stays behind the application API.
create table public.fantasy_signals (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null check (revision > 0)
);
alter table public.fantasy_signals enable row level security;
revoke all on public.fantasy_signals from public, anon, authenticated;
grant select on public.fantasy_signals to authenticated;
create policy "read own signal" on public.fantasy_signals
  for select to authenticated using ((select auth.uid()) = user_id);
alter publication supabase_realtime add table public.fantasy_signals;

-- Files are fetched by the application server, including through its same-origin poster renderer.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fantasy-media', 'fantasy-media', false, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
