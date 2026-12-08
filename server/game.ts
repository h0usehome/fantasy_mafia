import { randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { abilitySequence, calculateStandings, formats, playerSequence, resolveRoster } from '../src/model.ts';
import type { Admin, Home, Lobby, LobbyView, Person, Tournament, TournamentSummary } from '../src/model.ts';
import { checkPassword, newLobby } from './state.ts';
import type { State } from './state.ts';

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/).refine(value => !['constructor', 'prototype'].includes(value));
const label = z.string().trim().min(1).max(100);
const note = z.string().trim().max(1200);
const image = z.string().max(500).refine(value => !value || /^\/(uploads|media)\/[a-z0-9.-]+$/i.test(value));
const points = z.number().min(-1000).max(1000);
const unique = (items: string[]) => new Set(items).size === items.length;
const ability = z.object({ id, name: label, image, description: note,
  condition: z.enum(['any', 'win', 'loss', 'role', 'event']), key: z.string().max(100),
  bonus: z.number().min(0).max(100), multiplier: z.number().min(1).max(10), limit: z.int().min(0).max(100) });
const player = z.object({ id: id.optional(), nickname: label, image, note });
const entry = z.object({ playerId: id, nickname: z.string().max(100).optional(), image: image.optional(), note: note.optional() });
const configuration = z.object({ id: id.optional(), name: label, cover: image, description: note, start: z.iso.date(), end: z.iso.date(),
  games: z.int().min(1).max(100), size: z.int().refine(value => formats.some(format => format === value)),
  roster: z.array(entry).max(30), abilities: z.array(ability).max(200), abilityCount: z.int().min(0).max(4),
  roles: z.array(label).min(1).max(20).refine(unique), events: z.array(label).max(20).refine(unique),
  status: z.enum(['upcoming', 'active', 'completed']) });
const gameResult = z.object({ game: z.int().min(1).max(100), playerId: id, role: label, base: points, judge: points,
  outcome: z.enum(['win', 'loss']), events: z.record(label, z.int().min(0).max(30)) });
