import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import postgres from 'postgres';
import type { State } from './state.ts';

type Mutation<T> = { result: T; users?: string[] };
export interface Store {
  read(): Promise<State>;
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
export async function postgresStore(url: string, seed: () => State): Promise<Store> {
  const sql = postgres(url, { max: 5, prepare: false, connect_timeout: 10 });
  await sql`insert into fantasy_private.state (document) values (${sql.json(seed() as unknown as Parameters<typeof sql.json>[0])}) on conflict do nothing`;
  return {
    async close() { await sql.end(); },
    async read() {
      const [row] = await sql<{ document: State }[]>`select document from fantasy_private.state where singleton`;
      return row.document;
    },
    async write(mutate) {
      return sql.begin(async tx => {
        await tx`set local lock_timeout = '5s'`;
        const [row] = await tx<{ document: State }[]>`select document from fantasy_private.state where singleton for update`;
        const state = row.document;
        const mutation = mutate(state);
        if (mutation.users?.length) {
          state.revision++;
          const users = [...new Set(mutation.users)];
          await tx`insert into public.fantasy_signals (user_id, revision)
            select id, 1 from auth.users where id = any(${users}::uuid[]) order by id
            on conflict (user_id) do update set revision = public.fantasy_signals.revision + 1`;
        }
        await tx`update fantasy_private.state set document = ${tx.json(state as unknown as Parameters<typeof tx.json>[0])} where singleton`;
        return mutation;
      });
    },
  };
}
