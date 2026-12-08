import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

test('миграция: приватное состояние, RLS сигналов и публикация Realtime', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema storage;
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit int, allowed_mime_types text[]);
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      grant usage on schema auth to authenticated;
      create publication supabase_realtime;
    `);
    const folder = new URL('../supabase/migrations/', import.meta.url);
    for (const file of (await readdir(folder)).sort()) await db.exec(await readFile(new URL(file, folder), 'utf8'));
    assert.equal((await db.query("select tablename from pg_publication_tables where pubname = 'supabase_realtime'")).rows.length, 1);
    const actor = '00000000-0000-4000-8000-000000000001';
    const stranger = '00000000-0000-4000-8000-000000000002';
    await db.query('insert into auth.users values ($1), ($2)', [actor, stranger]);
    await db.exec('insert into public.fantasy_signals select id, 1 from auth.users');
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [actor]);
    assert.deepEqual((await db.query('select user_id from public.fantasy_signals')).rows, [{ user_id: actor }]);
    await assert.rejects(db.query('update public.fantasy_signals set revision = 2'), /permission denied/);
    await assert.rejects(db.query('select * from fantasy_private.state'), /permission denied/);
    await assert.rejects(db.query('select * from fantasy_private.result_imports'), /permission denied/);
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query('select * from public.fantasy_signals'), /permission denied/);
  } finally { await db.close(); }
});
