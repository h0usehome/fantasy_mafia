import { roleLabels } from './model.ts';
import type { Result } from './model.ts';

export const csvColumns = ['game', 'table', 'player', 'role', 'outcome', 'base', 'judge', 'lh', 'ci',
  'additional', 'penalty', 'pu', 'guess', 'discipline'] as const;

function csvRecords(input: string) {
  const source = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  const separator = source.split('\n', 1)[0].includes(';') ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let closed = false;
  for (let i = 0; i <= source.length; i++) {
    const char = source[i] ?? '\n';
    if (quoted && i < source.length) {
      if (char === '"' && source[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') { quoted = false; closed = true; }
      else field += char;
    } else if (quoted) {
      throw new Error('В CSV осталась незакрытая кавычка');
    } else if (char === separator || char === '\n') {
      row.push(field.trim());
      field = '';
      closed = false;
      if (char === '\n') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else if (char === '"' && !field && !closed) {
      quoted = true;
    } else if (closed || char === '"') {
      throw new Error('Проверьте кавычки в записи ' + (rows.length + 1));
    } else field += char;
  }
  return rows;
}

const normalize = (text: string) => text.toLocaleLowerCase('ru').trim();
function number(text: string, name: string) {
  if (!text) return 0;
  const value = text.replace(',', '.');
  if (!/^-?\d+(?:\.\d{1,4})?$/.test(value) || Math.abs(Number(value)) > 1000) {
    throw new Error('поле ' + name + ' должно содержать число до четырёх знаков после запятой');
  }
  return Number(value);
}
function outcome(value: string): Result['outcome'] {
  if (!value) return null;
  if (value === 'win' || value === 'loss') return value;
  throw new Error('используйте win, loss или пустое значение');
}

export function parseResultsCsv(input: string, players: { id: string; name: string }[], maxGame: number) {
  if (input.length > 800_000) throw new Error('Размер CSV должен быть до 800 КБ');
  const [header, ...records] = csvRecords(input);
  if (!header || new Set(header).size !== header.length || !['game', 'player', 'role', 'outcome', 'base'].every(name => header.includes(name))
    || header.some(name => !csvColumns.some(column => column === name))) throw new Error('Проверьте названия столбцов CSV');
  if (!records.length || records.length > 300) throw new Error('Импортируйте от 1 до 300 строк за раз');
  const rows: Result[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  records.forEach((record, index) => {
    try {
      if (record.length !== header.length) throw new Error('число полей отличается от заголовка');
      const item = Object.fromEntries(header.map((column, i) => [column, record[i]]));
      const game = number(item.game, 'game');
      const table = number(item.table || '1', 'table');
      if (!Number.isInteger(game) || game < 1 || game > maxGame || !Number.isInteger(table) || table < 1 || table > 30) throw new Error('неверный номер партии или стола');
      const choices = players.filter(player => player.id === item.player || normalize(player.name) === normalize(item.player));
      if (choices.length !== 1) throw new Error('укажите уникальный никнейм или UUID игрока из состава турнира');
      const playerId = choices[0].id;
      const key = game + '/' + playerId;
      if (seen.has(key)) throw new Error('игрок повторяется в той же партии');
      const role = Object.entries(roleLabels).find(([id, label]) => id === item.role || normalize(label) === normalize(item.role))?.[0];
      if (!role) throw new Error('неизвестная роль');
      const penalty = number(item.penalty, 'penalty');
      if (penalty < 0) throw new Error('штраф указывается положительным числом');
      const pu = normalize(item.pu ?? '');
      if (!['', '0', '1', 'true', 'false'].includes(pu)) throw new Error('для ПУ используйте 0 или 1');
      const recordOutcome = outcome(item.outcome);
      const guess = outcome(item.guess);
      const base = number(item.base, 'base');
      const judge = number(item.judge, 'judge');
      const lh = number(item.lh, 'lh');
      const ci = number(item.ci, 'ci');
      const additional = item.additional ? number(item.additional, 'additional') : Number((judge + lh + ci).toFixed(4));
      if (item.discipline?.length > 500) throw new Error('дисциплинарная отметка должна быть до 500 символов');
      rows.push({ game, table, playerId, role, outcome: recordOutcome, base, judge, lh, ci, additional, penalty,
        pu: pu === '1' || pu === 'true', guess, disciplinary: item.discipline ? [item.discipline] : [], events: {} });
      seen.add(key);
    } catch (error) { errors.push('Запись ' + (index + 1) + ': ' + (error as Error).message); }
  });
  return { rows, errors };
}
