export const formats = [10, 12, 20, 30] as const;
export const stages = {
  recruiting: 'Набор участников',
  draft: 'Драфт игроков',
  abilities: 'Выбор способностей',
  confirmation: 'Подтверждение составов',
  waiting: 'Ожидание турнира',
  playing: 'Турнир идёт',
  completed: 'Турнир завершён',
} as const;
export type Stage = keyof typeof stages;
export type Mode = 'none' | 'free' | 'exclusive';
export const bonusModes: Record<Mode, string> = { none: 'Без бонусов', free: 'Повторы между командами', exclusive: 'Драфт бонусов' };
export type TournamentStatus = 'upcoming' | 'active' | 'completed';
export type NotificationType = 'new_tournament' | 'draft_turn' | 'standings_update' | 'final_results';
export const defaultNotifications: Record<NotificationType, boolean> = {
  new_tournament: true, draft_turn: true, standings_update: true, final_results: true,
};
export type Person = {
  id: string; name: string; avatar?: string; username?: string; admin?: boolean; role?: 'owner' | 'admin';
  manages?: string[]; telegramId?: string; authId?: string; blocked?: boolean; test?: boolean;
  notifications?: Record<NotificationType, boolean>; lastSeen?: string;
};
export type Player = { id: string; nickname: string; image: string; note: string; active?: boolean };
export type Entry = { playerId: string; nickname?: string; image?: string; note?: string; scoreIds?: string[]; replacements?: {id:string; fromGame:number}[] };
export type TournamentPlayer = Player & { slot: string };
export type Condition = 'any' | 'win' | 'loss' | 'role' | 'event';
export type Metric = 'base_points' | 'judge_points' | 'lh_points' | 'ci_points';
export type AbilityEffect = {
  type: 'fixed_bonus' | 'positive_metric_multiplier'; amount: number; metric?: Metric;
  roles?: ('civilian' | 'mafia' | 'sheriff' | 'don')[]; win?: boolean; pu?: boolean; guess?: 'win' | 'loss'; minJudge?: number; testOnly?: boolean;
};
export type Ability = {
  id: string; name: string; image: string; description: string; condition: Condition;
  key: string; bonus: number; multiplier: number; limit: number;
  skillId?: string; version?: number; effect?: AbilityEffect; copy?: number; versionId?: string;
};
export type Tournament = {
  id: string; name: string; cover: string; description: string; start: string; end: string;
  games: number; size: number; roster: Entry[]; abilities: Ability[]; abilityCount: number;
  roles: string[]; events: string[]; status: TournamentStatus;
  test?: boolean; draft?: boolean; archived?: boolean; deletedAt?: string; scoringRuleId?: string; scoringDefaults?: { name: string; win: number; loss: number }; skillSetIds?: string[]; createdBy?: string;
};
export type Result = {
  game: number; playerId: string; role: string; base: number; judge: number;
  outcome: 'win' | 'loss' | null; events: Record<string, number>;
  gameId?: string; table?: number; additional?: number; penalty?: number; lh?: number; ci?: number;
  pu?: boolean; guess?: 'win' | 'loss' | null; disciplinary?: unknown[]; flags?: Record<string, unknown>; metadata?: Record<string, unknown>;
};
export type Adjustment = { id: string; lobbyId: string; userId: string; points: number; reason: string; actorId?: string; time?: string };
export type Pick = { userId: string; itemId: string; time: string; requestId: string; turn: number };
export type Assignment = Record<string, string[]>;
export type Lobby = {
  id: string; tournamentId: string; name: string; capacity: number; mode: Mode; stage: Stage;
  members: string[]; paused: boolean; playerOrder: string[]; abilityOrder: string[];
  picks: Pick[]; abilityPicks: Pick[]; assignments: Record<string, Assignment>; confirmed: string[];
  ready?: string[]; cancelled?: boolean; deletedAt?: string;
  revealed: boolean; turn: number;
  teamSize?: number; abilityCount?: number; allowSpectators?: boolean; allowReassignment?: boolean;
  skillSetId?: string; slots?: Ability[]; resetAt?: string; createdBy?: string; inviteActive?: boolean; inviteExpires?: string;
};
export type LobbySummary = PickLobby & { joined: boolean; canJoin: boolean; count: number; spectator?: boolean };
type PickLobby = { id: string; tournamentId: string; name: string; capacity: number; mode: Mode; stage: Stage };
export type ScoreLine = { game: number; base: number; judge: number; bonus: number; wins: number; source?: number; additional?: number; penalty?: number; bonuses: { name: string; points: number }[] };
export type ScorePlayer = { slot: string; total: number; bonus: number; base?: number; lines: ScoreLine[] };
export type Standing = { userId: string; total: number; bonus: number; base?: number; wins: number; place: number; players: ScorePlayer[]; adjustments: Adjustment[] };
export type Audit = { time: string; actor: string; action: string; detail: string; id?: string; actorId?: string; tournamentId?: string; lobbyId?: string };
export type TournamentSummary = Omit<Tournament, 'roster' | 'abilities' | 'roles' | 'events'>;
export type LobbyView = {
  lobby: Lobby; tournament: TournamentSummary; players: TournamentPlayer[]; abilities: Ability[];
  people: Person[]; standings: Standing[]; publishedGames: number; publication?: number; spectator?: boolean;
};
export type Home = {
  me: Person; demo: boolean; realtime?: { url: string; key: string; userId?: string }; people: Person[];
  tournaments: TournamentSummary[]; lobbies: LobbySummary[]; rooms: LobbyView[];
};
export type SkillSet = { id: string; name: string; description: string; version: number; active: boolean; test?: boolean;
  items: { abilityId: string; copies: number }[]; };
