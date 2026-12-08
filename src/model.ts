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
export type Mode = 'free' | 'exclusive';
export type TournamentStatus = 'upcoming' | 'active' | 'completed';
export type Person = { id: string; name: string; avatar?: string; admin?: boolean; telegramId?: string };
export type Player = { id: string; nickname: string; image: string; note: string };
export type Entry = { playerId: string; nickname?: string; image?: string; note?: string; scoreIds?: string[] };
export type TournamentPlayer = Player & { slot: string };
export type Condition = 'any' | 'win' | 'loss' | 'role' | 'event';
export type Ability = {
  id: string; name: string; image: string; description: string; condition: Condition;
  key: string; bonus: number; multiplier: number; limit: number;
};
export type Tournament = {
  id: string; name: string; cover: string; description: string; start: string; end: string;
  games: number; size: number; roster: Entry[]; abilities: Ability[]; abilityCount: number;
  roles: string[]; events: string[]; status: TournamentStatus;
};
export type Result = {
  game: number; playerId: string; role: string; base: number; judge: number;
  outcome: 'win' | 'loss'; events: Record<string, number>;
};
export type Adjustment = { id: string; lobbyId: string; userId: string; points: number; reason: string };
export type Pick = { userId: string; itemId: string; time: string; requestId: string; turn: number };
export type Assignment = Record<string, string[]>;
export type Lobby = {
  id: string; tournamentId: string; name: string; capacity: number; mode: Mode; stage: Stage;
  members: string[]; paused: boolean; playerOrder: string[]; abilityOrder: string[];
  picks: Pick[]; abilityPicks: Pick[]; assignments: Record<string, Assignment>; confirmed: string[];
  revealed: boolean; turn: number;
};
export type LobbySummary = PickLobby & { joined: boolean; count: number };
type PickLobby = { id: string; tournamentId: string; name: string; capacity: number; mode: Mode; stage: Stage };
export type ScoreLine = { game: number; base: number; judge: number; bonus: number; wins: number; bonuses: { name: string; points: number }[] };
export type ScorePlayer = { slot: string; total: number; bonus: number; lines: ScoreLine[] };
export type Standing = { userId: string; total: number; bonus: number; wins: number; place: number; players: ScorePlayer[]; adjustments: Adjustment[] };
export type Audit = { time: string; actor: string; action: string; detail: string };
export type TournamentSummary = Omit<Tournament, 'roster' | 'abilities' | 'roles' | 'events'>;
export type LobbyView = {
  lobby: Lobby; tournament: TournamentSummary; players: TournamentPlayer[]; abilities: Ability[];
  people: Person[]; standings: Standing[]; publishedGames: number;
};
export type Home = {
  me: Person; demo: boolean; realtime?: { url: string; key: string }; people: Person[];
  tournaments: TournamentSummary[]; lobbies: LobbySummary[]; rooms: LobbyView[];
};
export type Admin = {
  tournaments: Tournament[]; players: Player[]; abilities: Ability[]; people: Person[];
  resultDrafts: Record<string, Result[]>; published: Record<string, Result[]>;
  audit: Audit[]; membershipCounts: Record<string, number>;
};

export function snake(order: string[], rounds: number) {
  return Array.from({ length: rounds }, (_, round) => round % 2 ? [...order].reverse() : order).flat();
}
export function playerSequence(lobby: Lobby, size: number) {
  return lobby.playerOrder.length ? snake(lobby.playerOrder, Math.floor(size / lobby.playerOrder.length)) : [];
}
export function abilitySequence(lobby: Lobby, count: number) {
  return lobby.abilityOrder.length ? snake(lobby.abilityOrder, lobby.picks.length / lobby.abilityOrder.length * count) : [];
}
export function resolveRoster(tournament: Tournament, players: Record<string, Player>): TournamentPlayer[] {
  return tournament.roster.map(entry => {
    const profile = players[entry.playerId];
    return { id: profile.id, slot: entry.scoreIds?.[0] ?? profile.id, nickname: entry.nickname || profile.nickname,
      image: entry.image || profile.image, note: entry.note || profile.note };
  });
}

export function calculateStandings(tournament: Tournament, lobby: Lobby, results: Result[], adjustments: Adjustment[]): Standing[] {
  const abilities = new Map(tournament.abilities.map(ability => [ability.id, ability]));
  const entries = new Map(tournament.roster.map(entry => [entry.scoreIds?.[0] ?? entry.playerId, entry]));
  const ordered = [...results].sort((a, b) => a.game - b.game);
  const rows = lobby.members.map(userId => {
    let wins = 0;
    const players = lobby.picks.filter(pick => pick.userId === userId).map(({ itemId: slot }) => {
      const entry = entries.get(slot);
      const eligible = new Set(entry?.scoreIds ?? [slot]);
      const perGame = new Map(ordered.filter(result => eligible.has(result.playerId)).map(result => [result.game, result]));
      const times = new Map<string, number>();
      const lines = [...perGame.values()].map(result => {
        const bonuses = (lobby.assignments[userId]?.[slot] ?? []).flatMap(id => {
          const ability = abilities.get(id);
          if (!ability) return [];
          const matches = ability.condition === 'any' || ability.condition === result.outcome
            || (ability.condition === 'role' && ability.key === result.role)
            || (ability.condition === 'event' && Number(result.events[ability.key]) > 0);
          const used = times.get(id) ?? 0;
          if (!matches || (ability.limit > 0 && used >= ability.limit)) return [];
          times.set(id, used + 1);
          const points = ability.bonus + Math.max(0, result.base + result.judge) * (ability.multiplier - 1);
          return [{ name: ability.name, points: Math.round(points * 100) / 100 }];
        });
        wins += Number(result.outcome === 'win');
        return { game: result.game, base: result.base, judge: result.judge, wins: Number(result.outcome === 'win'),
          bonus: bonuses.reduce((sum, item) => sum + item.points, 0), bonuses };
      });
      return { slot, lines, total: Math.round(lines.reduce((sum, line) => sum + line.base + line.judge + line.bonus, 0) * 100) / 100,
        bonus: Math.round(lines.reduce((sum, line) => sum + line.bonus, 0) * 100) / 100 };
    });
    const manual = adjustments.filter(item => item.lobbyId === lobby.id && item.userId === userId);
    return { userId, players, wins, place: 0, adjustments: manual,
      total: Math.round((players.reduce((sum, item) => sum + item.total, 0) + manual.reduce((sum, item) => sum + item.points, 0)) * 100) / 100,
      bonus: Math.round(players.reduce((sum, item) => sum + item.bonus, 0) * 100) / 100 };
  }).sort((a, b) => b.total - a.total || b.wins - a.wins || b.bonus - a.bonus);
  rows.forEach((row, index) => {
    const previous = rows[index - 1];
    row.place = previous && previous.total === row.total && previous.wins === row.wins && previous.bonus === row.bonus
      ? previous.place : index + 1;
  });
  return rows;
}
