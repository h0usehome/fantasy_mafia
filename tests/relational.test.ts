import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import postgres from 'postgres';
import { adminView, confirmImport, execute, homeView, planImport, parseCommand, viewLobby } from '../server/game.ts';
import { postgresStore } from '../server/store.ts';
import { playerSequence } from '../src/model.ts';
import { calculateStandings } from '../src/scoring.ts';
import type { Result } from '../src/model.ts';
import type { Command } from '../server/game.ts';

const url = process.env.MAFIA_TEST_DATABASE_URL;
test('PostgreSQL: два подключения, независимые драфты, публикации и права', { skip: !url }, async () => {
  assert.ok(url && ['127.0.0.1', 'localhost'].includes(new URL(url).hostname), 'Используйте изолированный PostgreSQL на loopback');
  const sql = postgres(url, { prepare: false });
  const db = await postgresStore(url);
  const second = await postgresStore(url);
  const [owner, authId, ordinary, scoped] = Array.from({ length: 4 }, randomUUID);
  const play = (id: string, command: Command, store = db) => store.write(state => {
    const result = execute(state, state.people[id], parseCommand(command));
    return { result, users: result.users };
  }).then(({ result }) => {
    if (result.error) throw result.error;
    return result;
  });

  try {
    await sql`insert into auth.users (id) values (${authId})`;
    const seed = Date.now() % 100_000_000_000;
    await sql`insert into fantasy_private.users (id, telegram_id, display_name, auth_user_id) values
      (${owner}, ${seed}, 'Проверка: владелец', ${authId}),
      (${ordinary}, ${seed + 1}, 'Проверка: участник', null),
      (${scoped}, ${seed + 2}, 'Проверка: администратор турнира', null)`;
    await sql`insert into fantasy_private.admins (user_id, role) values (${owner}, 'owner')`;
    const run = (command: Command) => play(owner, command);
    const name = 'Integration ' + randomUUID().slice(0, 8);
    const ids: string[] = [];
    for (let index = 1; index <= 10; index++) {
      const { id } = await run({ type: 'savePlayer', player: { nickname: name + ' ' + index, image: '', note: '' } });
      ids.push(id!);
    }
    const skill = await run({ type: 'saveAbility', ability: { name, image: '', description: '', condition: 'any', key: '', limit: 0,
      bonus: 0, multiplier: 1, effect: { type: 'positive_metric_multiplier', metric: 'base_points', amount: 0.1234 } } });
    const set = await run({ type: 'saveSkillSet', name, description: '', items: [{ abilityId: skill.id!, copies: 20 }] });
    const template = { name, description: '', cover: '', start: '2026-12-08', end: '2026-12-09', games: 2, size: 10,
      roster: ids.map(playerId => ({ playerId })), abilities: [], abilityCount: 2, roles: ['civilian'],
      events: [], status: 'upcoming' as const, draft: false, skillSetIds: [set.id!] };
    const { id: tournament } = await run({ type: 'saveTournament', tournament: { ...template, test: true } });
    const { id: realTournament } = await run({ type: 'saveTournament', tournament: template });
    assert.ok(tournament && realTournament);
    const secondSkill = await run({ type: 'saveAbility', ability: { name: name + ' fixed', image: '', description: '',
      condition: 'any', key: '', limit: 0, bonus: 0, multiplier: 1, effect: { type: 'fixed_bonus', amount: 1 } } });
    const sharedSet = await run({ type: 'saveSkillSet', name: name + ' shared', description: '',
      items: [{ abilityId: skill.id!, copies: 20 }, { abilityId: secondSkill.id!, copies: 1 }] });
    await run({ type: 'saveTournament', tournament: { ...template, id: realTournament, skillSetIds: [set.id!, sharedSet.id!] } });
    const withoutSet = await run({ type: 'saveTournament', tournament: { ...template, name: name + ' without set', skillSetIds: [] } });
    for (const mode of ['none', 'free'] as const) {
      const { id: lobbyId } = await run({ type: 'createLobby', tournamentId: mode === 'none' ? withoutSet.id! : realTournament,
        name: name + ' ' + mode, password: 'mode-pass', capacity: 2, mode, teamSize: 2,
        skillSetId: mode === 'free' ? sharedSet.id : undefined });
      assert.ok(lobbyId);
      const beforeJoin = await second.read();
      assert.throws(() => viewLobby(beforeJoin, lobbyId, beforeJoin.people[ordinary]), /Доступ/);
      for (const id of [owner, ordinary]) await play(id, { type: 'join', lobbyId, password: 'mode-pass' });
      const recruiting = await second.read();
      const preview = viewLobby(recruiting, lobbyId, recruiting.people[ordinary]);
      assert.equal(preview.lobby.mode, mode);
      assert.equal(preview.players.length, 10);
      assert.equal(preview.abilities.length, mode === 'free' ? 2 : 0);
      assert.equal(preview.standings.length, 2);
      assert.equal(preview.publishedGames, 0);
      await run({ type: 'control', lobbyId, action: 'start' });
      for (let i = 0; i < 4; i++) {
        const state = await second.read();
        const lobby = state.lobbies[lobbyId];
        const userId = playerSequence(lobby, 10)[i];
        await play(userId, { type: 'pick', lobbyId, phase: 'draft', itemId: ids[i], expectedTurn: lobby.turn, requestId: randomUUID() });
      }
      const picked = await second.read();
      const lobby = picked.lobbies[lobbyId];
      assert.equal(lobby.stage, 'confirmation');
      assert.deepEqual(lobby.abilityPicks, []);
      if (mode === 'free') {
        const [one, two] = lobby.slots!;
        for (const userId of [ordinary, owner]) {
          const [first, second] = lobby.picks.filter(pick => pick.userId === userId).map(pick => pick.itemId);
          const assign = { type: 'assign', lobbyId, confirm: true } as const;
          await assert.rejects(play(userId, { ...assign, assignments: { [first]: [one.id], [second]: [one.id] } }), /повторы/);
          await play(userId, { ...assign, assignments: { [first]: [one.id], [second]: [two.id] } });
        }
        const [{ total }] = await sql`select count(*)::int as total from fantasy_private.shared_skill_assignments where lobby_id = ${lobbyId}`;
        assert.equal(total, 4);
      } else for (const userId of [owner, ordinary]) await play(userId, { type: 'confirm', lobbyId });
      await run({ type: 'control', lobbyId, action: 'begin' });
      const final = await second.read();
      assert.equal(final.lobbies[lobbyId].stage, 'playing');
      const scoreboard = calculateStandings(final.tournaments[lobby.tournamentId], final.lobbies[lobbyId],
        ids.slice(0, 4).map(playerId => ({ game: 1, playerId, role: 'civilian', base: 10, judge: 0, outcome: 'win', events: {} })), []);
      assert.ok(scoreboard.every(row => row.base === 20 && (mode === 'free' ? row.bonus > 0 : row.bonus === 0)));
    }
    await run({ type: 'assignAdmins', tournamentId: realTournament, users: [scoped] });
    const [a,b,c] = await Promise.all([tournament, tournament, realTournament].map((tournamentId, index) =>
      run({ type: 'createLobby', tournamentId, name: name + ' ' + index, password: 'local-game-password', capacity: 5, mode: 'exclusive',
        teamSize: 2, abilityCount: 2, skillSetId: set.id, allowSpectators: true }).then(result => result.id!)));
    const start = await db.read();
    assert.equal(adminView(start, start.people[scoped]).tournaments.find(item => item.id === tournament), undefined);
    assert.equal(homeView(start, start.people[ordinary], false).tournaments.find(item => item.id === tournament), undefined);
    assert.throws(() => viewLobby(start, a, start.people[ordinary]), /Доступ/);
    await assert.rejects(play(scoped, { type: 'testLobby', lobbyId: a, action: 'fill' }), /недоступен/);
    await assert.rejects(run({ type: 'testLobby', lobbyId: c, action: 'fill' }), /владельцу/);
    assert.equal(homeView(start, start.people[owner], false).lobbies.find(item => item.id === c)?.canJoin, true);
    await assert.rejects(run({ type: 'join', lobbyId: c, password: 'wrong' }), /Неверный пароль/);
    await run({ type: 'join', lobbyId: c, password: 'local-game-password' });
    const joined = await second.read();
    assert.equal(joined.people[owner].role, 'owner');
    const ownLobby = homeView(joined, joined.people[owner], false).lobbies.find(item => item.id === c);
    assert.equal(ownLobby?.joined, true);
    assert.equal(ownLobby?.canJoin, false);
    for (let index = 0; index < 5; index++) {
      await assert.rejects(play(ordinary, { type: 'join', lobbyId: c, password: 'wrong' }), /Неверный пароль/);
    }
    await assert.rejects(play(ordinary, { type: 'join', lobbyId: c, password: 'local-game-password' }), /Слишком много/);
    const selfService = await run({ type: 'createLobby', tournamentId: realTournament, name: name + ' participants', password: 'local-self-service',
      capacity: 2, mode: 'exclusive', teamSize: 2, abilityCount: 1, skillSetId: set.id }).then(result => result.id!);
    await assert.rejects(play(ordinary, { type: 'setReady', lobbyId: selfService, ready: true }), /Сначала вступите/);
    for (const id of [ordinary, scoped]) await play(id, { type: 'join', lobbyId: selfService, password: 'local-self-service' });
    await play(ordinary, { type: 'setReady', lobbyId: selfService, ready: true });
    assert.deepEqual((await second.read()).lobbies[selfService].ready, [ordinary]);
    await play(ordinary, { type: 'leave', lobbyId: selfService });
    const [left] = await sql`select status, is_ready from fantasy_private.lobby_members where lobby_id = ${selfService} and user_id = ${ordinary}`;
    assert.deepEqual(left, { status: 'left', is_ready: false });
    await play(scoped, { type: 'setReady', lobbyId: selfService, ready: true });
    assert.equal((await second.read()).lobbies[selfService].stage, 'recruiting');
    await play(scoped, { type: 'setReady', lobbyId: selfService, ready: false });
    await play(ordinary, { type: 'join', lobbyId: selfService, password: 'local-self-service' });
    assert.deepEqual((await second.read()).lobbies[selfService].ready, []);
    await Promise.all([
      play(ordinary, { type: 'setReady', lobbyId: selfService, ready: true }),
      play(scoped, { type: 'setReady', lobbyId: selfService, ready: true }, second),
    ]);
    const automatic = (await second.read()).lobbies[selfService];
    assert.equal(automatic.stage, 'draft');
    assert.equal(automatic.playerOrder.length, 2);
    const [draftCount] = await sql`select count(*)::int as total from fantasy_private.drafts where lobby_id = ${selfService}`;
    assert.equal(draftCount.total, 1);
    await assert.rejects(play(ordinary, { type: 'leave', lobbyId: selfService }), /до начала драфта/);
    const realLobbyRemoval = { type: 'deleteLobby', lobbyId: selfService, name: automatic.name } as const;
    await assert.rejects(play(ordinary, realLobbyRemoval), /права администратора/);
    await play(scoped, realLobbyRemoval);
    const hiddenLobby = await second.read();
    assert.ok(hiddenLobby.lobbies[selfService].deletedAt);
    assert.equal(homeView(hiddenLobby, hiddenLobby.people[ordinary], false).lobbies.some(item => item.id === selfService), false);
    assert.throws(() => viewLobby(hiddenLobby, selfService, hiddenLobby.people[owner]), /Лобби удалено/);
    assert.ok(homeView(hiddenLobby, hiddenLobby.people[owner], false).lobbies.some(item => item.id === c));
    assert.equal(hiddenLobby.outbox.some(item => item.lobbyId === selfService), false);
    await play(scoped, { type: 'restoreLobby', lobbyId: selfService, name: automatic.name });
    const restored = (await second.read()).lobbies[selfService];
    assert.deepEqual(restored, automatic);

    const realName = start.tournaments[realTournament].name;
    await assert.rejects(play(ordinary, { type: 'deleteTournament', tournamentId: realTournament, name: realName }), /права администратора/);
    await run({ type: 'deleteTournament', tournamentId: realTournament, name: realName });
    const hiddenTournament = await second.read();
    assert.equal(homeView(hiddenTournament, hiddenTournament.people[owner], false).lobbies.some(item => item.id === c), false);
    assert.ok(adminView(hiddenTournament, hiddenTournament.people[owner]).tournaments.find(item => item.id === realTournament)?.deletedAt);
    assert.throws(() => viewLobby(hiddenTournament, c, hiddenTournament.people[owner]), /Лобби удалено/);
    await assert.rejects(run({ type: 'createLobby', tournamentId: realTournament, name: 'Closed', password: 'local-pass', capacity: 2, mode: 'exclusive' }), /Турнир удалён/);
    await run({ type: 'restoreTournament', tournamentId: realTournament, name: realName });
    assert.deepEqual((await second.read()).lobbies[selfService], automatic);

    await run({ type: 'testLobby', lobbyId: a, action: 'fill' });
    await run({ type: 'control', lobbyId: a, action: 'start' });
    const active = (await db.read()).lobbies[a];
    const manager = active.playerOrder[0];
    const pick = { type: 'pick', lobbyId: a, itemId: ids[0], phase: 'draft', expectedTurn: active.turn,
      requestId: randomUUID(), actingUserId: manager } as const;
    await assert.rejects(run({ ...pick, actingUserId: active.playerOrder[1] }), /ход другого/);
    await run({ type: 'control', lobbyId: a, action: 'pause' });
    await assert.rejects(run(pick), /на паузе/);
    await run({ type: 'control', lobbyId: a, action: 'resume' });
    const competing = await Promise.allSettled([run(pick), play(owner, { ...pick, itemId: ids[1], requestId: randomUUID() }, second)]);
    assert.equal(competing.filter(result => result.status === 'fulfilled').length, 1);
    if (competing[0].status === 'fulfilled') assert.equal((await run(pick)).replayed, true);
    await run({ type: 'testLobby', lobbyId: a, action: 'auto' });
    await run({ type: 'testLobby', lobbyId: b, action: 'fill' });
    await run({ type: 'control', lobbyId: b, action: 'start' });
    await run({ type: 'testLobby', lobbyId: b, action: 'auto' });
    const ready = await second.read();
    for (const id of [a,b]) {
      const room = ready.lobbies[id];
      assert.deepEqual(room.picks.map(item => item.userId), playerSequence(room, 10));
      assert.equal(new Set(room.abilityPicks.map(item => item.itemId)).size, 20);
      assert.equal(room.confirmed.length, 5);
      await run({ type: 'control', lobbyId: id, action: 'begin' });
      await assert.rejects(run({ type: 'assign', lobbyId: id, assignments: {}, actingUserId: room.members[0] }), /заблокирован/);
    }
    const results: Result[] = [1,2].flatMap(game => ids.map(playerId => ({ game, playerId, role: 'civilian',
      outcome: 'win', events: {}, base: 1.2345, judge: 1.38, additional: 1.88, penalty: 0.0001 })));
    const csv = (rows: Result[]) => 'game,table,player,role,outcome,base,judge,additional,penalty,discipline\n' +
      rows.map(row => [row.game, row.table ?? 1, row.playerId, row.role, row.outcome, row.base, row.judge,
        row.additional, row.penalty, row.disciplinary?.[0] ?? ''].join(',')).join('\n');
    const upload = (source: string, allowMissing = false, expectedBase?: string) => db.write(state => {
      const actor = state.people[owner];
      const plan = planImport(state, actor, tournament, source, {});
      if (expectedBase && plan.base !== expectedBase) throw new Error('Устаревший предпросмотр');
      const result = confirmImport(state, actor, tournament, 'source.csv', plan, allowMissing, false);
      return { result, users: result.users };
    });
    const first = csv(results.filter(row => row.game === 1));
    await assert.rejects(run({ type: 'saveResults', tournamentId: tournament, rows: [{ ...results[0], disciplinary: [] }] }), /CSV/);
    const initial = await second.read();
    const base = planImport(initial, initial.people[owner], tournament, first, {}).base;
    const writers = await Promise.allSettled([upload(first, false, base), upload(first, false, base)]);
    assert.equal(writers.filter(write => write.status === 'fulfilled').length, 1);
    const stale = writers.find(write => write.status === 'rejected');
    assert.match(stale?.reason.message, /Устаревший/);
    await upload(first);
    await run({ type: 'publish', tournamentId: tournament });
    await run({ type: 'publish', tournamentId: tournament });
    const partial = await second.read();
    const publications = () => sql`select id, version, status from fantasy_private.result_publications where tournament_id = ${tournament} order by version`;
    const [version1] = await publications();
    assert.equal((await publications()).length, 1);
    assert.equal(partial.imports?.[tournament]?.length, 1);
    assert.equal(viewLobby(partial, a, partial.people[owner]).publishedGames, 1);
    assert.equal(viewLobby(partial, a, partial.people[owner]).standings[0].total, 6.8381492);
    await assert.rejects(sql`update fantasy_private.result_publications set is_final = true where id = ${version1.id}`, /immutable/);
    await assert.rejects(sql`delete from fantasy_private.lobby_standings where publication_id = ${version1.id}`, /immutable/);
    const corrected = [...results];
    corrected[0] = { ...results[0], table: 2, disciplinary: ['отметка'], base: 2.2345 };
    await upload(csv(corrected));
    await assert.rejects(upload(first), /Подтвердите/);
    const withTable = await second.read();
    assert.equal(withTable.results[tournament].length, 20);
    assert.equal(withTable.results[tournament].find(row => row.playerId === corrected[0].playerId && row.game === 1)?.table, 2);
    const extra = await run({ type: 'createLobby', tournamentId: tournament, name: 'Отмена', password: 'pass',
      capacity: 5, teamSize: 2, mode: 'exclusive', skillSetId: set.id });
    await run({ type: 'cancelLobby', lobbyId: extra.id!, name: 'Отмена' });
    await run({ type: 'publish', tournamentId: tournament });
    await run({ type: 'publish', tournamentId: tournament, final: true });
    corrected[1] = { ...corrected[1], base: 3.2345 };
    await upload(csv(corrected));
    await upload(csv(corrected));
    assert.equal((await publications()).length, 4);
    await run({ type: 'testLobby', lobbyId: a, action: 'reset' });
    const reset = await second.read();
    assert.equal(reset.lobbies[a].picks.length, 0);
    assert.equal(reset.lobbies[b].picks.length, 10);
    assert.equal(viewLobby(reset, b, reset.people[owner]).publishedGames, 2);
    assert.equal(reset.results[tournament].length, 20);
    assert.equal(reset.outbox.filter(item => item.tournamentId === tournament).length, 0);
    const [signal] = await sql`select user_id from public.fantasy_signals where user_id = ${authId}`;
    assert.equal(signal.user_id, authId);
    await assert.rejects(play(ordinary, { type: 'deleteLobby', lobbyId: b, name: reset.lobbies[b].name }), /недоступен|права/);
    await run({ type: 'deleteLobby', lobbyId: b, name: reset.lobbies[b].name });
    const cleaned = await second.read();
    assert.equal(cleaned.lobbies[b], undefined);
    assert.equal(cleaned.results[tournament].length, 20);
    assert.equal((await publications()).length, 4);
    await run({ type: 'deleteTournament', tournamentId: tournament, name: cleaned.tournaments[tournament].name });
    const remaining = await second.read();
    assert.equal(remaining.tournaments[tournament], undefined);
    assert.ok(ids.every(id => remaining.players[id]));
    assert.ok(remaining.skillSets?.[set.id!]);

  } finally {
    await Promise.all([db.close(), second.close(), sql.end()]);
  }
});
