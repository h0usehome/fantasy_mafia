import { useState } from 'react';
import { api } from './api.ts';
import { fmt, SectionTitle } from './common.tsx';
import { roleLabels } from './model.ts';
import type { Admin, Tournament } from './model.ts';
import { scoreValue, sourceScore } from './scoring.ts';
import type { Command, planImport } from '../server/game.ts';

type Props = { tournament: Tournament; data: Admin; save: (command: Command) => Promise<unknown>;
  refresh: () => Promise<unknown>; busy: boolean };
type Preview = Omit<ReturnType<typeof planImport>, 'base' | 'rows'> & { proof: string };

export function ResultsEditor({ tournament, data, save, refresh, busy }: Props) {
  const [game, setGame] = useState(1);
  const [source, setSource] = useState({ file: '', csv: '' });
  const [aliases, setAliases] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<Preview>();
  const [allowMissing, setAllowMissing] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const last = data.imports?.[tournament.id]?.at(-1);
  const history = data.publicationHistory?.filter(item => item.tournamentId === tournament.id).toReversed() ?? [];
  const rows = data.resultDrafts[tournament.id] ?? [];
  const games = [...new Set(rows.map(row => row.game))].sort((a, b) => a - b);
  const players = new Map(data.players.map(player => [player.id, player.nickname]));
  const roster = new Set(tournament.roster.flatMap(entry => entry.scoreIds ?? [entry.playerId]));
  const payload = { ...source, aliases, tournamentId: tournament.id };
  const locked = busy || processing;
  const requiresConsent = Boolean(preview?.warnings.length || preview?.counts.removed);
  const time = (value: string) => new Date(value).toLocaleString('ru-RU');

  async function run(task: () => Promise<unknown>) {
    setProcessing(true); setError(''); setMessage('');
    try { await task(); }
    catch (error) { setError((error as Error).message); }
    finally { setProcessing(false); }
  }

  return <>
    <section className="panel manage">
      <SectionTitle title="Загрузка результатов" detail="Загрузите экспорт турнирной таблицы со всеми сыгранными партиями." />
      <p>{last ? `${last.file} · ${time(last.time)} · партий ${last.games}` : 'CSV ещё не загружен'}</p>
      <input type="file" accept=".csv,text/csv,text/plain" aria-label="Файл CSV" disabled={locked} onChange={event => {
        const file = event.currentTarget.files?.[0];
        if (!file) return;
        void run(async () => {
          setPreview(undefined); setAliases({}); setSource({ file: '', csv: '' });
          if (file.size > 1_800_000) throw new Error('Размер CSV должен быть до 1,8 МБ');
          setSource({ file: file.name, csv: await file.text() });
        });
      }} />
      <div className="button-row">
        <button className="secondary" disabled={locked || !source.csv} onClick={() => void run(async () => {
          setAllowMissing(false); setPreview(undefined);
          setPreview(await api<Preview>('admin/import/preview', payload));
        })}>Проверить CSV</button>
      </div>
      {preview && <div className="form">
        <strong>{source.file} · игроков {preview.players} · партий {preview.games}</strong>
        <p>Новых {preview.counts.added} · изменено {preview.counts.changed} · без изменений {preview.counts.unchanged} · исчезло {preview.counts.removed}</p>
        {!!preview.errors.length && <ul className="error">{preview.errors.map(error => <li key={error}>{error}</li>)}</ul>}
        {preview.unknown.map(name => <label className="field" key={name}><span>Кому соответствует «{name}»?</span>
          <select disabled={locked} value={aliases[name] ?? ''} onChange={event => {
            const value = event.currentTarget.value;
            setAliases(previous => {
              const next = { ...previous };
              if (value) next[name] = value;
              else delete next[name];
              return next;
            });
          }}>
            <option value="">Выберите игрока</option>{[...roster].map(id => <option value={id} key={id}>{players.get(id)}</option>)}
          </select></label>)}
        {!!preview.warnings.length && <ul>{preview.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>}
        {!!preview.totals.length && <details><summary>Изменения очков игроков</summary>
          <ul>{preview.totals.map((item, i) => <li key={i}>{item.name} · {fmt(item.before)} → {fmt(item.after)}</li>)}</ul>
        </details>}
        {preview.teams.map((team, i) => <details key={i}><summary>{team.lobby}</summary>
          <ol>{team.scores.map((score, j) => <li value={score.place} key={j}>{score.name} · {fmt(score.total)} б.</li>)}</ol>
        </details>)}
        {requiresConsent && <label className="check"><input type="checkbox" checked={allowMissing}
          onChange={event => setAllowMissing(event.currentTarget.checked)} />Подтверждаю обновление при неполных данных. Исчезнувшие строки будут удалены из текущего снимка.</label>}
        <button className="primary" disabled={locked || !!preview.errors.length || requiresConsent && !allowMissing}
          onClick={() => void run(async () => {
            await api('admin/import/confirm', { ...payload, proof: preview.proof, allowMissing, final: false });
            setPreview(undefined); await refresh();
            setMessage(tournament.status === 'completed' ? 'Импорт подтверждён. Итоги обновлены при наличии изменений.' : 'Импорт подтверждён');
          })}>{tournament.status === 'completed' ? 'Подтвердить и обновить итоги' : 'Подтвердить импорт'}</button>
      </div>}
      {error && <p className="error" role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </section>
    <section className="panel manage">
      <SectionTitle title="Публикация" detail={history.length ? `Версия ${history[0].version} · партий в текущем снимке ${games.length}` : 'Публикаций пока нет'} />
      {tournament.status !== 'completed' && <div className="button-row">
        <button className="secondary" disabled={locked || !rows.length} onClick={() => void run(
          () => save({ type: 'publish', tournamentId: tournament.id, final: false }))}>Опубликовать промежуточные</button>
        <button className="primary" disabled={locked || games.length !== tournament.games} onClick={() => void run(
          () => save({ type: 'publish', tournamentId: tournament.id, final: true }))}>Опубликовать итоговые</button>
      </div>}
      {!!history.length && <details><summary>История публикаций</summary><ul>{history.map(item =>
        <li key={item.id}>Версия {item.version} · {item.final ? 'итоговая' : 'промежуточная'} · {time(item.time)}</li>)}</ul></details>}
    </section>
    {!!rows.length && <details className="panel manage"><summary>Просмотр исходных результатов</summary>
      <label className="field"><span>Партия</span><select value={game} onChange={event => setGame(Number(event.currentTarget.value))}>
        {games.map(number => <option key={number}>{number}</option>)}
      </select></label>
      <div className="result-grid"><table><thead><tr><th>Игрок</th><th>Стол</th><th>Роль</th><th>Баллы</th></tr></thead><tbody>
        {rows.filter(row => row.game === game).map(row => <tr key={row.playerId}><td>{players.get(row.playerId)}</td>
          <td>{row.table}</td><td>{roleLabels[row.role]}</td><td>{fmt(scoreValue(sourceScore(row)))}</td></tr>)}
      </tbody></table></div>
    </details>}
    {tournament.status !== 'completed' && <details className="panel manage"><summary>Замена игрока</summary>
      <form className="form" onSubmit={event => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        void run(() => save({ type: 'replace', tournamentId: tournament.id, outgoing: String(values.get('outgoing')),
          incoming: String(values.get('incoming')), fromGame: Number(values.get('game')) }));
      }}>
        <label className="field"><span>Выбывает</span><select name="outgoing" required>{tournament.roster.map(entry =>
          <option key={entry.playerId} value={entry.playerId}>{players.get(entry.playerId)}</option>)}</select></label>
        <label className="field"><span>Вступает</span><select name="incoming" required>{data.players.filter(player => player.active !== false && !roster.has(player.id)).map(player =>
          <option key={player.id} value={player.id}>{player.nickname}</option>)}</select></label>
        <label className="field"><span>Первая партия нового игрока</span><input name="game" type="number" min="1" max={tournament.games} required /></label>
        <button className="secondary" disabled={locked}>Заменить игрока</button>
      </form>
    </details>}
  </>;
}
