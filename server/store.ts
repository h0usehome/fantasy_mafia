import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import postgres from 'postgres';
import { materialize, readRows } from './relational-read.ts';
import { persist } from './relational-write.ts';
import type { State } from './state.ts';

type Mutation<T> = { result: T; users?: string[] };
export interface Store {
  read(): Promise<State>;
  hasDueNotice(now: number): Promise<boolean>;
  close(): Promise<void>;
  write<T>(mutate: (state: State) => Mutation<T>): Promise<Mutation<T>>;
}
export function sqliteStore(filename: string, seed: () => State): Store {
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY CHECK (id = 1), document TEXT NOT NULL)');
  const select = db.prepare('SELECT document FROM state WHERE id = 1');
  const update = db.prepare('UPDATE state SET document = ? WHERE id = 1');
  if (!select.get()) db.prepare('INSERT OR IGNORE INTO state (id, document) VALUES (1, ?)').run(JSON.stringify(seed()));
  function read() { return JSON.parse(select.get()!.document as string) as State; }
  return {
    async read() { return read(); },
    async hasDueNotice(now) { return read().outbox.some(item => item.due <= now); },
    async close() { db.close(); },
    async write(mutate) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const state = read();
        const mutation = mutate(state);
        if (mutation.users?.length) state.revision++;
        update.run(JSON.stringify(state));
        db.exec('COMMIT');
        return mutation;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
export async function postgresStore(url: string): Promise<Store> {
  const sql = postgres(url, { max: 5, prepare: false, connect_timeout: 10, onnotice: () => {} });
  try {
    await sql`select auth_user_id from fantasy_private.users limit 0`;
    await sql`select id from fantasy_private.result_imports limit 0`;
    await sql`select t.deleted_at, l.deleted_at from fantasy_private.tournaments t cross join fantasy_private.lobbies l limit 0`;
    await sql`select is_ready from fantasy_private.lobby_members limit 0`;
    await sql`select bonus_mode from fantasy_private.lobby_settings limit 0`;
    await sql`select skill_slot_id from fantasy_private.shared_skill_assignments limit 0`;
  } catch (error) {
    await sql.end();
    throw error;
  }
  return {
    async close() { await sql.end(); },
    async read() {
      return sql.begin('isolation level repeatable read read only', async tx => materialize(await readRows(tx)));
    },
    async hasDueNotice(now) {
      const [row] = await sql<{ ready: boolean }[]>`select exists (
        select from fantasy_private.notification_queue where status in ('pending', 'processing') and scheduled_at <= ${new Date(now).toISOString()}
      ) as ready`;
      return row.ready;
    },
    async write(mutate) {
      return sql.begin(async tx => {
        await tx`set local lock_timeout = '8s'`;
        await tx`select pg_advisory_xact_lock(683305492, 1771400749)`;
        const rows = await readRows(tx);
        const before = materialize(rows);
        const state = structuredClone(before);
        const mutation = mutate(state);
        await persist(tx, rows, before, state);
        const users = [...new Set((mutation.users ?? []).flatMap(id => state.people[id]?.authId ?? []))].sort();
        if (users.length) await tx`insert into public.fantasy_signals (user_id, revision)
          select id, 1 from auth.users where id = any(${users}::uuid[]) order by id
          on conflict (user_id) do update set revision = public.fantasy_signals.revision + 1`;
        return mutation;
      });
    },
  };
}