const room = { lobbyId: id };
const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('join'), ...room, password: z.string().max(100) }),
  z.object({ type: z.literal('pick'), ...room, itemId: id, expectedTurn: z.int().min(0), phase: z.enum(['draft', 'abilities']), requestId: z.uuid() }),
  z.object({ type: z.literal('assign'), ...room, assignments: z.record(id, z.array(id).max(4)), confirm: z.boolean().optional() }),
  z.object({ type: z.literal('confirm'), ...room }),
  z.object({ type: z.literal('savePlayer'), player }),
  z.object({ type: z.literal('saveAbility'), ability: ability.omit({ id: true }).extend({ id: id.optional() }) }),
  z.object({ type: z.literal('saveTournament'), tournament: configuration }),
  z.object({ type: z.literal('createLobby'), tournamentId: id, name: label, password: z.string().min(4).max(100),
    capacity: z.int().min(2).max(30), mode: z.enum(['free', 'exclusive']) }),
  z.object({ type: z.literal('member'), ...room, remove: id.optional(), add: id.optional() }),
  z.object({ type: z.literal('control'), ...room,
    action: z.enum(['start', 'pause', 'resume', 'undo', 'reopen', 'begin', 'complete']) }),
  z.object({ type: z.literal('saveResults'), tournamentId: id, rows: z.array(gameResult).min(1).max(300) }),
  z.object({ type: z.literal('publish'), tournamentId: id, games: z.array(z.int().min(1)).min(1).max(100) }),
  z.object({ type: z.literal('adjust'), ...room, userId: id, points, reason: label }),
  z.object({ type: z.literal('replace'), tournamentId: id, outgoing: id, incoming: id }),
]);
export type Command = z.infer<typeof commandSchema>;
export function parseCommand(value: unknown): Command {
  const parsed = commandSchema.safeParse(value);
  if (!parsed.success) throw new GameError(400, 'Проверьте поля: ' + parsed.error.issues.slice(0, 3).map(issue => issue.path.join('.')).join(', '));
  return parsed.data;
}
export class GameError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
function requireGame(condition: unknown, message: string, status = 409): asserts condition {
  if (!condition) throw new GameError(status, message);
}
function getLobby(state: State, lobbyId: string) {
  requireGame(Object.hasOwn(state.lobbies, lobbyId), 'Лобби не найдено', 404);
  return state.lobbies[lobbyId];
}
function getTournament(state: State, tournamentId: string) {
  requireGame(Object.hasOwn(state.tournaments, tournamentId), 'Турнир не найден', 404);
  return state.tournaments[tournamentId];
}
function summary(tournament: Tournament): TournamentSummary {
  const { roster, abilities, roles, events, ...publicFields } = tournament;
  return publicFields;
}
function publicPerson(person: Person) {
  const { telegramId, admin, ...fields } = person;
  return fields;
}
export function viewLobby(state: State, lobbyId: string, me: Person): LobbyView {
  const original = getLobby(state, lobbyId);
  requireGame(me.admin || original.members.includes(me.id), 'Доступ к лобби закрыт', 403);
  const { passwordHash: hash, ...lobby } = original;
  const tournament = getTournament(state, lobby.tournamentId);
  const visible = lobby.stage !== 'recruiting' && lobby.stage !== 'draft';
  if (lobby.mode === 'free' && !lobby.revealed && !me.admin) {
    lobby.assignments = lobby.assignments[me.id] ? { [me.id]: lobby.assignments[me.id] } : {};
  }
  const results = ['playing', 'completed'].includes(lobby.stage) ? state.published[tournament.id] ?? [] : [];
  return { lobby, tournament: summary(tournament), players: resolveRoster(tournament, state.players),
    abilities: visible || me.admin ? tournament.abilities : [],
    people: lobby.members.map(userId => publicPerson(state.people[userId])),
    standings: calculateStandings(tournament, lobby, results, visible ? state.adjustments : []),
    publishedGames: new Set(results.map(result => result.game)).size };
}
export function homeView(state: State, me: Person, demo: boolean): Home {
  const lobbies = Object.values(state.lobbies);
  return { me: { ...publicPerson(me), admin: me.admin }, demo,
    people: demo ? Object.values(state.people).map(person => ({ ...publicPerson(person), admin: person.admin })) : [],
    tournaments: Object.values(state.tournaments).map(summary),
    lobbies: lobbies.map(({ id, tournamentId, name, capacity, mode, stage, members }) => ({
      id, tournamentId, name, capacity, mode, stage, count: members.length, joined: members.includes(me.id),
    })),
    rooms: lobbies.filter(lobby => lobby.members.includes(me.id)).map(lobby => viewLobby(state, lobby.id, me)) };
}
export function adminView(state: State, me: Person): Admin {
  requireGame(me.admin, 'Требуются права администратора', 403);
  return { tournaments: Object.values(state.tournaments), players: Object.values(state.players), abilities: Object.values(state.abilities),
    people: Object.values(state.people).map(person => ({ ...publicPerson(person), admin: person.admin })),
    membershipCounts: Object.fromEntries(Object.values(state.people).map(person => [
      person.id, Object.values(state.lobbies).filter(lobby => lobby.members.includes(person.id)).length,
    ])),
    resultDrafts: state.results, published: state.published, audit: state.audit.slice(-200).reverse() };
}
function shuffle(items: string[]) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
function tell(state: State, lobby: Lobby, text: string, users = lobby.members) {
  for (const recipient of users) {
    if (state.people[recipient]?.telegramId) state.outbox.push({ id: randomUUID(), recipient, text, lobbyId: lobby.id, attempts: 0, due: Date.now() });
  }
}
function notifyTurn(state: State, lobby: Lobby, tournament: Tournament) {
  const userId = lobby.stage === 'draft' ? playerSequence(lobby, tournament.size)[lobby.picks.length]
    : lobby.stage === 'abilities' ? abilitySequence(lobby, tournament.abilityCount)[lobby.abilityPicks.length] : undefined;
  if (userId) tell(state, lobby, lobby.stage === 'draft' ? 'Ваш ход в драфте игроков' : 'Ваш ход в драфте способностей', [userId]);
}
function afterPlayers(state: State, lobby: Lobby, tournament: Tournament) {
  lobby.stage = tournament.abilityCount ? 'abilities' : 'confirmation';
  if (lobby.stage === 'abilities') {
    if (lobby.mode === 'exclusive') lobby.abilityOrder = shuffle(lobby.members);
    tell(state, lobby, 'Начался выбор способностей');
  }
}
function markReady(lobby: Lobby) {
  if (lobby.confirmed.length === lobby.members.length) {
    lobby.stage = 'waiting';
    lobby.revealed = true;
  }
}
function confirmTeam(lobby: Lobby, tournament: Tournament, userId: string) {
  requireGame(['abilities', 'confirmation', 'waiting'].includes(lobby.stage), 'Подтверждение на этом этапе недоступно');
  const slots = lobby.picks.filter(pick => pick.userId === userId).map(pick => pick.itemId);
  requireGame(slots.every(slot => (lobby.assignments[userId]?.[slot]?.length ?? 0) === tournament.abilityCount),
    'Заполните все ячейки способностей');
  requireGame(lobby.mode !== 'exclusive' || lobby.stage !== 'abilities', 'Дождитесь конца драфта способностей');
  if (lobby.confirmed.includes(userId)) return false;
  lobby.confirmed.push(userId);
  if (lobby.mode === 'free' && lobby.stage === 'abilities') lobby.stage = 'confirmation';
  markReady(lobby);
  return true;
}
type Effect = { users: string[]; error?: GameError; id?: string; replayed?: boolean };
const noChange = { users: [] };
const catalogUsers = (state: State) => Object.keys(state.people);
function roomUsers(state: State, lobby: Lobby) {
  return [...new Set([...lobby.members, ...Object.values(state.people).filter(person => person.admin).map(person => person.id)])];
}

