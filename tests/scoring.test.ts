import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateStandings } from '../src/model.ts';
import type { Ability, Lobby, Result, Tournament } from '../src/model.ts';
import { scoreValue, skillEffect, sourceScore } from '../src/scoring.ts';
import { parseResultsCsv } from '../src/results-csv.ts';
import { demoState, newLobby } from '../server/state.ts';

const ability: Ability = { id: '1', name: 'Проверка', description: '', image: '', bonus: 0, key: '', condition: 'any', multiplier: 1, limit: 0 };
const base: Result = { game: 1, playerId: 'p1', role: 'civilian', outcome: 'win', events: {},
  base: 0.1, judge: 2, lh: 1, ci: 3, additional: 6.0001, penalty: 0.0001 };
test('исходные очки, независимые коэффициенты и результат без исхода', () => {
  assert.equal(scoreValue(sourceScore(base)), 6.1);
  const fixed: Ability = { ...ability, effect: { type: 'fixed_bonus', amount: 0.3001, win: true } };
  const multiplier: Ability = { ...ability, effect: { type: 'positive_metric_multiplier', amount: 0.1234, metric: 'base_points' } };
  assert.equal(scoreValue(skillEffect(fixed, base) + skillEffect(multiplier, base)), 0.31244);
  assert.equal(skillEffect(fixed, { ...base, outcome: null }), 0n);
  assert.equal(skillEffect({ ...fixed, effect: { type: 'fixed_bonus', amount: 1, win: false } }, { ...base, outcome: null }), 0n);
  assert.equal(skillEffect(multiplier, { ...base, base: -10 }), 0n);
});

test('равенство даёт одинаковое место даже при разном числе побед', () => {
  const tournament: Tournament = demoState().tournaments['night-cup'];
  const lobby: Lobby = { ...newLobby('l1', tournament.id, 'Рейтинг', 3, 'exclusive', 'test'),
    members: ['a', 'b', 'c'], picks: ['a', 'b', 'c'].map((userId, index) => ({
      userId, itemId: 'p' + (index + 1), requestId: userId, time: '', turn: index,
    })) };
  const scores = calculateStandings(tournament, lobby, [
    base, { ...base, playerId: 'p2', outcome: 'loss', base: 0.3, additional: 5.8, penalty: 0 },
  ], []);
  assert.deepEqual(scores.map(score => [score.place, score.total, score.wins]), [[1, 6.1, 1], [1, 6.1, 0], [3, 0, 0]]);
  assert.equal(scores.at(-1)?.players[0].lines.length, 0);
});

test('CSV с кавычками и десятичной запятой, ошибки строк и запрет дублей', () => {
  const players = [{ id: 'p1', name: 'Левша' }, { id: 'p2', name: 'Alice' }];
  const header = 'game;player;role;outcome;base;judge;lh;ci;pu;guess;discipline';
  const ok = parseResultsCsv(header + '\n1;Левша;Мирный;win;2;1,7;0,3;0;1;loss;"Фол; предупреждение"', players, 14);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.rows[0].additional, 2);
  assert.deepEqual(ok.rows[0].disciplinary, ['Фол; предупреждение']);
  const checked = parseResultsCsv(header + '\n1;Alice;sheriff;;2;0;0;0;0;;\n1;Alice;sheriff;win;2;0;0;0;0;;\n19;Alice;xxx;win;x;0;0;0;0;;', players, 14);
  assert.equal(checked.rows[0].outcome, null);
  assert.equal(checked.errors.length, 2);
});
