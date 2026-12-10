import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import test from 'node:test';
import { abilitySequence, formats, playerSequence, resolveRoster, snake } from '../src/model.ts';
import { execute, homeView, parseCommand, viewLobby } from '../server/game.ts';
import type { Command } from '../server/game.ts';
import { demoState, newLobby } from '../server/state.ts';
import type { State } from '../server/state.ts';
import { sqliteStore } from '../server/store.ts';
import { validateTelegram } from '../server/telegram.ts';

const fixtures = demoState();
const fixture = () => structuredClone(fixtures);
const tournamentId = 'night-cup';
const play = (state: State, id: string, command: Command) => execute(state, state.people[id], parseCommand(command));
const admin = (state: State, command: Command) => play(state, 'admin', command);
function draftPick(state: State, lobbyId: string, phase: 'draft' | 'abilities', itemId: string) {
  const lobby = state.lobbies[lobbyId];
  const tournament = state.tournaments[lobby.tournamentId];
  const next = phase === 'draft' ? playerSequence(lobby, tournament.size)[lobby.picks.length]
    : abilitySequence(lobby, tournament.abilityCount)[lobby.abilityPicks.length];
  return play(state, next, { type: 'pick', lobbyId, phase, itemId, expectedTurn: lobby.turn, requestId: randomUUID() });
}
function draftRoom(state: State, lobbyId: string, mode: 'free' | 'exclusive') {
  const lobby = newLobby(lobbyId, tournamentId, 'Лобби для проверки', 4, mode, 'demo-pass');
  state.lobbies[lobbyId] = { ...lobby, members: ['u1', 'u2', 'u3', 'u4'] };
  admin(state, { type: 'control', lobbyId, action: 'start' });
  return state.lobbies[lobbyId];
}

test('пулы 10, 12, 20 и 30, турнирная фотография и змейка с остатком', () => {
  for (const size of formats) {
    const state = fixture();
    const template = state.tournaments[tournamentId];
    const roster = Array.from({ length: size }, (_, i) => {
      const player = admin(state, { type: 'savePlayer', player: { nickname: 'Новый ' + i, image: '/media/original.webp', note: '' } });
      return { playerId: player.id!, ...(i === 0 ? { image: '/media/tournament.webp' } : {}) };
    });
    const { id } = admin(state, { type: 'saveTournament', tournament: { ...template, id: undefined, roster, size, abilityCount: 0 } });
    const tournament = state.tournaments[id!];
    assert.equal(resolveRoster(tournament, state.players)[0].image, '/media/tournament.webp');
    assert.equal(state.players[roster[0].playerId].image, '/media/original.webp');
    const { id: lobbyId } = admin(state, { type: 'createLobby', tournamentId: id!, name: 'Тест', capacity: 5, mode: 'free', password: 'test' });
    for (const userId of ['u1', 'u2', 'u3', 'u4', 'u5']) admin(state, { type: 'member', lobbyId: lobbyId!, add: userId });
    admin(state, { type: 'control', lobbyId: lobbyId!, action: 'start' });
    const lobby = state.lobbies[lobbyId!];
    for (const entry of roster.slice(0, Math.floor(size / 5) * 5)) draftPick(state, lobby.id, 'draft', entry.playerId);
    assert.equal(lobby.stage, 'confirmation');
    assert.equal(lobby.picks.length, Math.floor(size / 5) * 5);
    assert.deepEqual(lobby.picks.map(pick => pick.userId), snake(lobby.playerOrder, Math.floor(size / 5)));
  }
  const state = fixture();
  const lobby = draftRoom(state, 'remaining', 'free');
  assert.equal(playerSequence(lobby, 10).length, 8);
  assert.deepEqual(snake(['a', 'b', 'c'], 3), ['a', 'b', 'c', 'c', 'b', 'a', 'a', 'b', 'c']);
});

