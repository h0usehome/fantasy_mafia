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
  if (input.length > 1_800_000) throw new Error('Размер CSV должен быть до 1,8 МБ');
  const sports = sportsRows(input);
  const [header, ...records] = sports ? [[...csvColumns], ...sports.records] : csvRecords(input);
  if (!header || new Set(header).size !== header.length || !['game', 'player', 'role', 'outcome', 'base'].every(name => header.includes(name))
    || header.some(name => !csvColumns.some(column => column === name))) throw new Error('Проверьте названия столбцов CSV');
  if (!records.length || records.length > 15000) throw new Error('Импортируйте от 1 до 15 000 строк за раз');
  const rows: Result[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  const unknown = new Set<string>();
  records.forEach((record, index) => {
    try {
      if (record.length !== header.length) throw new Error('число полей отличается от заголовка');
      const item = Object.fromEntries(header.map((column, i) => [column, record[i]]));
      const game = number(item.game, 'game');
      const table = number(item.table || '1', 'table');
      if (!Number.isInteger(game) || game < 1 || game > maxGame || !Number.isInteger(table) || table < 1 || table > 30) throw new Error('неверный номер партии или стола');
      const choices = [...new Set(players.filter(player => player.id === item.player || normalize(player.name) === normalize(item.player)).map(player => player.id))];
      if (choices.length !== 1) {
        if (item.player) unknown.add(item.player);
        throw new Error('сопоставьте игрока «' + item.player + '» с составом турнира');
      }
      const [playerId] = choices;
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
        pu: pu === '1' || pu === 'true', guess, disciplinary: sports?.discipline.get(game + '/' + normalize(item.player)) ?? (item.discipline ? [item.discipline] : []), events: {} });
      seen.add(key);
    } catch (error) { errors.push('Запись ' + (index + 1) + ': ' + (error as Error).message); }
  });
  return { rows, errors, unknown: [...unknown] };
}

/** Google Sheets export used by the "5 Элемент" tournament. */
function sportsRows(input: string) {
  const sheet = csvRecords(input);
  const start = sheet.findIndex(row => row.includes('Игровой ник') && row.some(cell => /^Игра \d+$/.test(cell)));
  if (start < 0) return;
  const head = sheet[start], fields = sheet[start + 1];
  if (!fields) throw new Error('Нет второго ряда заголовков игр');
  const nick = head.indexOf('Игровой ник'), total = head.indexOf('Сумма баллов');
  const games = head.flatMap((cell, column) => /^Игра \d+$/.test(cell) ? [{ game: Number(cell.slice(5)), column }] : []);
  const required = ['Роль', 'Баллы за победу', 'Баллы от ведущих', 'Инфо', 'ЛХ', 'Ci'];
  const blocks = games.map(({ game, column }, index) => {
    const labels = fields.slice(column, games[index + 1]?.column ?? column + required.length + 2).map(normalize);
    if (!required.every(label => labels.includes(normalize(label)))) throw new Error('Неполные заголовки партии ' + game);
    return { game, field: (label: string) => {
      const index = labels.indexOf(normalize(label));
      return index < 0 ? -1 : column + index;
    } };
  });
  const records: string[][] = [];
  const discipline = new Map<string, {kind:string; points:number|null}[]>();
  const notes = sheet.findIndex((row, index) => index > start && normalize(row[0]) === 'игра' && normalize(row[2] ?? '') === 'вид штрафа');
  if (notes >= 0) for (const row of sheet.slice(notes + 1)) {
    if (!row[0]) continue;
    if (!/^\d+$/.test(row[0]) || !row[1] || !row[2]) throw new Error('Неверная строка дисциплинарного блока');
    const key = row[0] + '/' + normalize(row[1]);
    const events = discipline.get(key) ?? [];
    events.push({ kind: row[2], points: row[3] ? number(row[3], 'штрафной балл') : null });
    discipline.set(key, events);
  }
  for (const row of sheet.slice(start + 2, notes < 0 ? sheet.length : notes)) {
    if (!row[nick]) continue;
    const player = row[nick];
    let sum = 0, played = 0;
    for (const {game, field} of blocks) {
      const read = (label: string) => row[field(label)] ?? '';
      const role = read('Роль'), win = read('Баллы за победу'), judge = read('Баллы от ведущих');
      const lh = read('ЛХ'), ci = read('Ci'), info = normalize(read('Инфо'));
      if (![role, win, judge, lh, ci, info].some(Boolean)) continue;
      if (!role) throw new Error('У ' + player + ' отсутствует роль в партии ' + game);
      const base = number(win, 'баллы за победу');
      const bonus = number(judge, 'баллы ведущих') + number(lh, 'ЛХ') + number(ci, 'Ci');
      sum += Math.round((base + bonus)*10000); played++;
      records.push([String(game), read('Стол') || read('Номер стола') || '1', player, role, base > 0 ? 'win' : 'loss',
        win, judge, lh, ci, bonus.toFixed(4), '', /(^|\W)пу($|\W)/iu.test(info) ? '1' : '',
        info.includes('у/победа') ? 'win' : info.includes('у/проигрыш') ? 'loss' : '', '']);
    }
    if (played && total >= 0 && row[total] && sum !== Math.round(number(row[total], 'сумма баллов')*10000)) {
      throw new Error('Сводные очки не совпали для игрока ' + player);
    }
  }
  const taken = new Set(records.map(row => row[0] + '/' + normalize(row[2])));
  for (const key of discipline.keys()) if (!taken.has(key)) throw new Error('Дисциплинарное событие без результата партии: ' + key);
  return { records, discipline };
}
