import { parseResultsCsv } from '../src/results-csv.ts';
import { scoreValue, sourceScore, playerAtGame } from '../src/scoring.ts';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { abilitySequence, calculateStandings, defaultNotifications, formats, playerSequence, resolveRoster, roleLabels } from '../src/model.ts';
import type { Admin, Home, Lobby, LobbyView, Person, Tournament, TournamentSummary, NotificationType, SkillSet, Result } from '../src/model.ts';
import { checkPassword, newLobby, passwordHash } from './state.ts';
import { stableId } from './relational-write.ts';
import type { State } from './state.ts';

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/).refine(value => !['constructor', 'prototype'].includes(value));
const label = z.string().trim().min(1).max(100);
const note = z.string().trim().max(1200);
const image = z.string().max(500).refine(value => !value || /^\/(uploads|media)\/[a-z0-9.-]+$/i.test(value));
const points = z.number().min(-1000).max(1000).refine(value => Number(value.toFixed(4)) === value);
const datePoints = points.refine(value => value >= 0);
const unique = (items: string[]) => new Set(items).size === items.length;
const effect = z.object({
  type: z.enum(['fixed_bonus', 'positive_metric_multiplier']),
  amount: datePoints.refine(value => value <= 100).optional(),
  metric: z.enum(['base_points', 'judge_points', 'lh_points', 'ci_points']).optional(),
  roles: z.array(z.enum(['civilian', 'mafia', 'sheriff', 'don'])).max(4).optional(),
  win: z.boolean().optional(), pu: z.boolean().optional(), guess: z.enum(['win', 'loss']).optional(),
  minJudge: points.optional(), testOnly: z.boolean().optional(),
}).refine(item => item.amount !== undefined && (item.type === 'fixed_bonus' || item.metric !== undefined));
const ability = z.object({ id, name: label, image, description: note,
  condition: z.enum(['any', 'win', 'loss', 'role', 'event']), key: z.string().max(100),
  bonus: z.number().min(0).max(100), multiplier: z.number().min(1).max(10), limit: z.int().min(0).max(100), effect: effect.optional() });
const player = z.object({ id: id.optional(), nickname: label, image, note, active: z.boolean().optional() });
const entry = z.object({ playerId: id, nickname: z.string().max(100).optional(), image: image.optional(), note: note.optional() });
const configuration = z.object({ id: id.optional(), name: label, cover: image, description: note, start: z.iso.date(), end: z.iso.date(),
  games: z.int().min(1).max(100), size: z.int().refine(value => formats.some(format => format === value)),
  roster: z.array(entry).max(30), abilities: z.array(ability).max(200), abilityCount: z.int().min(0).max(4),
  roles: z.array(label).min(1).max(20).refine(unique), events: z.array(label).max(20).refine(unique),
  status: z.enum(['upcoming', 'active', 'completed']), draft: z.boolean().optional(), test: z.boolean().optional(),
  skillSetIds: z.array(id).max(30).optional() });
const gameResult = z.object({ game: z.int().min(1).max(100), playerId: id, role: label, base: points, judge: points,
  outcome: z.enum(['win', 'loss']).nullable(), events: z.record(label, z.int().min(0).max(30)),
  table: z.int().min(1).max(30).optional(), additional: points.optional(), penalty: datePoints.optional(),
  lh: points.optional(), ci: points.optional(), pu: z.boolean().optional(), guess: z.enum(['win', 'loss']).nullable().optional(),
  disciplinary: z.array(z.union([z.string().max(500), z.record(z.string().max(80), z.union([z.string().max(500), z.number(), z.boolean(), z.null()]))])).max(30).optional(),
});
const notifications = z.strictObject({
  new_tournament: z.boolean(), draft_turn: z.boolean(), standings_update: z.boolean(), final_results: z.boolean(),
});
const lobbyOptions = {
  teamSize: z.int().min(1).max(15).optional(), abilityCount: z.union([z.literal(1), z.literal(2)]).optional(),
  allowSpectators: z.boolean().optional(), skillSetId: id.optional(),
};
const lobbyMode = z.enum(['none', 'free', 'exclusive']);
const room = { lobbyId: id };
const previewSchema = z.object({ tournamentId: id, games: z.array(z.int().min(1).max(100)).min(1).max(100),
  rows: z.array(gameResult).max(300) });