test('пароль, лимит, вступление, смена участника и изоляция лобби', () => {
  const state = fixture();
  const { id } = admin(state, { type: 'createLobby', tournamentId, name: 'Отбор', capacity: 3, mode: 'free', password: 'test-pass' });
  const lobbyId = id!;
  assert.throws(() => viewLobby(state, lobbyId, state.people.u1), /Доступ/);
  assert.throws(() => play(state, 'u1', { type: 'control', lobbyId, action: 'start' }), /администратора/);
  for (let i = 0; i < 5; i++) assert.equal(play(state, 'u2', { type: 'join', lobbyId, password: 'no' }).error?.status, 403);
  assert.throws(() => play(state, 'u2', { type: 'join', lobbyId, password: 'test-pass' }), /много попыток/);
  assert.equal(play(state, 'u1', { type: 'join', lobbyId, password: 'test-pass' }).error, undefined);
  assert.equal(homeView(state, state.people.u1, true).lobbies.find(item => item.id === lobbyId)?.joined, true);
  assert.equal(homeView(state, state.people.u1, true).rooms.find(item => item.lobby.id === lobbyId)?.abilities.length,
    state.tournaments[tournamentId].abilities.length);
  assert.doesNotMatch(JSON.stringify(homeView(state, state.people.u1, true)), /passwordHash/);
  admin(state, { type: 'member', lobbyId, remove: 'u1', add: 'u3' });
  assert.throws(() => viewLobby(state, lobbyId, state.people.u1), /Доступ/);
  assert.equal(play(state, 'u1', { type: 'join', lobbyId, password: 'no' }).error?.status, 403);
  assert.equal(play(state, 'u1', { type: 'join', lobbyId, password: 'test-pass' }).error, undefined);
  assert.throws(() => viewLobby(state, 'archive-table', state.people.u2), /Доступ/);
  assert.equal(state.lobbies['main-table'].picks.length, 2);
});

test('атомарный пик, повтор запроса, серверная проверка очереди и пауза', async () => {
  const store = sqliteStore(':memory:', fixture);
  try {
    const pick = { type: 'pick', lobbyId: 'main-table', phase: 'draft', itemId: 'p1', expectedTurn: 2, requestId: randomUUID() } as const;
    const submit = (id: string, command: Command) => store.write(state => {
      const effect = play(state, id, command);
      return { result: effect, users: effect.users };
    });
    await assert.rejects(submit('u4', pick), /ход другого/);
    const requests = await Promise.allSettled([submit('u1', pick), submit('u1', { ...pick, itemId: 'p2', requestId: randomUUID() })]);
    assert.equal(requests.filter(item => item.status === 'fulfilled').length, 1);
    assert.equal((await submit('u1', pick)).result.replayed, true);
    assert.equal((await store.read()).lobbies['main-table'].turn, 3);
    await submit('admin', { type: 'control', lobbyId: 'main-table', action: 'pause' });
    const next = { ...pick, expectedTurn: 3, requestId: randomUUID() };
    await assert.rejects(submit('u4', next), /паузе/);
    await submit('admin', { type: 'control', lobbyId: 'main-table', action: 'resume' });
    await assert.rejects(submit('u4', next), /недоступна/);
    await submit('u4', { ...next, itemId: 'p3' });
    assert.equal((await store.read()).lobbies['main-table'].picks.length, 4);
  } finally { await store.close(); }
});

test('эксклюзивные способности: проверка пула, уникальность, финал и перестановка', () => {
  const state = fixture();
  const tournament = state.tournaments[tournamentId];
  const lobby = newLobby('exclusive', tournamentId, 'Эксклюзив', 4, 'exclusive', 'test');
  state.lobbies[lobby.id] = { ...lobby, members: ['u1', 'u2', 'u3', 'u4'] };
  const abilities = tournament.abilities;
  tournament.abilities = abilities.slice(0, 11);
  assert.throws(() => admin(state, { type: 'control', lobbyId: lobby.id, action: 'start' }), /Увеличьте пул/);
  tournament.abilities = abilities;
  admin(state, { type: 'control', lobbyId: lobby.id, action: 'start' });
  const draft = state.lobbies[lobby.id];
  for (const entry of tournament.roster) draftPick(state, lobby.id, 'draft', entry.playerId);
  assert.equal(draft.stage, 'abilities');
  draftPick(state, lobby.id, 'abilities', 'a1');
  assert.throws(() => draftPick(state, lobby.id, 'abilities', 'a1'), /недоступна/);
  for (let i = 2; i <= 12; i++) draftPick(state, lobby.id, 'abilities', 'a' + i);
  assert.equal(draft.stage, 'confirmation');
  for (const id of draft.members) {
    const slots = draft.picks.filter(pick => pick.userId === id);
    const own = draft.abilityPicks.filter(pick => pick.userId === id);
    const assignments = Object.fromEntries(slots.map((pick, i) => [pick.itemId, [own[i].itemId]]));
    play(state, id, { type: 'assign', lobbyId: lobby.id, assignments, confirm: true });
  }
  assert.equal(draft.stage, 'waiting');
  const slots = Object.keys(draft.assignments.u1);
  const [first, second] = slots;
  const rearranged = { ...draft.assignments.u1, [first]: draft.assignments.u1[second], [second]: draft.assignments.u1[first] };
  play(state, 'u1', { type: 'assign', lobbyId: lobby.id, assignments: rearranged });
  assert.equal(draft.stage, 'confirmation');
  play(state, 'u1', { type: 'confirm', lobbyId: lobby.id });
  admin(state, { type: 'control', lobbyId: lobby.id, action: 'begin' });
  assert.throws(() => play(state, 'u1', { type: 'assign', lobbyId: lobby.id, assignments: rearranged }), /заблокирован/);
});

