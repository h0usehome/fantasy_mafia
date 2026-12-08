import { useState } from 'react';
import { api } from './api.ts';
import { fmt, SectionTitle } from './common.tsx';
import { roleLabels } from './model.ts';
import type { Admin, Result, Tournament } from './model.ts';
import { scoreValue, sourceScore } from './scoring.ts';
import { csvColumns, parseResultsCsv } from './results-csv.ts';
import type { Command } from '../server/game.ts';

type Props = { tournament: Tournament; data: Admin; save: (command: Command) => Promise<unknown>; busy: boolean };
type Preview = { lobby: string; teams: { place: number; name: string; total: number }[] }[];
const numberFields = [
  ['base', 'Победа'], ['judge', 'Ведущие'], ['lh', 'ЛХ'], ['ci', 'Ci'],
  ['additional', 'Доп. всего'], ['penalty', 'Штраф'],
] as const;

export function ResultsEditor({ tournament, data, save, busy }: Props) {
  const [game, setGame] = useState(1);
  const [table, setTable] = useState(1);
  const [edits, setEdits] = useState<Record<string, Result>>({});
  const [batch, setBatch] = useState<number[]>([]);
  const [csv, setCsv] = useState('');
  const [imported, setImported] = useState<Result[]>([]);
  const [csvErrors, setCsvErrors] = useState<string[]>([]);
  const [preview, setPreview] = useState<Preview>();
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState('');
  const locked = busy || processing;

  const results = data.resultDrafts[tournament.id] ?? [];
  const published = new Set((data.published[tournament.id] ?? []).map(row => row.game));
  const saved = new Map(results.filter(row => row.game === game && (row.table ?? 1) === table).map(row => [row.playerId, row]));
  const players = tournament.roster.flatMap(entry => (entry.scoreIds ?? [entry.playerId]).map(playerId => ({
    id: playerId,
    name: data.players.find(player => player.id === playerId)?.nickname ?? playerId,
  })));
  const rows = players.map(({ id }) => edits[id] ?? saved.get(id) ?? {
    game, table, playerId: id, role: '', outcome: null, base: 0, judge: 0, lh: 0, ci: 0, additional: 0, penalty: 0, events: {},
  });
  function edit(row: Result, patch: Partial<Result>) {
    setPreview(undefined);
    setEdits(previous => ({ ...previous, [row.playerId]: { ...row, ...patch } }));
  }
  async function run(task: () => Promise<unknown>) {
    setProcessing(true);
    setError('');
    try { await task(); }
    catch (error) { setError((error as Error).message); }
    finally { setProcessing(false); }
  }
  function checkCsv() {
    setImported([]);
    setCsvErrors([]);
    try {
      const result = parseResultsCsv(csv, players, tournament.games);
      setCsvErrors(result.errors);
      setImported(result.rows);
    } catch (error) { setCsvErrors([(error as Error).message]); }
  }
  function publish(final: boolean) {
    const games = final ? Array.from({ length: tournament.games }, (_, index) => index + 1) : batch;
    void run(async () => {
      await save({ type: 'publish', tournamentId: tournament.id, games, final });
      setBatch([]);
    });
  }

  return <>
    <div className="panel manage">
      <SectionTitle title="Черновик результатов" detail="Дополнительные баллы включают ведущих, ЛХ и Ci. Штраф уменьшает итог один раз." />
      <div className="form-row">
        <label className="field"><span>Партия</span><select value={game} disabled={locked} onChange={event => {
          setGame(Number(event.target.value)); setEdits({}); setPreview(undefined);
        }}>{Array.from({ length: tournament.games }, (_, i) => <option key={i}>{i + 1}</option>)}</select></label>
        <label className="field"><span>Стол</span><input type="number" min="1" max="30" value={table} disabled={locked} onChange={event => {
          setTable(Number(event.target.value)); setEdits({}); setPreview(undefined);
        }} /></label>
      </div>
      <form className="form" onSubmit={event => {
        event.preventDefault();
        void run(async () => {
          await save({ type: 'saveResults', tournamentId: tournament.id, rows: Object.values(edits) as Extract<Command, { type: 'saveResults' }>['rows'] });
          setEdits({});
        });
      }}>
        <div className="result-grid" role="region" aria-label="Таблица результатов партии" tabIndex={0}>
          <table>
            <thead><tr><th scope="col">Игрок</th><th scope="col">Роль</th><th scope="col">Исход</th>
              {numberFields.map(([key, label]) => <th scope="col" key={key}>{label}</th>)}
              <th scope="col">ПУ</th><th scope="col">Угадайка</th><th scope="col">Дисциплина</th><th scope="col">Исходные очки</th>
            </tr></thead>
            <tbody>{rows.map((row, index) => {
              const { name } = players[index];
              return <tr key={row.playerId} className={edits[row.playerId] ? 'edited' : ''}>
                <th scope="row">{name}</th>
                <td><select aria-label={name + ': роль'} value={row.role} required={Boolean(edits[row.playerId])} onChange={event => edit(row, { role: event.target.value })}>
                  <option value="">—</option>{Object.entries(roleLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select></td>
                <td><select aria-label={name + ': исход'} value={row.outcome ?? ''} onChange={event => {
                  const outcome = event.target.value as Result['outcome'] || null;
                  const defaults = tournament.scoringDefaults;
                  edit(row, { outcome, ...(!saved.has(row.playerId) && defaults && outcome ? { base: defaults[outcome] } : {}) });
                }}>
                  <option value="">—</option><option value="win">Победа</option><option value="loss">Поражение</option>
                </select></td>
                {numberFields.map(([key, label]) => <td key={key}><input type="number" step="0.0001" min={key === 'penalty' ? 0 : -1000} max="1000"
                  aria-label={name + ': ' + label} value={row[key] ?? ''} onChange={event => {
                    const value = Number(event.target.value);
                    const patch: Partial<Result> = { [key]: value };
                    if (key === 'judge' || key === 'lh' || key === 'ci') patch.additional = Number(((row.additional ?? 0) + value - (row[key] ?? 0)).toFixed(4));
                    edit(row, patch);
                  }} /></td>)}
                <td><input type="checkbox" aria-label={name + ': ПУ'} checked={row.pu ?? false} onChange={event => edit(row, { pu: event.target.checked })} /></td>
                <td><select aria-label={name + ': угадайка'} value={row.guess ?? ''} onChange={event => edit(row, { guess: event.target.value as Result['guess'] || null })}>
                  <option value="">—</option><option value="win">Победа</option><option value="loss">Поражение</option></select></td>
                <td><input aria-label={name + ': дисциплина'} value={row.disciplinary?.map(item => typeof item === 'string' ? item :
                  String((item as { kind?: string }).kind ?? '')).join(', ') ?? ''} maxLength={500}
                  onChange={event => edit(row, { disciplinary: event.target.value ? [event.target.value] : [] })} /></td>
                <td>{row.role ? fmt(scoreValue(sourceScore(row))) : '—'}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <div className="button-row">
          <button className="secondary" type="button" disabled={locked} onClick={() => void run(async () => {
            const response = await api<Preview>('admin/preview', { tournamentId: tournament.id,
              games: batch.length ? batch : [game], rows: Object.values(edits) });
            setPreview(response);
          })}>Предварительный расчёт</button>
          <button className="primary" disabled={locked || !Object.keys(edits).length}>Сохранить черновик</button>
        </div>
        {preview && <div>{preview.length ? preview.map(lobby => <details key={lobby.lobby} open><summary>{lobby.lobby}</summary>
          <ol>{lobby.teams.map(team => <li key={team.name} value={team.place}>{team.name} · {fmt(team.total)} б.</li>)}</ol></details>)
          : <p className="muted">Расчёт команд появится после драфта. Исходные очки доступны в таблице выше.</p>}</div>}
      </form>
    </div>
    <details className="panel manage"><summary>Импорт CSV</summary>
      <div className="form"><p className="muted">Столбцы: <code>{csvColumns.join(', ')}</code>. Укажите UUID или никнейм игрока. Для исхода и угадайки используйте win, loss или пустое поле.</p>
        <input type="file" accept=".csv,text/csv,text/plain" aria-label="Файл CSV" onChange={event => {
          const file = event.target.files?.[0];
          if (!file) return;
          setImported([]); setCsvErrors([]);
          if (file.size > 800_000) { setCsvErrors(['Размер CSV должен быть до 800 КБ']); return; }
          void file.text().then(setCsv).catch(() => setCsvErrors(['Не удалось прочитать CSV']));
        }} />
        <label className="field"><span>Содержимое CSV</span><textarea value={csv} maxLength={800_000} onChange={event => {
          setCsv(event.target.value); setImported([]); setCsvErrors([]);
        }} /></label>
        <div className="button-row"><button className="secondary" disabled={locked || !csv.trim()} onClick={checkCsv}>Проверить и показать</button>
          <button className="primary" disabled={locked || !imported.length || csvErrors.length > 0} onClick={() => void run(async () => {
            await save({ type: 'saveResults', tournamentId: tournament.id, rows: imported as Extract<Command, { type: 'saveResults' }>['rows'] });
            setImported([]); setCsv(''); setEdits({});
          })}>Сохранить импорт</button></div>
        {!!csvErrors.length && <ul className="error" role="alert">{csvErrors.map(message => <li key={message}>{message}</li>)}</ul>}
        {!!imported.length && <><p>{imported.length} строк к сохранению</p><div className="result-grid"><table><thead><tr>
          <th>Партия</th><th>Стол</th><th>Игрок</th><th>Роль</th><th>Исходные очки</th>
          </tr></thead><tbody>{imported.map(row => <tr key={[row.game, row.table, row.playerId].join('/')}>
            <td>{row.game}</td><td>{row.table}</td><td>{players.find(player => player.id === row.playerId)?.name}</td>
            <td>{roleLabels[row.role]}</td><td>{fmt(scoreValue(sourceScore(row)))}</td>
          </tr>)}</tbody></table></div></>}
      </div>
    </details>
    <section className="panel manage"><SectionTitle title="Публикация результатов" detail="Опубликованные версии сохраняются. Исправления появятся в следующей версии." />
      {!!Object.keys(edits).length && <p className="muted">Перед публикацией сохраните правки в таблице.</p>}
      <div className="publication-games">{Array.from({ length: tournament.games }, (_, index) => index + 1).map(number => {
        const available = results.some(row => row.game === number);
        return <label className="check" key={number}><input type="checkbox" checked={batch.includes(number)} disabled={!available || locked}
          onChange={event => setBatch(event.target.checked ? [...batch, number] : batch.filter(x => x !== number))} />
          Партия {number}{published.has(number) ? ' · открыта' : ''}</label>;
      })}</div>
      <div className="button-row">
        <button className="secondary" disabled={locked || !batch.length || !!Object.keys(edits).length} onClick={() => publish(false)}>Опубликовать выбранные</button>
        <button className="primary" disabled={locked || !!Object.keys(edits).length || new Set(results.map(row => row.game)).size !== tournament.games}
          onClick={() => publish(true)}>Опубликовать итоги</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  </>;
}
