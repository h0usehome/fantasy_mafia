import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { playerSequence } from '../src/model.ts';
import type { Ability, Adjustment, Audit, Lobby, Person, Player, Result, Tournament, NotificationType, Publication, SkillSet, ImportRecord } from '../src/model.ts';

export type Notice = { id: string; recipient: string; text: string; lobbyId?: string; tournamentId?: string; kind?: NotificationType; key?: string; attempts: number; due: number; state?: 'pending' | 'processing' | 'sent' | 'failed' | 'cancelled' };
export type State = {
  revision: number; people: Record<string, Person>; players: Record<string, Player>;
  abilities: Record<string, Ability>; tournaments: Record<string, Tournament>;
  lobbies: Record<string, Lobby & { passwordHash: string }>;
  results: Record<string, Result[]>; published: Record<string, Result[]>;
  adjustments: Adjustment[]; audit: Audit[]; attempts: Record<string, number[]>;
  outbox: Notice[];
  removal?: { kind: 'lobby' | 'tournament'; id: string; actorId: string };
  imports?: Record<string, ImportRecord[]>;
  relational?: boolean;
  deliveries?: { id: string; attempts: number; ok: boolean; messageId?: number }[];
  publications?: Publication[];
  skillSets?: Record<string, SkillSet>;
  tournamentAdmins?: Record<string, string[]>;
};
export function emptyState(): State {
  return { revision: 0, people: {}, players: {}, abilities: {}, tournaments: {}, lobbies: {},
    results: {}, published: {}, adjustments: [], audit: [], attempts: {}, outbox: [] };
}
export function passwordHash(password: string) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}
export function checkPassword(password: string, hash: string) {
  if (!/^[0-9a-f]{32}:[0-9a-f]{128}$/.test(hash)) return false;
  const [salt, encoded] = hash.split(':');
  return timingSafeEqual(scryptSync(password, salt, 64), Buffer.from(encoded, 'hex'));
}
export function newLobby(id: string, tournamentId: string, name: string, capacity: number, mode: Lobby['mode'], password: string) {
  return { id, tournamentId, name, capacity, mode, stage: 'recruiting' as const,
    passwordHash: passwordHash(password), members: [] as string[], ready: [] as string[], paused: false, playerOrder: [] as string[],
    abilityOrder: [] as string[], picks: [] as Lobby['picks'], abilityPicks: [] as Lobby['abilityPicks'],
    assignments: {} as Lobby['assignments'], confirmed: [] as string[], revealed: false, turn: 0 };
}

export function demoState() {
  const state = emptyState();
  const names = ['Алекс', 'Мира', 'Тимур', 'Ника', 'Денис', 'Лера', 'Саша'];
  names.forEach((name, i) => { state.people['u' + (i + 1)] = { id: 'u' + (i + 1), name }; });
  state.people.admin = { id: 'admin', name: 'Администратор', admin: true };
  const nicknames = ['Raven', 'Mira', 'Volt', 'Ghost', 'Nord', 'Sphinx', 'Echo', 'Atlas', 'Juno', 'Nova', 'Blitz', 'Iris'];
  const notes = ['Минск', 'Москва', 'Санкт-Петербург', 'Казань', 'Минск', 'Варшава', 'Рига', 'Москва', 'Тбилиси', 'Вильнюс', 'Минск', 'Киев'];
  const roster = nicknames.map((nickname, i) => {
    const id = 'p' + (i + 1);
    state.players[id] = { id, nickname, image: '/media/player-' + (i + 1) + '.webp', note: notes[i] };
    return { playerId: id };
  });
  const namesOfAbilities = ['Хладнокровие', 'Первый ход', 'Ночной дозор', 'Последнее слово', 'Ключевой голос', 'Каменный щит',
    'Точный расчёт', 'Контратака', 'Чувство игры', 'Двойное дно', 'За гранью', 'Пульс стола', 'Второе дыхание', 'Решающий раунд'];
  const abilities = namesOfAbilities.map((name, i): Ability => {
    const condition = (['win', 'event', 'role', 'loss', 'event', 'any'] as const)[i % 6];
    const key = condition === 'role' ? 'Шериф' : condition === 'event' ? (i % 2 ? 'Точный голос' : 'Угаданная роль') : '';
    const description = { win: 'За победу в игре', event: 'За событие «' + key + '»', role: 'За игру в роли «' + key + '»',
      loss: 'За проигранную игру', any: 'За участие в игре' }[condition];
    const ability = { id: 'a' + (i + 1), name, image: '', condition, key, description,
      bonus: i % 3 === 2 ? 0 : i % 3 + 1, multiplier: i % 3 === 2 ? 1.5 : 1, limit: i % 2 ? 2 : 0 };
    state.abilities[ability.id] = ability;
    return ability;
  });
  const tournament: Tournament = { id: 'night-cup', name: 'Кубок полуночи', cover: '/media/arena.webp',
    description: 'Открытый турнир по спортивной мафии в Минске.', start: '2026-12-12', end: '2026-12-14', games: 8,
    size: 12, roster, abilities, abilityCount: 1, roles: ['Мирный', 'Мафия', 'Шериф', 'Дон'],
    events: ['Точный голос', 'Угаданная роль'], status: 'active' };
  state.tournaments[tournament.id] = tournament;
  const live = newLobby('main-table', tournament.id, 'Основной стол', 6, 'exclusive', 'night');
  const liveMembers = names.slice(0, 6).map((_, i) => 'u' + (i + 1));
  state.lobbies[live.id] = { ...live, stage: 'draft', members: liveMembers, playerOrder: ['u2', 'u3', 'u1', 'u4', 'u5', 'u6'],
    turn: 2, picks: [
      { userId: 'u2', itemId: 'p9', time: '2026-12-08T10:10:00Z', requestId: 'seed1', turn: 0 },
      { userId: 'u3', itemId: 'p10', time: '2026-12-08T10:11:00Z', requestId: 'seed2', turn: 1 },
    ] };
  const archive = newLobby('archive-table', tournament.id, 'Пробный стол', 3, 'free', 'night');
  const archiveLobby: State['lobbies'][string] = { ...archive, stage: 'completed', members: ['u1', 'u4', 'u7'],
    playerOrder: ['u7', 'u1', 'u4'], assignments: {}, confirmed: ['u1', 'u4', 'u7'], revealed: true, turn: 12 };
  archiveLobby.picks = playerSequence(archiveLobby, 12).map((userId, i) => {
    const itemId = roster[i].playerId;
    (archiveLobby.assignments[userId] ??= {})[itemId] = [abilities[i].id];
    return { userId, itemId, requestId: 'archive-' + i, turn: i, time: '2026-12-07T13:00:00Z' };
  });
  state.lobbies[archive.id] = archiveLobby;
  state.published[tournament.id] = [1, 2, 3].flatMap(game => roster.map(({ playerId }, i): Result => ({
    game, playerId, role: tournament.roles[(game + i) % 4], base: 2 + (i + game) % 5, judge: i % 2 ? 0.5 : 0,
    outcome: (game + i) % 3 ? 'win' : 'loss', events: { 'Точный голос': i % 2, 'Угаданная роль': game % 2 },
  })));
  state.results[tournament.id] = structuredClone(state.published[tournament.id]);
  return state;
}