export function previewResults(state: State, me: Person, value: unknown) {
  requireGame(!state.relational, 'Используйте предпросмотр CSV', 403);
  const { tournamentId, games, rows } = previewSchema.parse(value);
  const tournament = getTournament(state, tournamentId);
  requireGame(visibleTournament(state, tournament, me) && canManage(state, me, tournamentId), 'Требуются права администратора', 403);
  if (rows.length) execute(state, me, { type: 'saveResults', tournamentId, rows });
  const included = [...new Set([...(state.published[tournamentId] ?? []).map(row => row.game), ...games])];
  const results = (state.results[tournamentId] ?? []).filter(row => included.includes(row.game));
  return Object.values(state.lobbies).filter(room => room.tournamentId === tournamentId && room.confirmed.length && room.confirmed.length === room.members.length)
    .map(room => ({ lobby: room.name, teams: calculateStandings(tournament, room, results, state.adjustments)
      .map(({ place, userId, total }) => ({ place, name: state.people[userId].name, total })) }));
}
const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('join'), ...room, password: z.string().max(100) }),
  z.object({ type: z.literal('leave'), ...room }),
  z.object({ type: z.literal('setReady'), ...room, ready: z.boolean() }),
  z.object({ type: z.literal('pick'), ...room, itemId: id, expectedTurn: z.int().min(0), phase: z.enum(['draft', 'abilities']), requestId: z.uuid(), actingUserId: id.optional() }),
  z.object({ type: z.literal('assign'), ...room, assignments: z.record(id, z.array(id).max(4)), confirm: z.boolean().optional(), actingUserId: id.optional() }),
  z.object({ type: z.literal('confirm'), ...room, actingUserId: id.optional() }),
  z.object({ type: z.literal('savePlayer'), player }),
  z.object({ type: z.literal('saveAbility'), ability: ability.omit({ id: true }).extend({ id: id.optional() }) }),
  z.object({ type: z.literal('saveTournament'), tournament: configuration }),
  z.object({ type: z.literal('createLobby'), tournamentId: id, name: label, password: z.string().min(4).max(100),
    capacity: z.int().min(2).max(30), mode: lobbyMode, ...lobbyOptions }),
  z.object({ type: z.literal('configureLobby'), ...room, password: z.string().min(4).max(100).optional(), name: label.optional(),
    capacity: z.int().min(2).max(30).optional(), mode: lobbyMode.optional(), ...lobbyOptions }),
  z.object({ type: z.literal('cancelLobby'), ...room, name: label }),
  z.object({ type: z.literal('deleteLobby'), ...room, name: label }),
  z.object({ type: z.literal('archiveTournament'), tournamentId: id, name: label }),
  z.object({ type: z.literal('deleteTournament'), tournamentId: id, name: label }),
  z.object({ type: z.literal('restoreLobby'), ...room, name: label }),
  z.object({ type: z.literal('restoreTournament'), tournamentId: id, name: label }),
  z.object({ type: z.literal('preferences'), notifications }),
  z.object({ type: z.literal('testNotice') }),
  z.object({ type: z.literal('testLobby'), ...room, action: z.enum(['fill', 'auto', 'reset']) }),
  z.object({ type: z.literal('saveSkillSet'), name: label, description: note,
    items: z.array(z.object({ abilityId: id, copies: z.int().min(1).max(60) })).min(1).max(100) }),
  z.object({ type: z.literal('assignAdmins'), tournamentId: id, users: z.array(id).max(30) }),
  z.object({ type: z.literal('saveScoringRule'), tournamentId: id, name: label, win: points, loss: points }),
  z.object({ type: z.literal('member'), ...room, remove: id.optional(), add: id.optional() }),
  z.object({ type: z.literal('control'), ...room,
    action: z.enum(['start', 'pause', 'resume', 'undo', 'reopen', 'begin', 'complete']) }),
  z.object({ type: z.literal('saveResults'), tournamentId: id, rows: z.array(gameResult).min(1).max(300) }),
  z.object({ type: z.literal('publish'), tournamentId: id, games: z.array(z.int().min(1)).min(1).max(100).optional(), final: z.boolean().optional() }),
  z.object({ type: z.literal('adjust'), ...room, userId: id, points, reason: label }),
  z.object({ type: z.literal('replace'), tournamentId: id, outgoing: id, incoming: id, fromGame: z.int().min(1).max(100).optional() }),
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
function publicPerson(person: Person): Person {
  return { id: person.id, name: person.name, avatar: person.avatar, test: person.test || undefined };
}
function globalAdmin(state: State, me: Person) {
  return state.relational ? Boolean(me.role) : Boolean(me.admin);
}
function canManage(state: State, me: Person, tournamentId: string) {
  return globalAdmin(state, me) || Boolean(me.manages?.includes(tournamentId));
}
function visibleTournament(state: State, tournament: Tournament, me: Person) {
  if (tournament.test && me.role !== 'owner') return false;
  return !tournament.draft || canManage(state, me, tournament.id);
}
function canSpectate(lobby: Lobby) {
  return lobby.allowSpectators && ['playing', 'completed'].includes(lobby.stage);
}
function acceptsMembers(state: State, lobby: Lobby) {
  return !lobby.cancelled && !state.tournaments[lobby.tournamentId].archived && state.tournaments[lobby.tournamentId].status !== 'completed' && lobby.stage === 'recruiting' && lobby.members.length < lobby.capacity
    && (!state.relational || Boolean(lobby.inviteActive && (!lobby.inviteExpires || Date.parse(lobby.inviteExpires) > Date.now())));
}
export function viewLobby(state: State, lobbyId: string, me: Person): LobbyView {
  const original = getLobby(state, lobbyId);
  const tournament = getTournament(state, original.tournamentId);
  const manager = canManage(state, me, tournament.id);
  requireGame(!original.deletedAt && !tournament.deletedAt, 'Лобби удалено', 404);
  requireGame(!original.cancelled || manager, 'Лобби отменено', 404);
  const spectator = !manager && !original.members.includes(me.id);
  requireGame(visibleTournament(state, tournament, me) && (!spectator || canSpectate(original)), 'Доступ к лобби закрыт', 403);
  const { passwordHash: hash, inviteActive, inviteExpires, ...lobby } = original;
  const visible = lobby.stage !== 'recruiting' && lobby.stage !== 'draft';
  if (lobby.mode === 'free' && !lobby.revealed && !manager) {
    lobby.assignments = lobby.assignments[me.id] ? { [me.id]: lobby.assignments[me.id] } : {};
  }
  const active = ['playing', 'completed'].includes(lobby.stage);
  const publication = active ? state.publications?.findLast(item => item.tournamentId === tournament.id
    && item.standings[lobby.id] && (!lobby.resetAt || Date.parse(item.time) > Date.parse(lobby.resetAt))) : undefined;
  const results = active ? publication?.results ?? (state.relational ? [] : state.published[tournament.id] ?? []) : [];
  const standings = publication?.standings[lobby.id] ?? calculateStandings(tournament, lobby, results, visible && !state.relational ? state.adjustments : []);
  const abilities = lobby.mode === 'none' ? [] : (lobby.slots ?? tournament.abilities);
  const people = lobby.members.map(userId => publicPerson(state.people[userId]));
  if (!visible && !manager) delete lobby.slots;
  if (spectator) {
    lobby.paused = false;
    delete lobby.ready;
    lobby.turn = 0;
    lobby.abilityOrder = [];
    lobby.abilityPicks = [];
    lobby.playerOrder = [];
    lobby.picks = lobby.picks.map(pick => ({ ...pick, requestId: '', time: '', turn: 0 }));
  }
  return { lobby, tournament: summary(tournament), players: resolveRoster(tournament, state.players), abilities, people, spectator,
    standings, publication: publication?.version, publishedGames: new Set(results.map(result => result.game)).size };
}
export function homeView(state: State, me: Person, demo: boolean): Home {
  const tournaments = Object.values(state.tournaments).filter(tournament => !tournament.deletedAt && visibleTournament(state, tournament, me));
  const visible = new Set(tournaments.map(item => item.id));
  const lobbies = Object.values(state.lobbies).filter(lobby => visible.has(lobby.tournamentId) && !lobby.cancelled && !lobby.deletedAt);
  return { me: { ...publicPerson(me), admin: me.admin, role: me.role, manages: me.manages, username: me.username, notifications: me.notifications }, demo,
    people: demo ? Object.values(state.people).map(person => ({ ...publicPerson(person), admin: person.admin })) : [],
    tournaments: tournaments.map(summary),
    lobbies: lobbies.map(lobby => {
      const { id, tournamentId, name, capacity, mode, stage, members } = lobby;
      const joined = members.includes(me.id);
      return { id, tournamentId, name, capacity, mode, stage, count: members.length, joined,
        canJoin: !joined && acceptsMembers(state, lobby), spectator: Boolean(canSpectate(lobby)) };
    }),
    rooms: lobbies.filter(lobby => lobby.members.includes(me.id)).map(lobby => viewLobby(state, lobby.id, me)) };
}
export function adminView(state: State, me: Person): Admin {
  requireGame(me.admin, 'Требуются права администратора', 403);
  const tournaments = Object.values(state.tournaments).filter(item => visibleTournament(state, item, me) && canManage(state, me, item.id));
  const ids = new Set(tournaments.map(item => item.id));
  const lobbies = Object.values(state.lobbies).filter(lobby => ids.has(lobby.tournamentId));
  const people = Object.values(state.people).filter(person => (!person.test || me.role === 'owner') && !person.blocked);
  return { tournaments, lobbies: lobbies.map(({ id, tournamentId, name, capacity, mode, stage, members, cancelled, deletedAt }) =>
    ({ id, tournamentId, name, capacity, mode, stage, count: members.length, cancelled, deletedAt })), players: Object.values(state.players), abilities: Object.values(state.abilities),
    people: people.map(person => ({ ...publicPerson(person), admin: person.admin })),
    membershipCounts: Object.fromEntries(people.map(person => [
      person.id, lobbies.filter(lobby => lobby.members.includes(person.id)).length,
    ])),
    resultDrafts: Object.fromEntries(Object.entries(state.results).filter(([id]) => ids.has(id))),
    published: Object.fromEntries(Object.entries(state.published).filter(([id]) => ids.has(id))),
    audit: state.audit.filter(item => item.tournamentId ? ids.has(item.tournamentId) : globalAdmin(state, me)).slice(-200).reverse(),
    imports: Object.fromEntries(Object.entries(state.imports ?? {}).filter(([id])=>ids.has(id))),
    publicationHistory: state.publications?.filter(item=>ids.has(item.tournamentId)).map(({id,tournamentId,version,time,final})=>({id,tournamentId,version,time,final})),
    relational: state.relational, skillSets: Object.values(state.skillSets ?? {}), tournamentAdmins: Object.fromEntries(
      Object.entries(state.tournamentAdmins ?? {}).filter(([id]) => ids.has(id))),
  };
}
function shuffle(items: string[]) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
function queue(state: State, tournament: Tournament | undefined, kind: NotificationType, text: string,
  users: string[], suffix: string, lobby?: Lobby, manual = false) {
  if (tournament?.test && !manual) return;
  for (const recipient of users) {
    const person = state.people[recipient];
    if (!person?.telegramId || person.blocked || (!manual && !(person.notifications ?? defaultNotifications)[kind])) continue;
    const key = [kind, recipient, tournament?.id, lobby?.id, suffix].join(':');
    if (state.outbox.some(notice => notice.key === key)) continue;
    state.outbox.push({ id: randomUUID(), recipient, text, lobbyId: lobby?.id, tournamentId: tournament?.id,
      kind, key, attempts: 0, due: Date.now() });
  }
}
function tell(state: State, lobby: Lobby, text: string, users = lobby.members) {
  if (state.relational) return;
  queue(state, state.tournaments[lobby.tournamentId], 'draft_turn', text, users, text, lobby);
}
function notifyTurn(state: State, lobby: Lobby, tournament: Tournament, suffix = String(lobby.turn)) {
  const userId = lobby.stage === 'draft' ? playerSequence(lobby, tournament.size)[lobby.picks.length]
    : lobby.stage === 'abilities' ? abilitySequence(lobby, tournament.abilityCount)[lobby.abilityPicks.length] : undefined;
  if (userId && !lobby.paused) queue(state, tournament, 'draft_turn',
    lobby.stage === 'draft' ? 'Ваш ход в драфте игроков' : 'Ваш ход в драфте способностей', [userId], suffix, lobby);
}
function startPlayerDraft(state: State, lobby: Lobby, tournament: Tournament) {
  requireGame(lobby.stage === 'recruiting' && lobby.members.length >= 2, 'Для старта нужны минимум два участника');
  requireGame(tournament.status !== 'completed', 'Турнир уже завершён');
  requireGame(!tournament.draft || tournament.test, 'Сначала откройте регистрацию');
  if (state.relational && !tournament.test) requireGame(!state.skillSets?.[lobby.skillSetId ?? '']?.test &&
    lobby.members.every(id => !state.people[id]?.test), 'Выберите обычный набор и реальных участников');
  const teamSize = lobby.teamSize ?? Math.floor(tournament.size / lobby.members.length);
  const requiredSlots = teamSize * (lobby.abilityCount ?? tournament.abilityCount)
    * (lobby.mode === 'exclusive' ? lobby.members.length : 1);
  requireGame(teamSize > 0 && teamSize * lobby.members.length <= tournament.size
    && (lobby.slots ?? tournament.abilities).length >= requiredSlots,
    'Увеличьте пул способностей или измените количество способностей в составе');
  lobby.playerOrder = shuffle(lobby.members);
  lobby.stage = 'draft';
  tell(state, lobby, 'Начался драфт игроков');
  notifyTurn(state, lobby, tournament);
}
function afterPlayers(state: State, lobby: Lobby, tournament: Tournament) {
  lobby.stage = (lobby.abilityCount ?? tournament.abilityCount) && !(state.relational && lobby.mode === 'free') ? 'abilities' : 'confirmation';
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
  requireGame(slots.every(slot => (lobby.assignments[userId]?.[slot]?.length ?? 0) === (lobby.abilityCount ?? tournament.abilityCount)),
    'Заполните все ячейки способностей');
  requireGame(lobby.mode !== 'exclusive' || lobby.stage !== 'abilities', 'Дождитесь конца драфта способностей');
  if (lobby.confirmed.includes(userId)) return false;
  lobby.confirmed.push(userId);
  if (lobby.mode === 'free' && lobby.stage === 'abilities') lobby.stage = 'confirmation';
  markReady(lobby);
  return true;
}
function compareResults(a: Result, b: Result) {
  return a.game - b.game || (a.table ?? 1) - (b.table ?? 1) || a.playerId.localeCompare(b.playerId);
}
function comparableResult(row: Result) {
  return [row.game, row.playerId, row.table ?? 1, row.role, row.outcome, row.base, row.judge, row.lh ?? 0, row.ci ?? 0,
    row.additional ?? row.judge, row.penalty ?? 0, Boolean(row.pu), row.guess ?? null, row.disciplinary ?? []];
}
function normalizedStandings(rows: ReturnType<typeof calculateStandings>) {
  return rows.map(row => ({ ...row, players: [...row.players].sort((a, b) => a.slot.localeCompare(b.slot)) }))
    .sort((a, b) => a.userId.localeCompare(b.userId));
}
function configureLobby(state: State, lobby: State['lobbies'][string], tournament: Tournament, options: {
  name?: string; capacity?: number; teamSize?: number; abilityCount?: 1 | 2; skillSetId?: string; allowSpectators?: boolean; mode?: Lobby['mode'];
}) {
  const capacity = options.capacity ?? lobby.capacity;
  const teamSize = options.teamSize ?? lobby.teamSize ?? Math.floor(tournament.size / capacity);
  const mode = options.mode ?? lobby.mode;
  const count = mode === 'none' ? 0 : options.abilityCount ?? (lobby.abilityCount || 1);
  const setId = mode === 'none' ? undefined : options.skillSetId ?? lobby.skillSetId ?? tournament.skillSetIds?.find(id => tournament.test || !state.skillSets?.[id]?.test);
  const set = setId ? state.skillSets?.[setId] : undefined;
  requireGame(mode === 'none' || (set?.active && tournament.skillSetIds?.includes(set.id)), 'Выберите набор способностей турнира');
  const distinctSkills = new Set<string>();
  const entries = mode === 'free' ? set?.items.toSorted((left, right) =>
    (state.abilities[right.abilityId].version ?? 0) - (state.abilities[left.abilityId].version ?? 0)) : set?.items;
  const slots = entries?.flatMap(({ abilityId, copies }) => {
    const ability = state.abilities[abilityId];
    const skillId = ability.skillId ?? abilityId;
    if (mode === 'free' && distinctSkills.has(skillId)) return [];
    distinctSkills.add(skillId);
    return Array.from({ length: mode === 'free' ? 1 : copies }, (_, index) => {
      const copy = index + 1;
      return lobby.slots?.find(slot => lobby.skillSetId === setId && slot.versionId === abilityId && slot.copy === copy)
        ?? { ...ability, id: stableId(lobby.id, setId!, abilityId, String(copy)), copy, versionId: abilityId };
    });
  }) ?? [];
  requireGame(capacity >= lobby.members.length && teamSize > 0 && capacity * teamSize <= tournament.size, 'Не хватает игроков для заданного размера лобби');
  requireGame(slots.length >= (mode === 'exclusive' ? capacity : 1) * teamSize * count,
    mode === 'free' ? 'В наборе не хватает разных способностей для одной команды' : 'В наборе не хватает копий способностей для драфта');
  requireGame(tournament.test || (!set?.test && slots.every(slot => !slot.effect?.testOnly)), 'Выберите набор для реального турнира');
  if (capacity !== lobby.capacity || teamSize !== lobby.teamSize || count !== lobby.abilityCount || setId !== lobby.skillSetId || mode !== lobby.mode) {
    lobby.ready = [];
  }
  Object.assign(lobby, { name: options.name ?? lobby.name, capacity, teamSize, abilityCount: count, mode,
    skillSetId: setId, slots, allowSpectators: options.allowSpectators ?? lobby.allowSpectators, allowReassignment: true });
}
function testLobby(state: State, actor: Person, lobby: Lobby, tournament: Tournament, action: 'fill' | 'reset' | 'auto') {
  if (action === 'fill') {
    requireGame(lobby.stage === 'recruiting', 'Заполнить лобби можно до начала драфта');
    for (let i = 1; lobby.members.length < lobby.capacity; i++) {
      const id = stableId(lobby.id, 'test-member', String(i));
      if (lobby.members.includes(id)) continue;
      state.people[id] ??= { id, name: 'Тест-менеджер ' + i, test: true };
      lobby.members.push(id);
    }
  }
  if (action === 'reset') {
    requireGame(lobby.members.every(id => state.people[id].test), 'Сброс доступен для лобби с тестовыми участниками');
    Object.assign(lobby, { stage: 'recruiting', paused: false, playerOrder: [], abilityOrder: [], picks: [], abilityPicks: [],
      assignments: {}, confirmed: [], ready: [], revealed: false, turn: lobby.turn + 1, resetAt: new Date().toISOString() });
    tournament.status = Object.values(state.lobbies).some(item => item.tournamentId === tournament.id && item.stage === 'playing') ? 'active' : 'upcoming';
  }
  if (action === 'auto') {
    requireGame(!lobby.paused && ['draft', 'abilities', 'confirmation', 'waiting'].includes(lobby.stage), 'Нет доступных тестовых ходов');
    while (lobby.stage === 'draft' || lobby.stage === 'abilities') {
      const isPlayer = lobby.stage === 'draft';
      const picks = isPlayer ? lobby.picks : lobby.abilityPicks;
      const order = isPlayer ? playerSequence(lobby, tournament.size) : abilitySequence(lobby, tournament.abilityCount);
      const userId = order[picks.length];
      if (!state.people[userId]?.test) break;
      const pool = isPlayer ? resolveRoster(tournament, state.players).map(player => player.slot) : (lobby.slots ?? []).map(slot => slot.id);
      const available = pool.filter(id => !picks.some(pick => pick.itemId === id));
      requireGame(available.length, 'Не хватает карточек для хода');
      execute(state, actor, { type: 'pick', lobbyId: lobby.id, actingUserId: userId,
        itemId: available[randomInt(available.length)], phase: lobby.stage, expectedTurn: lobby.turn, requestId: randomUUID() });
    }
    if (lobby.stage === 'confirmation') for (const userId of lobby.members) {
      if (!state.people[userId]?.test || lobby.confirmed.includes(userId)) continue;
      const available = lobby.mode === 'free' ? (lobby.slots ?? tournament.abilities).map(item => item.id)
        : lobby.abilityPicks.filter(pick => pick.userId === userId).map(pick => pick.itemId);
      const count = lobby.abilityCount ?? tournament.abilityCount;
      const assignments = Object.fromEntries(lobby.picks.filter(pick => pick.userId === userId).map((pick, index) => [
        pick.itemId, available.slice(index * count, (index + 1) * count),
      ]));
      execute(state, actor, { type: 'assign', lobbyId: lobby.id, actingUserId: userId, assignments, confirm: true });
    }
  }
}
type Effect = { users: string[]; error?: GameError; id?: string; replayed?: boolean };
const noChange = { users: [] };
const catalogUsers = (state: State) => Object.keys(state.people);
function roomUsers(state: State, lobby: Lobby) {
  return [...new Set([...lobby.members, ...Object.values(state.people).filter(person => canManage(state, person, lobby.tournamentId) || canSpectate(lobby)).map(person => person.id)])];
}