export type Publication = {
  id: string; tournamentId: string; version: number; actorId: string; time: string; final: boolean;
  results: Result[]; standings: Record<string, Standing[]>;
};
export type ImportRecord = {id:string; file:string; games:number; rows:number; time:string; actorId:string };
export type Admin = {
  lobbies?: (PickLobby & { count: number; cancelled?: boolean; deletedAt?: string })[];
  tournaments: Tournament[]; players: Player[]; abilities: Ability[]; people: Person[];
  resultDrafts: Record<string, Result[]>; published: Record<string, Result[]>;
  imports?: Record<string, ImportRecord[]>; publicationHistory?: Omit<Publication, 'actorId' | 'results' | 'standings'>[];
  audit: Audit[]; membershipCounts: Record<string, number>; skillSets?: SkillSet[];
  tournamentAdmins?: Record<string, string[]>; relational?: boolean;
};

export function snake(order: string[], rounds: number) {
  return Array.from({ length: rounds }, (_, round) => round % 2 ? [...order].reverse() : order).flat();
}
export function playerSequence(lobby: Lobby, size: number) {
  return lobby.playerOrder.length ? snake(lobby.playerOrder, lobby.teamSize ?? Math.floor(size / lobby.playerOrder.length)) : [];
}
export function abilitySequence(lobby: Lobby, count: number) {
  return lobby.abilityOrder.length ? snake(lobby.abilityOrder, lobby.picks.length / lobby.abilityOrder.length * (lobby.abilityCount ?? count)) : [];
}
export function resolveRoster(tournament: Tournament, players: Record<string, Player>): TournamentPlayer[] {
  return tournament.roster.map(entry => {
    const profile = players[entry.playerId];
    return { id: profile.id, slot: entry.scoreIds?.[0] ?? profile.id, nickname: entry.nickname || profile.nickname,
      image: entry.image || profile.image, note: entry.note || profile.note };
  });
}

export const roleLabels: Record<string, string> = { civilian: 'Мирный', mafia: 'Мафия', sheriff: 'Шериф', don: 'Дон' };
export { calculateStandings } from './scoring.ts';
