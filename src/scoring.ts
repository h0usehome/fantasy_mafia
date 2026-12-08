import type { Entry, Ability, Adjustment, Lobby, Metric, Result, Standing, Tournament } from './model.ts';

// Inputs in PostgreSQL have four fractional digits. A product of two inputs
// has at most eight. All additions, multiplications, and rank comparisons use integers.
const inputScale = 10_000n;
const scoreScale = inputScale * inputScale;
function input(value: number | undefined): bigint {
  return BigInt((value ?? 0).toFixed(4).replace('.', ''));
}
const numeric = (units: bigint) => Number(units) / Number(scoreScale);
const score = (value: number | undefined) => input(value) * inputScale;
export function sourceScore(result: Result) {
  return score(result.base) + score(result.additional ?? result.judge) - score(result.penalty);
}
function metric(result: Result, key: Metric) {
  return { base_points: result.base, judge_points: result.judge, lh_points: result.lh, ci_points: result.ci }[key];
}
export function skillEffect(ability: Ability, result: Result): bigint {
  const effect = ability.effect;
  if (!effect) {
    const eligible = ability.condition === 'any' || ability.condition === result.outcome
      || (ability.condition === 'role' && ability.key === result.role)
      || (ability.condition === 'event' && Number(result.events[ability.key]) > 0);
    return eligible ? score(ability.bonus) + input(Math.max(0, result.base + result.judge)) * (input(ability.multiplier) - inputScale) : 0n;
  }
  if (effect.roles && !effect.roles.some(role => role === result.role)) return 0n;
  if (effect.win !== undefined && result.outcome !== (effect.win ? 'win' : 'loss')) return 0n;
  if (effect.minJudge !== undefined && (result.judge == null || input(result.judge) < input(effect.minJudge))) return 0n;
  if (effect.guess && result.guess !== effect.guess) return 0n;
  if (effect.pu !== undefined && Boolean(result.pu) !== effect.pu) return 0n;
  if (effect.type === 'fixed_bonus') return score(effect.amount);
  if (!effect.metric) return 0n;
  return input(Math.max(0, metric(result, effect.metric) ?? 0)) * input(effect.amount);
}
export const scoreValue = numeric;

export function playerAtGame(entry: Entry, game: number) {
  return entry.replacements?.findLast(item=>item.fromGame<=game)?.id ?? entry.scoreIds?.[0] ?? entry.playerId;
}

export function calculateStandings(tournament: Tournament, lobby: Lobby, results: Result[], adjustments: Adjustment[]): Standing[] {
  const abilities = new Map((lobby.slots ?? tournament.abilities).map(ability => [ability.id, ability]));
  const entries = new Map(tournament.roster.map(entry => [entry.scoreIds?.[0] ?? entry.playerId, entry]));
  const ordered = [...results].sort((a, b) => a.game - b.game || (a.table ?? 1) - (b.table ?? 1));
  const byPlayer = new Map<string, Result[]>();
  for (const result of ordered) {
    const games = byPlayer.get(result.playerId) ?? [];
    games.push(result);
    byPlayer.set(result.playerId, games);
  }
  const ranked = lobby.members.map(userId => {
    let wins = 0;
    let teamBase = 0n;
    let teamBonus = 0n;
    const players = lobby.picks.filter(pick => pick.userId === userId).map(({ itemId: slot }) => {
      const entry = entries.get(slot);
      const eligible = (entry?.scoreIds ?? [slot]).flatMap(id => byPlayer.get(id) ?? []);
      const perGame = new Map(eligible.sort((a, b) => a.game - b.game || (a.table ?? 1) - (b.table ?? 1))
        .filter(result => !entry?.replacements?.length || playerAtGame(entry, result.game) === result.playerId)
        .map(result => [result.game, result]));
      const times = new Map<string, number>();
      let playerBase = 0n;
      let playerBonus = 0n;
      const lines = [...perGame.values()].map(result => {
        let roundBonus = 0n;
        const bonuses = (lobby.assignments[userId]?.[slot] ?? []).flatMap(id => {
          const ability = abilities.get(id);
          if (!ability) return [];
          const used = times.get(id) ?? 0;
          if (ability.limit > 0 && used >= ability.limit) return [];
          const units = skillEffect(ability, result);
          if (!units) return [];
          times.set(id, used + 1);
          roundBonus += units;
          return [{ name: ability.name, points: numeric(units) }];
        });
        const source = sourceScore(result);
        playerBase += source;
        playerBonus += roundBonus;
        wins += Number(result.outcome === 'win');
        return { game: result.game, base: result.base, judge: result.judge, wins: Number(result.outcome === 'win'),
          source: numeric(source), additional: result.additional, penalty: result.penalty, bonus: numeric(roundBonus), bonuses };
      });
      teamBase += playerBase;
      teamBonus += playerBonus;
      return { slot, lines, base: numeric(playerBase), bonus: numeric(playerBonus), total: numeric(playerBase + playerBonus) };
    });
    const manual = adjustments.filter(item => item.lobbyId === lobby.id && item.userId === userId);
    const total = teamBase + teamBonus + manual.reduce((sum, item) => sum + score(item.points), 0n);
    return { exact: total, row: { userId, players, wins, place: 0, adjustments: manual,
      base: numeric(teamBase), total: numeric(total), bonus: numeric(teamBonus) } };
  }).sort((a, b) => a.exact === b.exact ? 0 : a.exact > b.exact ? -1 : 1);
  return ranked.map(({ exact, row }, index) => {
    const previous = ranked[index - 1];
    row.place = previous && previous.exact === exact ? previous.row.place : index + 1;
    return row;
  });
}
