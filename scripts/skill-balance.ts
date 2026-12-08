import assert from 'node:assert/strict';
import { postgresStore } from '../server/store.ts';
import { scoreValue, skillEffect, sourceScore } from '../src/scoring.ts';

const tournamentId = 'f0000000-0000-4000-8000-000000000001';
const expected: Record<string, number> = { Левша: 66.75, Alice: 59.75, Флэш: 59, Джейн: 57.5, Юрия: 56.75,
  Cristo: 55.75, Никнейм: 55.25, Мираж: 53, Свич: 52.75, Светлячок: 44.25 };
const url = process.env.DATABASE_URL;
if (!url) throw new Error('Укажите DATABASE_URL для тестовой базы');
const store = await postgresStore(url);
try {
  const state = await store.read();
  const tournament = state.tournaments[tournamentId];
  assert.ok(tournament?.test, 'Нет импортированного тестового турнира');
  const results = state.results[tournamentId];
  assert.equal(results.length, 140);
  const sets = tournament.skillSetIds?.map(id => state.skillSets?.[id]) ?? [];
  const set = sets.find(item => item?.name === '[TEST] MafiaFantasy — 20 способностей');
  assert.equal(set?.items.length, 20);
  const players = tournament.roster.map(entry => ({ ...state.players[entry.playerId],
    games: results.filter(row => row.playerId === entry.playerId) }));
  assert.equal(players.length, 10);
  for (const player of players) {
    assert.equal(player.games.length, 14);
    const total = player.games.reduce((sum, row) => sum + sourceScore(row), 0n);
    assert.equal(scoreValue(total), expected[player.nickname], player.nickname);
  }
  console.log('Проверены 140 результатов, исходные суммы всех 10 игроков совпали. Рассчитаны 2 800 комбинаций.\n');
  console.log('| Способность | Среднее за турнир | Мин. | Макс. | Срабатывания | Макс. у игроков | 0 срабатываний |');
  console.log('|---|---:|---:|---:|---:|---|---|');
  const format = (value: number) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 }).format(value);
  const abilities = set.items.map(item => state.abilities[item.abilityId]).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  for (const ability of abilities) {
    const totals = players.map(player => {
      const units = player.games.map(result => skillEffect(ability, result));
      return { name: player.nickname, points: scoreValue(units.reduce((sum, value) => sum + value, 0n)),
        count: units.filter(value => value !== 0n).length };
    });
    const average = totals.reduce((sum, player) => sum + player.points, 0) / players.length;
    const min = Math.min(...totals.map(player => player.points));
    const max = Math.max(...totals.map(player => player.points));
    const triggers = totals.reduce((sum, player) => sum + player.count, 0);
    const leaders = totals.filter(player => player.points === max).map(player => player.name).join(', ');
    const zero = totals.filter(player => !player.count).map(player => player.name).join(', ');
    console.log('| ' + [ability.name, format(average), format(min), format(max), triggers, max ? leaders : '—', zero || '—'].join(' | ') + ' |');
  }
} finally { await store.close(); }