test('свободные способности скрыты до подтверждения, результаты пересчитываются для всех лобби', () => {
  const state = fixture();
  const active = draftRoom(state, 'free', 'free');
  const original = state.lobbies['archive-table'];
  for (const entry of state.tournaments[tournamentId].roster) draftPick(state, active.id, 'draft', entry.playerId);
  const first = active.picks.filter(pick => pick.userId === 'u1');
  assert.throws(() => play(state, 'u1', { type: 'assign', lobbyId: active.id, assignments: {
    [first[0].itemId]: ['a1'], [first[1].itemId]: ['a1'],
  } }), /повторы/);
  for (const participant of active.members) {
    const slots = active.picks.filter(pick => pick.userId === participant);
    play(state, participant, { type: 'assign', lobbyId: active.id, assignments: Object.fromEntries(slots.map((pick, i) => [pick.itemId, ['a' + (i + 1)]])), confirm: true });
    if (participant === 'u1') {
      assert.equal(active.stage, 'confirmation');
      assert.equal(viewLobby(state, active.id, state.people.u2).lobby.assignments.u1, undefined);
      assert.ok(viewLobby(state, active.id, state.people.admin).lobby.assignments.u1);
    }
  }
  assert.ok(viewLobby(state, active.id, state.people.u2).lobby.assignments.u1);
  admin(state, { type: 'control', lobbyId: active.id, action: 'begin' });
  const affected = [active, original];
  const total = (roomId: string) => viewLobby(state, roomId, state.people.admin).standings.reduce((sum, row) => sum + row.total, 0);
  const before = affected.map(item => total(item.id));
  admin(state, { type: 'saveResults', tournamentId, rows: [{ game: 4, playerId: 'p1', role: 'Мирный', base: 5, judge: 1, outcome: 'win', events: {} },
    { game: 5, playerId: 'p2', role: 'Мафия', base: 2, judge: 0, outcome: 'loss', events: {} }] });
  assert.deepEqual(affected.map(item => total(item.id)), before);
  admin(state, { type: 'publish', tournamentId, games: [4, 5] });
  affected.forEach((item, i) => assert.ok(total(item.id) > before[i]));
  const prior = total(active.id);
  admin(state, { type: 'adjust', lobbyId: active.id, userId: 'u1', points: 3, reason: 'Пересчёт судей' });
  assert.equal(Math.round(total(active.id) - prior), 3);
  const replacement = admin(state, { type: 'savePlayer', player: { nickname: 'Замена', image: '', note: '' } });
  const archiveBefore = total(original.id);
  admin(state, { type: 'replace', tournamentId, outgoing: 'p1', incoming: replacement.id! });
  assert.equal(total(original.id), archiveBefore);
  assert.equal(viewLobby(state, original.id, state.people.admin).players.find(player => player.slot === 'p1')?.nickname, 'Замена');
});

test('Telegram initData: подпись, срок действия и изменение полей', () => {
  const token = 'test-token-not-a-production-secret';
  const now = Date.now();
  const fields = new URLSearchParams({ user: JSON.stringify({ id: 123, first_name: 'Тест' }), auth_date: String(Math.floor(now / 1000)), signature: 'example' });
  fields.sort();
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  fields.set('hash', createHmac('sha256', secret).update([...fields].map(([k, v]) => k + '=' + v).join('\n')).digest('hex'));
  assert.equal(validateTelegram(fields.toString(), token, now).id, 123);
  assert.throws(() => validateTelegram(fields.toString(), token, now + 601_000), /заново/);
  fields.set('user', JSON.stringify({ id: 456, first_name: 'Другой' }));
  assert.throws(() => validateTelegram(fields.toString(), token, now), /подтвердить/);
});