export function execute(state: State, user: Person, command: Command): Effect {
  const { type } = command;
  const actor = user;
  requireGame(!actor.blocked && !actor.test, 'Доступ закрыт', 403);
  const ordinary = type === 'join' || type === 'leave' || type === 'setReady' || type === 'pick' || type === 'assign' || type === 'confirm';
  const lobby = 'lobbyId' in command ? getLobby(state, command.lobbyId) : undefined;
  const scope = lobby?.tournamentId ?? ('tournamentId' in command ? command.tournamentId : type === 'saveTournament' ? command.tournament.id : undefined);
  const context = scope ? getTournament(state, scope) : undefined;
  if (context) requireGame(visibleTournament(state, context, actor), 'Турнир недоступен', 403);
  if (type === 'preferences') {
    actor.notifications = command.notifications;
    return { users: [actor.id] };
  }
  if (type === 'testNotice') {
    requireGame(actor.role === 'owner', 'Доступно только владельцу', 403);
    queue(state, undefined, 'draft_turn', 'Проверка уведомлений MafiaFantasy', [actor.id], randomUUID(), undefined, true);
    return noChange;
  }
  requireGame(ordinary || (scope ? canManage(state, actor, scope) : globalAdmin(state, actor)), 'Требуются права администратора', 403);
  requireGame(!context?.deletedAt || type === 'restoreTournament' || type === 'deleteTournament', 'Турнир удалён', 404);
  requireGame(!lobby?.deletedAt || type === 'restoreLobby' || type === 'deleteLobby', 'Лобби удалено', 404);
  const lifecycle = type === 'cancelLobby' || type === 'deleteLobby' || type === 'archiveTournament' || type === 'deleteTournament' ||
    type === 'restoreLobby' || type === 'restoreTournament';
  if (lifecycle && context) {
    requireGame(state.relational, 'Операция доступна в режиме Telegram');
    requireGame(command.name === (lobby?.name ?? context.name), 'Название изменилось. Откройте подтверждение заново');
    const time = new Date().toISOString();
    const deleting = type === 'deleteLobby' || type === 'deleteTournament';
    const target = lobby ?? context;
    if (deleting) {
      if (target.deletedAt) return noChange;
      if (context.test) {
        requireGame(actor.role === 'owner', 'Удалять тестовые данные может только владелец', 403);
        state.removal = { kind: lobby ? 'lobby' : 'tournament', id: target.id, actorId: actor.id };
      } else {
        target.deletedAt = time;
        for (const notice of state.outbox) {
          if (lobby ? notice.lobbyId === lobby.id : notice.tournamentId === context.id) notice.state = 'cancelled';
        }
      }
    }
    if (type === 'restoreLobby' || type === 'restoreTournament') {
      if (!target.deletedAt) return noChange;
      requireGame(!lobby || context.status !== 'completed' || lobby.stage === 'completed' || lobby.cancelled,
        'Лобби было удалено до завершения турнира. Возобновить его после итоговой публикации нельзя');
      delete target.deletedAt;
    }
    if (type === 'cancelLobby' && lobby) {
      requireGame(!['playing', 'completed'].includes(lobby.stage), 'Запущенное лобби нельзя отменить');
      if (lobby.cancelled) return noChange;
      lobby.cancelled = true;
      lobby.inviteActive = false;
      for (const notice of state.outbox) if (notice.lobbyId === lobby.id) notice.state = 'cancelled';
    }
    if (type === 'archiveTournament') {
      requireGame(!context.test && context.status === 'completed', 'Архивируются только завершённые реальные турниры');
      if (context.archived) return noChange;
      context.archived = true;
    }
    state.audit.push({ time, actor: actor.name, actorId: actor.id, action: type,
      tournamentId: state.removal?.kind === 'tournament' ? undefined : context.id,
      lobbyId: state.removal?.kind === 'lobby' ? undefined : lobby?.id, detail: command.name });
    return { users: catalogUsers(state) };
  }
  requireGame(!lobby?.cancelled, 'Лобби отменено', 404);
  if ('actingUserId' in command && command.actingUserId) {
    const acting = state.people[command.actingUserId];
    requireGame(actor.role === 'owner' && context?.test && acting?.test && lobby?.members.includes(acting.id),
      'Тестовый участник недоступен', 403);
    user = acting;
  }
  if (type === 'join' && lobby) {
    if (lobby.members.includes(user.id)) return noChange;
    requireGame(acceptsMembers(state, lobby), 'Набор в это лобби закрыт');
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
  if (type === 'leave' && lobby) {
    if (!lobby.members.includes(actor.id)) return noChange;
    requireGame(lobby.stage === 'recruiting', 'Выйти из лобби можно до начала драфта');
    lobby.members = lobby.members.filter(id => id !== actor.id);
    lobby.ready = (lobby.ready ?? []).filter(id => id !== actor.id);
    state.audit.push({ action: 'leave', time: new Date().toISOString(), actor: actor.name,
      actorId: actor.id, tournamentId: lobby.tournamentId, lobbyId: lobby.id, detail: lobby.name });
    return { users: catalogUsers(state) };
  }
  if (type === 'setReady' && lobby && context) {
    requireGame(lobby.members.includes(actor.id), 'Сначала вступите в лобби', 403);
    const previous = lobby.ready ?? [];
    if (previous.includes(actor.id) === command.ready) return noChange;
    requireGame(lobby.stage === 'recruiting', 'Драфт уже начался');
    const ready = command.ready ? [...previous, actor.id] : previous.filter(id => id !== actor.id);
    const everyoneReady = lobby.members.length === lobby.capacity
      && lobby.members.every(id => ready.includes(id) && !state.people[id]?.blocked);
    if (everyoneReady) {
      startPlayerDraft(state, lobby, context);
      state.audit.push({ action: 'autoStart', time: new Date().toISOString(), actor: actor.name,
        actorId: actor.id, tournamentId: lobby.tournamentId, lobbyId: lobby.id, detail: lobby.name });
    }
    lobby.ready = ready;
    return { users: everyoneReady ? catalogUsers(state) : roomUsers(state, lobby) };
  }

  if (lobby && ordinary) {
    if (user.id !== actor.id) state.audit.push({ time: new Date().toISOString(), actor: actor.name, actorId: actor.id, tournamentId: scope,
      lobbyId: lobby.id, action: 'test:' + type, detail: user.name });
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
        : (lobby.slots ?? tournament.abilities).map(item => item.id);
      requireGame(pool.includes(command.itemId) && picks.every(pick => pick.itemId !== command.itemId), 'Эта карточка уже недоступна');
      picks.push({ itemId: command.itemId, userId: user.id, requestId: command.requestId,
        turn: lobby.turn, time: new Date().toISOString() });
      for (const notice of state.outbox) if (notice.lobbyId === lobby.id && notice.kind === 'draft_turn' &&
        (notice.state === 'pending' || notice.state === 'processing' || !notice.state)) notice.state = 'cancelled';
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
      requireGame(lobby.allowReassignment !== false || !lobby.confirmed.includes(user.id), 'Распределение уже подтверждено');
      const slots = lobby.picks.filter(pick => pick.userId === user.id).map(pick => pick.itemId);
      const selected = Object.values(command.assignments).flat();
      const allowed = lobby.mode === 'free' ? (lobby.slots ?? tournament.abilities).map(item => item.id)
        : lobby.abilityPicks.filter(pick => pick.userId === user.id).map(pick => pick.itemId);
      requireGame(Object.entries(command.assignments).every(([slot, items]) => slots.includes(slot) && items.length <= (lobby.abilityCount ?? tournament.abilityCount))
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
    const previous = command.ability.id ? state.abilities[command.ability.id] : undefined;
    const abilityId = command.ability.id ?? randomUUID();
    requireGame(!command.ability.id || Object.hasOwn(state.abilities, abilityId), 'Способность не найдена', 404);
    requireGame(!['event', 'role'].includes(command.ability.condition) || command.ability.key.trim(), 'Укажите роль или событие');
    if (state.relational) {
      requireGame(command.ability.effect?.amount !== undefined, 'Укажите эффект и коэффициент способности');
      const skillId = previous?.skillId ?? randomUUID();
      const version = 1 + Math.max(0, ...Object.values(state.abilities).filter(item => item.skillId === skillId).map(item => item.version ?? 0));
      changedId = randomUUID();
      state.abilities[changedId] = { ...command.ability, id: changedId, skillId, version } as typeof state.abilities[string];
    } else {
      state.abilities[abilityId] = { ...command.ability, id: abilityId } as typeof state.abilities[string];
      changedId = abilityId;
    }
    audience = catalogUsers(state).filter(id => state.people[id].admin);
    detail = command.ability.name;
  }
  if (type === 'saveTournament') {
    const input = command.tournament;
    const previous = input.id ? getTournament(state, input.id) : undefined;
    if (state.relational) {
      requireGame(input.status === (previous?.status ?? 'upcoming'), 'Запускайте и завершайте турнир через лобби');
      requireGame(!input.test || actor.role === 'owner', 'Тестовый режим доступен только владельцу', 403);
      const related = Object.values(state.lobbies).filter(room => room.tournamentId === previous?.id && !room.cancelled && !room.deletedAt);
      const modeChanged = previous && Boolean(previous.test) !== Boolean(input.test);
      if (modeChanged) requireGame(actor.role === 'owner' && previous.status === 'upcoming'
        && !(state.results[previous.id]?.length) && related.every(room => room.stage === 'recruiting' && !room.picks.length &&
          (input.test || !room.members.some(id => state.people[id]?.test) && !state.skillSets?.[room.skillSetId ?? '']?.test)),
        'Режим можно изменить только до драфта при совместимых составах и наборах', 409);
      requireGame(unique(input.skillSetIds ?? []) && (input.skillSetIds ?? []).every(id => {
        const set = state.skillSets?.[id];
        return set?.active && (input.test || !set.test || !modeChanged && previous?.skillSetIds?.includes(id));
      }), 'Выберите доступные наборы для режима турнира');
    }
    const stillRecruiting = Object.values(state.lobbies).filter(item => item.tournamentId === input.id).every(item => item.stage === 'recruiting');
    requireGame(input.start <= input.end, 'Дата окончания должна быть позже даты начала');
    const ids = input.roster.map(entry => entry.playerId);
    requireGame(input.roster.length === input.size && unique(ids) && ids.every(id => state.players[id] && (state.players[id].active !== false || previous?.roster.some(item => item.playerId === id))), 'Заполните весь пул уникальными игроками');
    requireGame(state.relational || (unique(input.abilities.map(item => item.id)) && input.abilities.every(item => Object.hasOwn(state.abilities, item.id))), 'Проверьте выбранные способности');
    requireGame(state.relational || (input.abilityCount <= input.abilities.length && input.abilities.every(item =>
      item.condition === 'role' ? input.roles.includes(item.key) : item.condition !== 'event' || input.events.includes(item.key))),
    'Проверьте количество способностей, игровые роли и события');
    const tournamentId = input.id ?? randomUUID();
    if (previous && (!stillRecruiting || (state.results[tournamentId]?.length ?? 0) > 0)) {
      const { roster, abilities, games, size, abilityCount, roles, events } = input;
      const oldRoster = previous.roster.map(({ scoreIds, ...entry }) => entry);
      requireGame(state.relational ? games >= previous.games && size === previous.size && ids.every((id, i) => id === oldRoster[i].playerId)
        : isDeepStrictEqual([roster, abilities, games, size, abilityCount, roles, events],
        [oldRoster, previous.abilities, previous.games, previous.size, previous.abilityCount, previous.roles, previous.events]),
      'После старта драфта или ввода результатов конфигурация фиксируется. Для замены используйте раздел «Результаты»');
    }
    requireGame(Object.values(state.lobbies).every(item => item.tournamentId !== tournamentId || item.capacity <= input.size),
      'Пул игроков меньше вместимости одного из лобби');
    const ruleId = previous?.scoringRuleId ?? (state.relational ? stableId(tournamentId, 'scoring') : undefined);
    state.tournaments[tournamentId] = { ...previous, ...input, id: tournamentId, scoringRuleId: ruleId,
      createdBy: previous?.createdBy ?? actor.id, abilities: input.abilities as Tournament['abilities'],
      roster: input.roster.map(entry => {
        const old = previous?.roster.find(item => item.playerId === entry.playerId);
        return { ...entry, scoreIds: old?.scoreIds, replacements: old?.replacements };
      }),
      skillSetIds: [...new Set([...(previous?.skillSetIds ?? []), ...(input.skillSetIds ?? [])])].filter(id =>
        input.test || !previous?.test || !state.skillSets?.[id]?.test || Object.values(state.lobbies).some(room => room.tournamentId === tournamentId && room.skillSetId === id)) };
    if (state.relational && !input.draft && (!previous || previous.draft)) queue(state, state.tournaments[tournamentId],
      'new_tournament', 'Открыта регистрация на турнир «' + input.name + '»', catalogUsers(state), 'registration');
    changedId = tournamentId;
    detail = input.name;
  }
  if (type === 'createLobby') {
    const tournament = getTournament(state, command.tournamentId);
    requireGame(tournament.status !== 'completed' && command.capacity <= tournament.size, 'Проверьте статус турнира и вместимость лобби');
    changedId = randomUUID();
    const created = newLobby(changedId, tournament.id, command.name, command.capacity, command.mode, command.password);
    state.lobbies[changedId] = { ...created, createdBy: actor.id, inviteActive: true };
    if (state.relational) configureLobby(state, state.lobbies[changedId], tournament, command);
    else if (command.mode === 'none') state.lobbies[changedId].abilityCount = 0;
    detail = command.name;
  }
  if (type === 'configureLobby' && lobby && context) {
    requireGame(lobby.stage === 'recruiting', 'Настройки состава доступны до драфта');
    configureLobby(state, lobby, context, command);
    if (command.password) { lobby.passwordHash = passwordHash(command.password); lobby.inviteActive = true; lobby.inviteExpires = undefined; }
  }
  if (type === 'saveScoringRule' && context) {
    requireGame(state.relational, 'Версии правил доступны в режиме Telegram');
    if (isDeepStrictEqual(context.scoringDefaults, { name: command.name, win: command.win, loss: command.loss })) return noChange;
    context.scoringRuleId = randomUUID();
    context.scoringDefaults = { name: command.name, win: command.win, loss: command.loss };
    detail = context.name + ' / ' + command.name;
  }
  if (type === 'assignAdmins' && context) {
    requireGame(globalAdmin(state, actor), 'Назначение доступно глобальному администратору', 403);
    requireGame(unique(command.users) && command.users.every(id => state.people[id] && !state.people[id].test && !state.people[id].blocked), 'Укажите действующих участников');
    (state.tournamentAdmins ??= {})[context.id] = command.users;
  }
  if (type === 'saveSkillSet') {
    requireGame(unique(command.items.map(item => item.abilityId)) && command.items.every(item => state.abilities[item.abilityId]), 'Проверьте версии и количество копий');
    const test = command.items.some(item => state.abilities[item.abilityId].effect?.testOnly);
    requireGame(!test || actor.role === 'owner', 'Тестовые наборы доступны только владельцу', 403);
    changedId = randomUUID();
    (state.skillSets ??= {})[changedId] = { id: changedId, name: command.name, description: command.description, active: true, test,
      version: 1 + Math.max(0, ...Object.values(state.skillSets ?? {}).filter(set => set.name === command.name).map(set => set.version)), items: command.items } satisfies SkillSet;
    detail = command.name;
  }
  if (type === 'testLobby' && lobby && context) {
    requireGame(state.relational && actor.role === 'owner' && context.test, 'Тестовый режим доступен только владельцу', 403);
    testLobby(state, actor, lobby, context, command.action);
  }
  if (type === 'member' && lobby) {
    requireGame(lobby.stage === 'recruiting', 'Изменять участников можно до драфта');
    requireGame(command.remove || command.add, 'Укажите участника');
    requireGame(!command.remove || lobby.members.includes(command.remove), 'Участник уже исключён');
    const next = lobby.members.filter(id => id !== command.remove);
    if (command.add) {
      requireGame(state.people[command.add] && !state.people[command.add].blocked && (!state.people[command.add].test || context?.test) && !next.includes(command.add) && next.length < lobby.capacity, 'Участника нельзя добавить');
      next.push(command.add);
    }
    lobby.members = next;
    if (command.remove) lobby.ready = (lobby.ready ?? []).filter(id => id !== command.remove);
    detail += ' / ' + [command.remove && 'исключён ' + state.people[command.remove].name, command.add && 'добавлен ' + state.people[command.add].name].filter(Boolean).join(', ');
  }
  if (type === 'control' && lobby) {
    const tournament = getTournament(state, lobby.tournamentId);
    const { action } = command;
    const wasStage = lobby.stage;
    if (action === 'start') startPlayerDraft(state, lobby, tournament);
    if (action === 'pause' || action === 'resume') {
      requireGame(lobby.stage === 'draft' || (lobby.stage === 'abilities' && lobby.mode === 'exclusive'), 'В лобби нет активного драфта');
      requireGame(lobby.paused !== (action === 'pause'), 'Статус уже установлен');
      lobby.paused = action === 'pause';
      if (action === 'resume') notifyTurn(state, lobby, tournament, lobby.turn + '/resume/' + randomUUID());
    }
    if (action === 'undo' || action === 'pause') for (const notice of state.outbox) {
      if (notice.lobbyId === lobby.id && notice.kind === 'draft_turn') notice.state = 'cancelled';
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
      if (tournament.test) tournament.draft = false;
    }
    if (action === 'complete') {
      requireGame(!state.relational, 'Для завершения опубликуйте итоговые результаты');
      requireGame(lobby.stage === 'playing', 'Сначала запустите турнир');
      lobby.stage = 'completed';
      tell(state, lobby, 'Турнир завершён. Итоги доступны в приложении');
    }
    if (lobby.stage === wasStage) audience = roomUsers(state, lobby);
    detail += ' / ' + action;
  }
  if (type === 'saveResults') {
    requireGame(!state.relational, 'Загрузите CSV вместо ручного ввода', 403);
    const tournament = getTournament(state, command.tournamentId);
    const slots = new Map(tournament.roster.flatMap(entry => (entry.scoreIds ?? [entry.playerId]).map(playerId => [playerId, entry.scoreIds?.[0] ?? entry.playerId])));
    const lookup = (row: Result) => [row.game, row.table ?? 1, state.relational ? row.playerId : slots.get(row.playerId)].join('/');
    const rows = new Map((state.results[tournament.id] ?? []).map(row => [lookup(row), row]));
    const keys = command.rows.map(lookup);
    requireGame(unique(keys) && command.rows.every(row => slots.has(row.playerId) && row.game <= tournament.games
      && tournament.roles.includes(row.role) && Object.keys(row.events).every(event => tournament.events.includes(event))),
    'Проверьте игровые номера, игроков, роли, события и дубли');
    const previous = keys.map(key => rows.get(key) ?? null);
    if (state.relational) {
      const masks = [...rows.entries()].filter(([key]) => !keys.includes(key)).map(([, row]) => row);
      const roundPlayers = [...masks, ...command.rows].map(row => row.game + '/' + slots.get(row.playerId));
      requireGame(unique(roundPlayers), 'У игрока уже есть результат этой партии за другим столом');
    }
    command.rows.forEach((row, i) => {
      const old = previous[i];
      rows.set(keys[i], { ...old, ...row, additional: row.additional ?? (state.relational ? Number((row.judge + (row.lh ?? 0) + (row.ci ?? 0)).toFixed(4)) : undefined) });
    });
    state.results[tournament.id] = [...rows.values()];
    detail = tournament.name + ' / игр: ' + [...new Set(command.rows.map(row => row.game))].join(', ') +
      ' / изменения: ' + JSON.stringify({ before: previous, after: command.rows });
    audience = catalogUsers(state).filter(id => state.people[id].admin);
  }
  if (type === 'publish') {
    const tournament = getTournament(state, command.tournamentId);
    const drafts = state.results[tournament.id] ?? [];
    const selected = command.games ?? [...new Set(drafts.map(row=>row.game))];
    requireGame(drafts.length > 0 && selected.every(game => drafts.some(row => row.game === game)), 'В выбранных играх есть игры без результатов');
    if (state.relational) requireGame(state.imports?.[tournament.id]?.length, 'Сначала подтвердите импорт CSV');
    const playing = Object.values(state.lobbies).filter(room => room.tournamentId === tournament.id && !room.cancelled && !room.deletedAt && ['playing', 'completed'].includes(room.stage));
    const replaying = tournament.test && playing.some(room => room.stage === 'playing' && room.resetAt);
    const affected = replaying ? playing.filter(room => room.stage === 'playing') : playing;
    const last = state.publications?.findLast(item => item.tournamentId === tournament.id);
    const inherit = !last || affected.some(room => last.standings[room.id] && (!room.resetAt || Date.parse(room.resetAt) < Date.parse(last.time)));
    const otherGames = (inherit ? state.published[tournament.id] ?? [] : []).filter(row => !selected.includes(row.game));
    const results = state.relational ? drafts : [...otherGames, ...drafts.filter(row => selected.includes(row.game))];
    if (state.relational) {
      requireGame(affected.length, 'Сначала запустите хотя бы одно лобби');
      const previous = state.publications?.findLast(item => item.tournamentId === tournament.id);
      requireGame(!inherit || !previous?.final || command.final, 'Исправления итогов публикуются новой итоговой версией');
      if (command.final) {
        const games = new Set(results.map(row => row.game));
        requireGame(games.size === tournament.games, 'Для итоговой публикации добавьте результаты всех партий');
        requireGame(Object.values(state.lobbies).filter(room => room.tournamentId === tournament.id)
          .every(room => room.cancelled || room.deletedAt || room.stage === 'recruiting' && !room.members.length || ['playing', 'completed'].includes(room.stage)), 'Завершите драфт и запустите действующие лобби или отмените их');
      }
      const standings = Object.fromEntries(affected.map(room => [room.id,
        calculateStandings(tournament, room, results, [])]));
      tournament.scoringRuleId ??= stableId(tournament.id, 'scoring');
      const version = (previous?.version ?? 0) + 1;
      const sameResults = isDeepStrictEqual([...results].sort(compareResults).map(comparableResult), [...(previous?.results ?? [])].sort(compareResults).map(comparableResult));
      const sameStandings = previous && Object.entries(standings).every(([id, rows]) =>
        isDeepStrictEqual(normalizedStandings(rows), normalizedStandings(previous.standings[id] ?? [])));
      const staleAfterReset = affected.some(room => room.resetAt && previous && Date.parse(previous.time) <= Date.parse(room.resetAt));
      if (sameResults && sameStandings && !staleAfterReset && previous?.final === Boolean(command.final)) return noChange;
      const time = new Date().toISOString();
      (state.publications ??= []).push({ id: randomUUID(), tournamentId: tournament.id, version, final: Boolean(command.final),
        actorId: actor.id, time, results, standings });
      const kind = command.final ? 'final_results' : 'standings_update';
      for (const item of affected) {
        if (command.final) item.stage = 'completed';
        queue(state, tournament, kind, (command.final ? 'Опубликованы итоги турнира «' : 'Обновлена таблица турнира «') + tournament.name + '»',
          item.members, String(version), item);
      }
      if (command.final) tournament.status = 'completed';
    } else {
      for (const item of affected) tell(state, item, 'Опубликованы результаты турнира «' + tournament.name + '»');
    }
    state.published[tournament.id] = results;
    audience = [...new Set([...catalogUsers(state).filter(id => canManage(state, state.people[id], tournament.id)),
      ...affected.flatMap(item => roomUsers(state, item))])];
    detail = tournament.name + ' / игры ' + selected.join(', ');
  }
  if (type === 'adjust' && lobby) {
    requireGame(!state.relational, 'Ручные корректировки отключены', 403);
    requireGame(['playing', 'completed'].includes(lobby.stage) && lobby.members.includes(command.userId),
      'Корректировки доступны для участников после старта турнира');
    state.adjustments.push({ id: randomUUID(), lobbyId: lobby.id, userId: command.userId, points: command.points, reason: command.reason, actorId: actor.id, time: new Date().toISOString() });
    audience = roomUsers(state, lobby);
    detail += ' / ' + state.people[command.userId].name + ' / ' + command.points + ' / ' + command.reason;
  }
  if (type === 'replace') {
    const tournament = getTournament(state, command.tournamentId);
    const entry = tournament.roster.find(item => item.playerId === command.outgoing);
    requireGame(entry && Object.hasOwn(state.players, command.incoming)
      && tournament.roster.every(item => !(item.scoreIds ?? [item.playerId]).includes(command.incoming)), 'Выберите игрока вне состава турнира');
    const { playerId, scoreIds } = entry;
    if (state.relational) requireGame(tournament.status !== 'completed' && command.fromGame && command.fromGame <= tournament.games
      && command.fromGame > (entry.replacements?.at(-1)?.fromGame ?? 0), 'Укажите первую партию нового игрока');
    const index = tournament.roster.indexOf(entry);
    tournament.roster[index] = { playerId: command.incoming, scoreIds: [...(scoreIds ?? [playerId]), command.incoming], replacements: command.fromGame
      ? [...(entry.replacements ?? []), {id:command.incoming,fromGame:command.fromGame}] : entry.replacements };
    detail = tournament.name + ' / ' + state.players[playerId].nickname + ' → ' + state.players[command.incoming].nickname;
  }
  state.audit.push({ time: new Date().toISOString(), actor: actor.name, actorId: actor.id, tournamentId: scope ?? (type === 'saveTournament' ? changedId : undefined),
    lobbyId: lobby?.id ?? (type === 'createLobby' ? changedId : undefined), action: type === 'control' ? command.action : type, detail });
  return { users: audience, id: changedId };
}

export function planImport(state: State, actor: Person, tournamentId: string, csv: string, aliases: Record<string, string>) {
  const tournament = getTournament(state, tournamentId);
  requireGame(!tournament.deletedAt, 'Турнир удалён', 404);
  requireGame(visibleTournament(state, tournament, actor) && canManage(state, actor, tournamentId), 'Требуются права администратора', 403);
  const players = tournament.roster.flatMap(entry => (entry.scoreIds ?? [entry.playerId]).map(id => ({
    id, name: id === entry.playerId && entry.nickname ? entry.nickname : state.players[id].nickname,
  })));
  for (const [name,id] of Object.entries(aliases)) {
    requireGame(players.some(player => player.id === id), 'Сопоставьте «' + name + '» с игроком турнира', 400);
    players.push({ id, name });
  }
  const previous = state.results[tournamentId] ?? [];
  let parsed: ReturnType<typeof parseResultsCsv>;
  try { parsed = parseResultsCsv(csv, players, tournament.games); }
  catch (error) { parsed = { rows: [], errors: [(error as Error).message], unknown: [] }; }
  const { rows, errors } = parsed;
  if (!rows.length && !errors.length) errors.push('Файл не содержит сыгранных партий');
  const key = (row: Result) => row.game + '/' + row.playerId;
  const old = new Map(previous.map(row => [key(row), row]));
  const current = new Map(rows.map(row => [key(row), row]));
  const counts = { added: 0, changed: 0, unchanged: 0, removed: 0 };
  for (const row of rows) {
    const prior = old.get(key(row));
    counts[prior ? isDeepStrictEqual(comparableResult(prior), comparableResult(row)) ? 'unchanged' : 'changed' : 'added']++;
  }
  for (const id of old.keys()) if (!current.has(id)) counts.removed++;
  const gameNumbers = [...new Set(rows.map(row => row.game))].sort((a,b)=>a-b);
  if (gameNumbers.some((game,i)=>game!==i+1)) errors.push('В CSV пропущены номера сыгранных партий');
  const totals = (source: Result[]) => {
    const byPlayer = new Map(players.map(player => [player.id, 0n]));
    for (const row of source) byPlayer.set(row.playerId, (byPlayer.get(row.playerId) ?? 0n) + sourceScore(row));
    return Object.fromEntries([...byPlayer].map(([id, value]) => [id, scoreValue(value)]));
  };
  const oldTotals = totals(previous);
  const newTotals = totals(rows);
  const warnings: string[] = [];
  for (const game of gameNumbers) {
    const played = new Set(rows.filter(row=>row.game===game).map(row=>row.playerId));
    const missing = tournament.roster.filter(entry=>!played.has(playerAtGame(entry,game))).length;
    if (missing) warnings.push('Партия ' + game + ' · отсутствуют результаты для ' + missing + ' мест в составе');
  }
  const touched = [...new Set(players.map(player=>player.id).filter(id=>oldTotals[id]!==newTotals[id]))];
  const base = createHash('sha256').update(JSON.stringify([tournament.roster, [...previous].sort(compareResults),
    state.imports?.[tournamentId]?.at(-1)?.id, state.publications?.findLast(item => item.tournamentId === tournamentId)?.id])).digest('hex');
  const teams = Object.values(state.lobbies).filter(room=>room.tournamentId===tournamentId && !room.cancelled && !room.deletedAt && ['waiting','playing','completed'].includes(room.stage))
    .map(room=>({lobby:room.name,scores:calculateStandings(tournament,room,rows,[]).map(({userId,place,total})=>({
      name:state.people[userId].name,place,total,
    }))}));
  return { base, rows, counts, errors, unknown: parsed.unknown, warnings, teams, players: new Set(rows.map(row=>row.playerId)).size, games: gameNumbers.length,
    totals: touched.map(id=>({name:players.find(player=>player.id===id)?.name ?? id,before:oldTotals[id],after:newTotals[id]})) };
}
export function confirmImport(state: State, actor: Person, tournamentId: string, file: string,
  plan: ReturnType<typeof planImport>, allowMissing: boolean, final: boolean) {
  requireGame(!plan.errors.length, plan.errors[0] ?? 'Исправьте CSV', 400);
  requireGame(allowMissing || (!plan.counts.removed && !plan.warnings.length), 'Подтвердите импорт неполных данных');
  if (state.imports?.[tournamentId]?.length && !plan.counts.added && !plan.counts.changed && !plan.counts.removed) return noChange;
  const tournament = getTournament(state,tournamentId);
  state.results[tournamentId] = plan.rows;
  ((state.imports ??= {})[tournamentId] ??= []).push({id:randomUUID(), file, games:plan.games, rows:plan.rows.length,
    time:new Date().toISOString(), actorId:actor.id});
  state.audit.push({actor:actor.name,actorId:actor.id,time:new Date().toISOString(),tournamentId,action:'importCsv',detail:file});
  if (tournament.status === 'completed' || final) return execute(state,actor,{type:'publish',tournamentId,final:true});
  return {users:catalogUsers(state).filter(id=>canManage(state,state.people[id],tournamentId))};
}