export function execute(state: State, user: Person, command: Command): Effect {
  const { type } = command;
  const ordinary = type === 'join' || type === 'pick' || type === 'assign' || type === 'confirm';
  requireGame(ordinary || user.admin, 'Требуются права администратора', 403);
  const lobby = 'lobbyId' in command ? getLobby(state, command.lobbyId) : undefined;
  if (type === 'join' && lobby) {
    if (lobby.members.includes(user.id)) return noChange;
    requireGame(lobby.stage === 'recruiting' && lobby.members.length < lobby.capacity, 'Набор в это лобби закрыт');
    const key = user.id + '/' + lobby.id;
    const now = Date.now();
    const attempts = (state.attempts[key] ?? []).filter(time => now - time < 15 * 60_000);
    requireGame(attempts.length < 5, 'Слишком много попыток. Повторите через 15 минут', 429);
    if (!checkPassword(command.password, lobby.passwordHash)) {
      state.attempts[key] = [...attempts, now];
      return { users: [], error: new GameError(403, 'Неверный пароль лобби') };
    }
    delete state.attempts[key];
    lobby.members.push(user.id);
    return { users: catalogUsers(state) };
  }

  if (lobby && ordinary) {
    requireGame(lobby.members.includes(user.id), 'Доступ к лобби закрыт', 403);
    const tournament = getTournament(state, lobby.tournamentId);
    if (type === 'pick') {
      const picks = command.phase === 'draft' ? lobby.picks : lobby.abilityPicks;
      const prior = picks.find(pick => pick.userId === user.id && pick.requestId === command.requestId);
      if (prior) {
        requireGame(prior.itemId === command.itemId && prior.turn === command.expectedTurn, 'Этот запрос уже использован');
        return { users: [], replayed: true };
      }
      requireGame(lobby.stage === command.phase && (command.phase === 'draft' || lobby.mode === 'exclusive'), 'Этот драфт уже недоступен');
      requireGame(!lobby.paused, 'Драфт на паузе');
      requireGame(lobby.turn === command.expectedTurn, 'Ход изменился. Проверьте текущую очередь');
      const sequence = command.phase === 'draft' ? playerSequence(lobby, tournament.size) : abilitySequence(lobby, tournament.abilityCount);
      requireGame(sequence[picks.length] === user.id, 'Сейчас ход другого участника', 403);
      const pool = command.phase === 'draft' ? resolveRoster(tournament, state.players).map(player => player.slot)
        : tournament.abilities.map(item => item.id);
      requireGame(pool.includes(command.itemId) && picks.every(pick => pick.itemId !== command.itemId), 'Эта карточка уже недоступна');
      picks.push({ itemId: command.itemId, userId: user.id, requestId: command.requestId,
        turn: lobby.turn, time: new Date().toISOString() });
      lobby.turn++;
      const stage = lobby.stage;
      if (picks.length === sequence.length) {
        if (command.phase === 'draft') afterPlayers(state, lobby, tournament);
        else lobby.stage = 'confirmation';
      }
      notifyTurn(state, lobby, tournament);
      return { users: stage === lobby.stage ? roomUsers(state, lobby) : catalogUsers(state) };
    }
    if (type === 'assign') {
      requireGame(['abilities', 'confirmation', 'waiting'].includes(lobby.stage), 'Состав заблокирован');
      requireGame(lobby.mode === 'free' || lobby.stage !== 'abilities', 'Дождитесь конца драфта способностей');
      const slots = lobby.picks.filter(pick => pick.userId === user.id).map(pick => pick.itemId);
      const selected = Object.values(command.assignments).flat();
      const allowed = lobby.mode === 'free' ? tournament.abilities.map(item => item.id)
        : lobby.abilityPicks.filter(pick => pick.userId === user.id).map(pick => pick.itemId);
      requireGame(Object.entries(command.assignments).every(([slot, items]) => slots.includes(slot) && items.length <= tournament.abilityCount)
        && unique(selected) && selected.every(item => allowed.includes(item)), 'Проверьте доступные способности и повторы');
      lobby.assignments[user.id] = command.assignments;
      const previousStage = lobby.stage;
      const wasConfirmed = lobby.confirmed.includes(user.id);
      if (wasConfirmed) {
        lobby.confirmed = lobby.confirmed.filter(id => id !== user.id);
        lobby.revealed = false;
        if (lobby.stage === 'waiting') lobby.stage = 'confirmation';
      }
      if (command.confirm) confirmTeam(lobby, tournament, user.id);
      return { users: lobby.mode === 'free' && !command.confirm && previousStage === lobby.stage && previousStage !== 'waiting' && !wasConfirmed
        ? [user.id, ...Object.values(state.people).filter(person => person.admin).map(person => person.id)] : catalogUsers(state) };
    }
    if (type === 'confirm') {
      const previousStage = lobby.stage;
      if (!confirmTeam(lobby, tournament, user.id)) return noChange;
      return { users: previousStage !== lobby.stage ? catalogUsers(state) : roomUsers(state, lobby) };
    }
  }

  let changedId: string | undefined;
  let detail: string = lobby?.name ?? '';
  let audience = catalogUsers(state);
  if (type === 'savePlayer') {
    const playerId = command.player.id ?? randomUUID();
    requireGame(!command.player.id || Object.hasOwn(state.players, playerId), 'Игрок не найден', 404);
    requireGame(Object.values(state.players).every(item => item.id === playerId || item.nickname.toLowerCase() !== command.player.nickname.toLowerCase()),
      'Игрок с таким никнеймом уже есть');
    state.players[playerId] = { ...command.player, id: playerId };
    changedId = playerId;
    detail = command.player.nickname;
  }
  if (type === 'saveAbility') {
    const abilityId = command.ability.id ?? randomUUID();
    requireGame(!command.ability.id || Object.hasOwn(state.abilities, abilityId), 'Способность не найдена', 404);
    requireGame(!['event', 'role'].includes(command.ability.condition) || command.ability.key.trim(), 'Укажите роль или событие');
    state.abilities[abilityId] = { ...command.ability, id: abilityId };
    changedId = abilityId;
    audience = catalogUsers(state).filter(id => state.people[id].admin);
    detail = command.ability.name;
  }
  if (type === 'saveTournament') {
    const input = command.tournament;
    const previous = input.id ? getTournament(state, input.id) : undefined;
    const stillRecruiting = Object.values(state.lobbies).filter(item => item.tournamentId === input.id).every(item => item.stage === 'recruiting');
    requireGame(input.start <= input.end, 'Дата окончания должна быть позже даты начала');
    const ids = input.roster.map(entry => entry.playerId);
    requireGame(input.roster.length === input.size && unique(ids) && ids.every(id => Object.hasOwn(state.players, id)), 'Заполните весь пул уникальными игроками');
    requireGame(unique(input.abilities.map(item => item.id)) && input.abilities.every(item => Object.hasOwn(state.abilities, item.id)), 'Проверьте выбранные способности');
    requireGame(input.abilityCount <= input.abilities.length && input.abilities.every(item =>
      item.condition === 'role' ? input.roles.includes(item.key) : item.condition !== 'event' || input.events.includes(item.key)),
    'Проверьте количество способностей, игровые роли и события');
    const tournamentId = input.id ?? randomUUID();
    if (previous && (!stillRecruiting || (state.results[tournamentId]?.length ?? 0) > 0)) {
      const { roster, abilities, games, size, abilityCount, roles, events } = input;
      const oldRoster = previous.roster.map(({ scoreIds, ...entry }) => entry);
      requireGame(isDeepStrictEqual([roster, abilities, games, size, abilityCount, roles, events],
        [oldRoster, previous.abilities, previous.games, previous.size, previous.abilityCount, previous.roles, previous.events]),
      'После старта драфта или ввода результатов конфигурация фиксируется. Для замены используйте раздел «Результаты»');
    }
    requireGame(Object.values(state.lobbies).every(item => item.tournamentId !== tournamentId || item.capacity <= input.size),
      'Пул игроков меньше вместимости одного из лобби');
    state.tournaments[tournamentId] = { ...input, id: tournamentId, roster: previous?.roster.some(entry => entry.scoreIds)
      ? previous.roster : input.roster };
    changedId = tournamentId;
    detail = input.name;
  }
  if (type === 'createLobby') {
    const tournament = getTournament(state, command.tournamentId);
    requireGame(tournament.status !== 'completed' && command.capacity <= tournament.size, 'Проверьте статус турнира и вместимость лобби');
    changedId = randomUUID();
    state.lobbies[changedId] = newLobby(changedId, tournament.id, command.name, command.capacity, command.mode, command.password);
    detail = command.name;
  }
  if (type === 'member' && lobby) {
    requireGame(lobby.stage === 'recruiting', 'Изменять участников можно до драфта');
    requireGame(command.remove || command.add, 'Укажите участника');
    requireGame(!command.remove || lobby.members.includes(command.remove), 'Участник уже исключён');
    const next = lobby.members.filter(id => id !== command.remove);
    if (command.add) {
      requireGame(Object.hasOwn(state.people, command.add) && !next.includes(command.add) && next.length < lobby.capacity, 'Участника нельзя добавить');
      next.push(command.add);
    }
    lobby.members = next;
    detail += ' / ' + [command.remove && 'исключён ' + state.people[command.remove].name, command.add && 'добавлен ' + state.people[command.add].name].filter(Boolean).join(', ');
  }
  if (type === 'control' && lobby) {
    const tournament = getTournament(state, lobby.tournamentId);
    const { action } = command;
    const wasStage = lobby.stage;
    if (action === 'start') {
      requireGame(lobby.stage === 'recruiting' && lobby.members.length >= 2, 'Для старта нужны минимум два участника');
      const teamSize = Math.floor(tournament.size / lobby.members.length);
      const slots = teamSize * tournament.abilityCount;
      requireGame(teamSize > 0 && tournament.abilities.length >= slots * (lobby.mode === 'exclusive' ? lobby.members.length : 1),
        'Увеличьте пул способностей или измените количество способностей в составе');
      lobby.playerOrder = shuffle(lobby.members);
      lobby.stage = 'draft';
      tell(state, lobby, 'Начался драфт игроков');
      notifyTurn(state, lobby, tournament);
    }
    if (action === 'pause' || action === 'resume') {
      requireGame(lobby.stage === 'draft' || (lobby.stage === 'abilities' && lobby.mode === 'exclusive'), 'В лобби нет активного драфта');
      requireGame(lobby.paused !== (action === 'pause'), 'Статус уже установлен');
      lobby.paused = action === 'pause';
      if (action === 'resume') notifyTurn(state, lobby, tournament);
    }
    if (action === 'undo') {
      requireGame(['draft', 'abilities', 'confirmation', 'waiting'].includes(lobby.stage), 'Последний пик уже нельзя отменить');
      if (lobby.abilityPicks.length) {
        const last = lobby.abilityPicks.pop()!;
        for (const [slot, items] of Object.entries(lobby.assignments[last.userId] ?? {})) {
          lobby.assignments[last.userId][slot] = items.filter(id => id !== last.itemId);
        }
        lobby.stage = 'abilities';
      } else {
        requireGame(lobby.picks.length > 0, 'Нет пиков для отмены');
        const last = lobby.picks.pop()!;
        delete lobby.assignments[last.userId]?.[last.itemId];
        lobby.stage = 'draft';
        lobby.abilityOrder = [];
      }
      lobby.turn++;
      lobby.confirmed = [];
      lobby.revealed = false;
      lobby.paused = true;
    }
    if (action === 'reopen') {
      requireGame(lobby.stage === 'waiting', 'Составы можно открыть на этапе ожидания');
      lobby.stage = 'confirmation';
      lobby.confirmed = [];
      lobby.revealed = false;
    }
    if (action === 'begin') {
      requireGame(lobby.stage === 'waiting' && lobby.confirmed.length === lobby.members.length, 'Сначала подтвердите составы');
      requireGame(tournament.status !== 'completed', 'Турнир уже завершён');
      lobby.stage = 'playing';
      tournament.status = 'active';
    }
    if (action === 'complete') {
      requireGame(lobby.stage === 'playing', 'Сначала запустите турнир');
      lobby.stage = 'completed';
      tell(state, lobby, 'Турнир завершён. Итоги доступны в приложении');
    }
    if (lobby.stage === wasStage) audience = roomUsers(state, lobby);
    detail += ' / ' + action;
  }
  if (type === 'saveResults') {
    const tournament = getTournament(state, command.tournamentId);
    const slots = new Map(tournament.roster.flatMap(entry => (entry.scoreIds ?? [entry.playerId]).map(playerId => [playerId, entry.scoreIds?.[0] ?? entry.playerId])));
    const rows = new Map((state.results[tournament.id] ?? []).map(row => [row.game + '/' + slots.get(row.playerId), row]));
    const keys = command.rows.map(row => row.game + '/' + slots.get(row.playerId));
    requireGame(unique(keys) && command.rows.every(row => slots.has(row.playerId) && row.game <= tournament.games
      && tournament.roles.includes(row.role) && Object.keys(row.events).every(event => tournament.events.includes(event))),
    'Проверьте игровые номера, игроков, роли, события и дубли');
    const previous = keys.map(key => rows.get(key)).filter(Boolean);
    command.rows.forEach((row, i) => rows.set(keys[i], row));
    state.results[tournament.id] = [...rows.values()];
    detail = tournament.name + ' / игр: ' + [...new Set(command.rows.map(row => row.game))].join(', ') +
      ' / изменения: ' + JSON.stringify({ before: previous, after: command.rows });
    audience = catalogUsers(state).filter(id => state.people[id].admin);
  }
  if (type === 'publish') {
    const tournament = getTournament(state, command.tournamentId);
    const drafts = state.results[tournament.id] ?? [];
    requireGame(command.games.every(game => drafts.some(row => row.game === game)), 'В выбранных играх есть игры без результатов');
    const otherGames = (state.published[tournament.id] ?? []).filter(row => !command.games.includes(row.game));
    state.published[tournament.id] = [...otherGames, ...drafts.filter(row => command.games.includes(row.game))];
    const affected = Object.values(state.lobbies).filter(room => room.tournamentId === tournament.id && ['playing', 'completed'].includes(room.stage));
    for (const item of affected) tell(state, item, 'Опубликованы результаты турнира «' + tournament.name + '»');
    audience = [...new Set([...catalogUsers(state).filter(id => state.people[id].admin), ...affected.flatMap(item => item.members)])];
    detail = tournament.name + ' / игры ' + command.games.join(', ');
  }
  if (type === 'adjust' && lobby) {
    requireGame(['playing', 'completed'].includes(lobby.stage) && lobby.members.includes(command.userId),
      'Корректировки доступны для участников после старта турнира');
    state.adjustments.push({ id: randomUUID(), lobbyId: lobby.id, userId: command.userId, points: command.points, reason: command.reason });
    audience = roomUsers(state, lobby);
    detail += ' / ' + state.people[command.userId].name + ' / ' + command.points + ' / ' + command.reason;
  }
  if (type === 'replace') {
    const tournament = getTournament(state, command.tournamentId);
    const entry = tournament.roster.find(item => item.playerId === command.outgoing);
    requireGame(entry && Object.hasOwn(state.players, command.incoming)
      && tournament.roster.every(item => !(item.scoreIds ?? [item.playerId]).includes(command.incoming)), 'Выберите игрока вне состава турнира');
    const { playerId, scoreIds } = entry;
    const index = tournament.roster.indexOf(entry);
    tournament.roster[index] = { playerId: command.incoming, scoreIds: [...(scoreIds ?? [playerId]), command.incoming] };
    detail = tournament.name + ' / ' + state.players[playerId].nickname + ' → ' + state.players[command.incoming].nickname;
  }
  state.audit.push({ time: new Date().toISOString(), actor: user.name, action: type === 'control' ? command.action : type, detail });
  return { users: audience, id: changedId };
}
