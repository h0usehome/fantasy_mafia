import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Check, ClipboardList, ImagePlus, LibraryBig, Plus, Search, Swords, Trophy, UserRound, Users, X, Zap } from 'lucide-react';
import { api, imageSrc, uploadImage } from './api.ts';
import { Empty, Modal, SectionTitle } from './common.tsx';
import { bonusModes, formats, roleLabels, stages } from './model.ts';
import type { Ability, Admin, Entry, Home, LobbyView, Mode, Player, Result, Tournament, AbilityEffect } from './model.ts';
import { ResultsEditor } from './results-editor.tsx';
import type { Command } from '../server/game.ts';

type Mutation = (command: Command) => Promise<{ id?: string }>;
type Panel = 'tournaments' | 'lobbies' | 'players' | 'abilities' | 'users' | 'results' | 'audit';
const links = [
  ['tournaments', 'Турниры', Trophy], ['lobbies', 'Лобби', Swords], ['players', 'База игроков', Users],
  ['abilities', 'Способности', Zap], ['users', 'Пользователи', UserRound], ['results', 'Результаты', ClipboardList], ['audit', 'Журнал', LibraryBig],
] as const;
const actions: Record<string, string> = { savePlayer: 'Игрок сохранён', saveAbility: 'Способность сохранена',
  saveTournament: 'Турнир сохранён', createLobby: 'Лобби создано', member: 'Участники изменены', start: 'Драфт запущен',
  pause: 'Драфт приостановлен', resume: 'Драфт продолжен', undo: 'Пик отменён', reopen: 'Составы открыты',
  begin: 'Турнир запущен', complete: 'Лобби завершено', saveResults: 'Результаты сохранены', publish: 'Результаты опубликованы',
  adjust: 'Баллы скорректированы', replace: 'Игрок заменён', leave: 'Участник вышел из лобби', autoStart: 'Драфт начался по готовности', deleteTournament: 'Турнир удалён', restoreTournament: 'Турнир восстановлен',
  deleteLobby: 'Лобби удалено', restoreLobby: 'Лобби восстановлено', archiveTournament: 'Турнир архивирован' };

function text(data: FormData, key: string) { return String(data.get(key) ?? ''); }
function ImageInput({ label, value, change }: { label: string; value: string; change: (value: string) => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function upload(file: File) {
    setError(''); setBusy(true);
    try { change(await uploadImage(file)); } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  return <div className="image-control">{value && <img src={imageSrc(value)} alt="" />}
    <label className="secondary image-label"><ImagePlus size={16} />{busy ? 'Загрузка…' : label}
      <input disabled={busy} type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
        const file = event.target.files?.[0]; if (file) void upload(file);
      }} /></label>
    {value && <button type="button" aria-label="Очистить изображение" className="icon-button" onClick={() => change('')}><X size={15} /></button>}
    {error && <small className="error">{error}</small>}</div>;
}
function Field({ title, children }: { title: string; children: ReactNode }) { return <label className="field"><span>{title}</span>{children}</label>; }
function ErrorText({ message }: { message: string }) { return message ? <p className="error" role="alert">{message}</p> : null; }

export function AdminPanel({ home, data, refresh, mutate, openRoom }: {
  home: Home; data?: Admin; refresh: () => Promise<void>; mutate: Mutation; openRoom: (id: string) => void;
}) {
  const [panel, setPanel] = useState<Panel>('tournaments');
  const [catalogTab, setCatalogTab] = useState<'library' | 'sets'>('library');
  const [editor, setEditor] = useState<{ type: 'tournament' | 'player' | 'ability' | 'lobby'; id?: string }>();
  const [selected, setSelected] = useState<string>();
  const [archiveTarget, setArchiveTarget] = useState<Tournament>();
  const [removeTarget, setRemoveTarget] = useState<{ kind: 'lobby' | 'tournament'; id: string; name: string; test?: boolean }>();
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(command: Command) {
    setError(''); setStatus(''); setBusy(true);
    try {
      const result = await mutate(command);
      const refreshed = await refresh().then(() => true, () => false);
      setStatus(refreshed ? 'Изменения сохранены' : 'Изменения сохранены. Обновите страницу, чтобы увидеть свежий список.');
      return result;
    } catch (error) { setError((error as Error).message); throw error; }
    finally { setBusy(false); }
  }
  if (!data) return <Empty text="Загружаем данные администрирования…" />;
  const global = home.demo || Boolean(home.me.role);
  const tournaments = data.tournaments.filter(item => !item.deletedAt);
  const lobbies = (data.lobbies ?? home.lobbies).filter(room => tournaments.some(t => t.id === room.tournamentId));
  const currentLobbies = lobbies.filter(item => !('deletedAt' in item && item.deletedAt));
  function selectPanel(id: Panel) {
    setPanel(id); setEditor(undefined); setSelected(undefined); setQuery(''); setError(''); setStatus('');
  }
  return <section className="admin">
    <h1>Администрирование</h1>
    <div className="admin-section-picker"><Field title="Раздел администрирования">
      <select value={panel} onChange={event => selectPanel(event.target.value as Panel)}>
        {links.map(([id, label]) => <option value={id} key={id}>{label}</option>)}
      </select>
    </Field></div>
    <nav className="admin-nav" aria-label="Разделы администрирования">{links.map(([id, label, Icon]) =>
      <button key={id} className={panel === id ? 'active' : ''} aria-current={panel === id ? 'page' : undefined} onClick={() => selectPanel(id)}>
        <Icon size={17} />{label}</button>)}</nav>
    <ErrorText message={error} />{status && <p className="success" role="status"><Check size={16} /> {status}</p>}
    {panel === 'tournaments' && <>
      {editor?.type === 'tournament' ? <Wizard key={editor.id ?? 'new'} original={tournaments.find(item => item.id === editor.id)}
        data={data} save={save} done={() => setEditor(undefined)} busy={busy} owner={home.me.role === 'owner'} global={global} /> :
        <><SectionTitle title="Турниры">{global && <button className="primary" onClick={() => setEditor({ type: 'tournament' })}><Plus size={17} /> Новый турнир</button>}</SectionTitle>
          <div className="panel admin-list">{tournaments.map(item => <div key={item.id}><strong>{item.name}</strong><span>{item.size} игроков · {item.games} игр{item.test ? ' · тестовый' : ''}{item.draft ? ' · черновик' : ''}{item.archived ? ' · архив' : ''}</span>
            <div className="button-row"><button className="secondary" onClick={() => setEditor({ type: 'tournament', id: item.id })}>Настроить</button>
              {data.relational && !item.test && item.status === 'completed' && !item.archived &&
                <button className="secondary" onClick={() => setArchiveTarget(item)}>Архивировать</button>}
              {data.relational && (!item.test || home.me.role === 'owner') && <button className="secondary"
                onClick={() => setRemoveTarget({ kind: 'tournament', id: item.id, name: item.name, test: item.test })}>Удалить турнир</button>}
            </div></div>)}</div>
          {data.tournaments.some(item => item.deletedAt) && <details className="panel manage"><summary>Удалённые турниры</summary>
            <div className="admin-list">{data.tournaments.filter(item => item.deletedAt).map(item => <div key={item.id}>
              <strong>{item.name}</strong>
              <button className="secondary" disabled={busy} onClick={() => void save({ type: 'restoreTournament',
                tournamentId: item.id, name: item.name }).catch(() => {})}>Восстановить</button>
            </div>)}</div>
          </details>}
        </>}
    </>}
    {panel === 'lobbies' && <><SectionTitle title="Лобби"><button className="primary" onClick={() => setEditor({ type: 'lobby' })}><Plus size={17} /> Новое лобби</button></SectionTitle>
      <div className="panel admin-list">{currentLobbies.map(item => {
        const tournament = tournaments.find(itemTournament => itemTournament.id === item.tournamentId);
        return <div key={item.id}><strong>{item.name}</strong>
          <span>{item.count}/{item.capacity} · {'cancelled' in item && item.cancelled ? 'Отменено' : stages[item.stage]}</span>
          <div className="button-row">
            <button className="secondary" onClick={() => setSelected(selected === item.id ? undefined : item.id)}>Управлять</button>
            {data.relational && (!tournament?.test || home.me.role === 'owner') && <button className="secondary"
              onClick={() => setRemoveTarget({ kind: 'lobby', id: item.id, name: item.name, test: tournament?.test })}>Удалить лобби</button>}
          </div>
        </div>;
      })}</div>
      {selected && currentLobbies.some(item => item.id === selected) && <ManageLobby key={selected} id={selected} data={data} save={save} openRoom={openRoom} home={home} />}
      {lobbies.some(item => 'deletedAt' in item && item.deletedAt) && <details className="panel manage"><summary>Удалённые лобби</summary>
        <div className="admin-list">{lobbies.filter(item => 'deletedAt' in item && item.deletedAt).map(item => <div key={item.id}>
          <strong>{item.name}</strong>
          <button className="secondary" disabled={busy} onClick={() => void save({ type: 'restoreLobby', lobbyId: item.id,
            name: item.name }).catch(() => {})}>Восстановить</button>
        </div>)}</div>
      </details>}
    </>}
    {panel === 'players' && <><SectionTitle title="База игроков">{global && <button className="primary" onClick={() => setEditor({ type: 'player' })}><Plus size={17} /> Добавить игрока</button>}</SectionTitle>
      <Field title="Поиск по никнейму"><input type="search" value={query} onChange={event => setQuery(event.target.value)} /></Field>
      <div className="panel admin-list">{data.players.filter(item => item.nickname.toLowerCase().includes(query.trim().toLowerCase())).map(item => <div key={item.id}>{item.image && <img src={imageSrc(item.image)} alt="" />}
        <strong>{item.nickname}{item.active === false ? ' · неактивен' : ''}</strong><span>{data.tournaments.filter(tournament => tournament.roster.some(entry => entry.playerId === item.id || entry.scoreIds?.includes(item.id)))
          .map(tournament => tournament.name).join(', ') || 'Без турниров'}</span>
        {global && <button className="secondary" onClick={() => setEditor({ type: 'player', id: item.id })}>Изменить</button>}</div>)}</div></>}
    {panel === 'abilities' && <section className="admin-catalog">
      {data.relational && <nav className="catalog-switch" aria-label="Способности и наборы">
        <button type="button" aria-current={catalogTab === 'library' ? 'page' : undefined} onClick={() => setCatalogTab('library')}>Библиотека</button>
        <button type="button" aria-current={catalogTab === 'sets' ? 'page' : undefined} onClick={() => setCatalogTab('sets')}>Наборы</button>
      </nav>}
      <div hidden={data.relational && catalogTab === 'sets'}>
        <AbilityLibrary abilities={data.abilities} canEdit={global} versioned={data.relational}
          edit={id => setEditor({ type: 'ability', id })} />
      </div>
      {data.relational && <div hidden={catalogTab !== 'sets'}><SkillSets data={data} global={global} save={save} busy={busy} /></div>}
    </section>}
    {panel === 'users' && <><SectionTitle title="Пользователи" /><div className="panel admin-list">{data.people.map(item => <div key={item.id}>
      <strong>{item.name}</strong><span>{item.admin ? 'Администратор' : 'Участник'} · лобби: {data.membershipCounts[item.id] ?? 0}</span></div>)}</div></>}
    {panel === 'results' && <Results data={data} save={save} refresh={refresh} busy={busy} />}
    {panel === 'audit' && <><SectionTitle title="Журнал действий" />{data.audit.length ? <div className="panel admin-list audit">{data.audit.map((item, i) =>
      <div key={i}><strong>{actions[item.action] ?? item.action}</strong><span>{new Date(item.time).toLocaleString('ru-RU')} · {item.actor}</span>
        <details><summary>Детали</summary><p>{item.detail}</p></details></div>)}</div> : <Empty text="Здесь появятся действия администратора" />}</>}
    {editor?.type === 'player' && <Modal title={editor.id ? 'Профиль игрока' : 'Новый игрок'} close={() => setEditor(undefined)}>
      <PlayerForm original={data.players.find(item => item.id === editor.id)} busy={busy} save={async player => {
        await save({ type: 'savePlayer', player }); setEditor(undefined);
      }} /></Modal>}
    {editor?.type === 'ability' && <Modal title={editor.id ? (data.relational ? 'Новая версия способности' : 'Настройка способности') : 'Новая способность'} close={() => { if (!busy) setEditor(undefined); }}>
      <AbilityForm original={data.abilities.find(item => item.id === editor.id)} busy={busy} relational={data.relational} save={async ability => {
        await save({ type: 'saveAbility', ability }); setEditor(undefined);
      }} /></Modal>}
    {editor?.type === 'lobby' && <Modal title="Новое лобби" close={() => setEditor(undefined)}>
      <LobbyForm data={data} busy={busy} save={async command => { await save(command); setEditor(undefined); }} /></Modal>}
    {archiveTarget && <Modal title="Архивировать турнир?" close={() => setArchiveTarget(undefined)}>
      <p>«{archiveTarget.name}»</p>
      <p>Турнир исчезнет из общего списка. Итоги останутся в истории участников.</p>
      <ErrorText message={error} />
      <button className="primary" disabled={busy} onClick={() => void save({
        type: 'archiveTournament', tournamentId: archiveTarget.id, name: archiveTarget.name,
      }).then(() => setArchiveTarget(undefined)).catch(() => {})}>Архивировать</button>
    </Modal>}
    {removeTarget && <Modal title={removeTarget.kind === 'lobby' ? 'Удалить лобби?' : 'Удалить турнир?'} close={() => setRemoveTarget(undefined)}>
      <p>«{removeTarget.name}»</p>
      <p>{removeTarget.test
        ? 'Связанные данные тестовой записи будут удалены без возможности восстановления.'
        : 'Запись исчезнет из приложения участников. Её можно восстановить в админке вместе с составами и результатами.'}</p>
      <ErrorText message={error} />
      <button className="primary" disabled={busy} onClick={() => void save(removeTarget.kind === 'lobby'
        ? { type: 'deleteLobby', lobbyId: removeTarget.id, name: removeTarget.name }
        : { type: 'deleteTournament', tournamentId: removeTarget.id, name: removeTarget.name },
      ).then(() => {
        if (removeTarget.id === selected) setSelected(undefined);
        setRemoveTarget(undefined);
      }).catch(() => {})}>Удалить</button>
    </Modal>}
  </section>;
}

function PlayerForm({ original, busy, save }: { original?: Player; busy: boolean; save: (player: Omit<Player, 'id'> & { id?: string }) => Promise<void> }) {
  const [image, setImage] = useState(original?.image ?? '');
  const [error, setError] = useState('');
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void save({ id: original?.id, nickname: text(data, 'nickname'), note: text(data, 'note'), image, active: data.has('active') }).catch(error => setError(error.message));
  };
  return <form className="form" onSubmit={submit}><Field title="Никнейм"><input name="nickname" defaultValue={original?.nickname} required maxLength={100} /></Field>
    <Field title="Дополнительная информация"><textarea name="note" defaultValue={original?.note} maxLength={1200} /></Field>
    <label className="check"><input name="active" type="checkbox" defaultChecked={original?.active !== false} />Активный игрок</label>
    <ImageInput label="Основная фотография" value={image} change={setImage} /><ErrorText message={error} />
    <button className="primary" disabled={busy}>Сохранить игрока</button></form>;
}
function AbilityForm({ original, busy, save, roles, events, withName = true, relational }: {
  original?: Ability; busy: boolean; save: (item: Omit<Ability, 'id'> & { id?: string }) => Promise<void>; roles?: string[]; events?: string[]; withName?: boolean; relational?: boolean;
}) {
  const [error, setError] = useState('');
  const [image, setImage] = useState(original?.image ?? '');
  const [condition, setCondition] = useState<Ability['condition']>(original?.condition ?? 'win');
  const [effectType, setEffectType] = useState<AbilityEffect['type']>(original?.effect?.type ?? 'fixed_bonus');
  const percent = effectType === 'positive_metric_multiplier';
  const originalEffect = original?.effect;
  const options = condition === 'role' ? roles : events;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const amount = Number(data.get('amount'));
    const effect: AbilityEffect | undefined = relational ? { type: effectType, amount: percent ? Number((amount / 100).toFixed(4)) : amount,
      metric: (text(data, 'metric') || undefined) as AbilityEffect['metric'], roles: data.getAll('effectRole').length
        ? data.getAll('effectRole') as AbilityEffect['roles'] : undefined,
      win: text(data, 'win') ? text(data, 'win') === 'win' : undefined, guess: (text(data, 'guess') || undefined) as AbilityEffect['guess'],
      pu: text(data, 'pu') ? text(data, 'pu') === 'yes' : undefined,
      minJudge: text(data, 'judge') ? Number(data.get('judge')) : undefined, testOnly: data.has('testOnly'),
    } : undefined;
    void save({ id: original?.id, name: withName ? text(data, 'name') : original!.name, description: text(data, 'description'), image, condition: relational ? 'any' : condition, effect,
      key: text(data, 'key'), bonus: Number(data.get('bonus') ?? 0), multiplier: Number(data.get('multiplier') ?? 1), limit: Number(data.get('limit') ?? 0) })
      .catch(error => setError(error.message));
  };
  return <form className="form" onSubmit={submit}>
    {withName && <Field title="Название"><input name="name" defaultValue={original?.name} required maxLength={100} /></Field>}
    <Field title="Описание для игроков"><textarea name="description" rows={2} defaultValue={original?.description} maxLength={1200} /></Field>
    {relational ? <><div className="ability-effect-fields"><Field title="Что начислять"><select value={effectType} onChange={event => setEffectType(event.target.value as AbilityEffect['type'])}>
        <option value="fixed_bonus">Фиксированные баллы</option><option value="positive_metric_multiplier">Процент от показателя</option></select></Field>
      <Field title={percent ? 'Процент (%)' : 'Дополнительные баллы'}>
        <input key={effectType} name="amount" type="number" min="0" max={percent ? 10000 : 100} step={percent ? '0.01' : '0.0001'}
          defaultValue={originalEffect?.type === effectType ? Number(((originalEffect.amount ?? 0.5) * (percent ? 100 : 1)).toFixed(4)) : percent ? 15 : 0.5} required /></Field>
      {percent && <Field title="Показатель"><select name="metric" defaultValue={originalEffect?.metric}>
        <option value="base_points">Баллы за победу</option><option value="judge_points">Баллы ведущих</option>
        <option value="lh_points">ЛХ</option><option value="ci_points">Ci</option></select></Field>}</div>
      <details className="ability-conditions" open={Boolean(originalEffect?.roles?.length || originalEffect?.win !== undefined ||
        originalEffect?.guess || originalEffect?.pu !== undefined || originalEffect?.minJudge !== undefined)}>
        <summary>Условия начисления</summary>
        <p className="muted">Условия проверяются для каждой партии. Если выбрано несколько ролей, подходит любая из них.</p>
      <fieldset className="filters"><legend>Роли</legend>{Object.entries(roleLabels).map(([id, label]) =>
        <label key={id} className="check"><input type="checkbox" name="effectRole" value={id}
          defaultChecked={original?.effect?.roles?.some(role => role === id)} />{label}</label>)}</fieldset>
      <div className="form-row"><Field title="Исход партии"><select name="win" defaultValue={original?.effect?.win === undefined ? '' : original.effect.win ? 'win' : 'loss'}>
        <option value="">Любой</option><option value="win">Победа</option><option value="loss">Поражение</option></select></Field>
        <Field title="Угадайка"><select name="guess" defaultValue={original?.effect?.guess ?? ''}>
          <option value="">Любая</option><option value="win">Победа</option><option value="loss">Поражение</option></select></Field>
        <Field title="ПУ"><select name="pu" defaultValue={original?.effect?.pu === undefined ? '' : original.effect.pu ? 'yes' : 'no'}>
          <option value="">Любая отметка</option><option value="yes">Есть</option><option value="no">Нет</option></select></Field>
        <Field title="Баллы ведущих от"><input name="judge" type="number" step="0.0001" defaultValue={original?.effect?.minJudge} /></Field></div>
      </details>
      <label className="check"><input name="testOnly" type="checkbox" defaultChecked={original?.effect?.testOnly} />Только для тестовых турниров</label></>
      : <><Field title="Условие срабатывания"><select value={condition} onChange={event => setCondition(event.target.value as Ability['condition'])}>
      <option value="any">Участие</option><option value="win">Победа</option><option value="loss">Поражение</option>
      <option value="role">Роль</option><option value="event">Событие</option></select></Field>
    {(condition === 'event' || condition === 'role') && <Field title={condition === 'role' ? 'Роль' : 'Событие'}>
      {options?.length ? <select key={condition} name="key" defaultValue={original?.key} required>{options.map(item => <option key={item}>{item}</option>)}</select>
        : <input key={condition} name="key" defaultValue={original?.key} required />}</Field>}
    <div className="form-row"><Field title="Доп. баллы"><input name="bonus" type="number" min="0" max="100" step="0.01" defaultValue={original?.bonus ?? 1} required /></Field>
      <Field title="Множитель"><input name="multiplier" type="number" min="1" max="10" step="0.01" defaultValue={original?.multiplier ?? 1} required /></Field>
      <Field title="Лимит (0 — без лимита)"><input name="limit" type="number" min="0" max="100" defaultValue={original?.limit ?? 0} required /></Field></div></>}
    <ImageInput label="Изображение карточки" value={image} change={setImage} /><ErrorText message={error} />
    <button className="primary" disabled={busy}>Сохранить способность</button>
  </form>;
}

const steps = ['Турнир', 'Игроки', 'Способности', 'Правила', 'Предпросмотр'];
function Wizard({ original, data, save, done, busy, owner, global }: { original?: Tournament; data: Admin; save: Mutation; done: () => void; busy: boolean; owner: boolean; global: boolean }) {
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState<Omit<Tournament, 'id'> & { id?: string }>(original ?? {
    name: '', cover: '', description: '', start: today, end: today, games: 8, size: 12, roster: [], abilities: [], abilityCount: 1,
    roles: data.relational ? Object.keys(roleLabels) : ['Мирный', 'Мафия', 'Шериф', 'Дон'], events: [], status: 'upcoming', draft: Boolean(data.relational),
  });
  const [step, setStep] = useState(0);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState('');
  const [entry, setEntry] = useState<Entry>();
  const [dialog, setDialog] = useState<'player' | 'ability' | 'override'>();
  const [error, setError] = useState('');
  const put = <K extends keyof Tournament>(key: K, value: Tournament[K]) => setForm(form => ({ ...form, [key]: value }));
  function next(event: FormEvent) {
    event.preventDefault(); setError('');
    if (step === 0 && form.start > form.end) return setError('Окончание должно быть позже начала');
    if (step === 1 && form.roster.length !== form.size) return setError('Заполните пул из ' + form.size + ' игроков');
    if (step < 4) setStep(step + 1);
    else void save({ type: 'saveTournament', tournament: form }).then(done).catch(error => setError(error.message));
  }
  const displayStatus = { upcoming: 'Предстоящий', active: 'Активный', completed: 'Завершён' };
  return <div className="wizard">
    <SectionTitle title={original ? 'Настройка турнира' : 'Новый турнир'}><button className="secondary" onClick={done}>К списку</button></SectionTitle>
    <div className="wizard-steps">{steps.map((name, i) => <button className={i === step ? 'active' : ''} key={name} disabled={i > step} onClick={() => setStep(i)}>
      <span>{i + 1}</span>{name}</button>)}</div>
    {data.relational && global && original && <details className="panel manage"><summary>Администраторы турнира</summary>
      <form className="form" onSubmit={event => {
        event.preventDefault();
        void save({ type: 'assignAdmins', tournamentId: original.id, users: new FormData(event.currentTarget).getAll('manager').map(String) })
          .catch(error => setError(error.message));
      }}>{data.people.filter(person => !person.test).map(person => <label className="check" key={person.id}>
        <input type="checkbox" name="manager" value={person.id} defaultChecked={data.tournamentAdmins?.[original.id]?.includes(person.id)} />{person.name}</label>)}
        <button className="secondary" disabled={busy}>Сохранить администраторов</button></form></details>}
    {data.relational && original && <details className="panel manage"><summary>Баллы при вводе новых результатов</summary>
      <form className="form form-row" onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        void save({ type: 'saveScoringRule', tournamentId: original.id, name: text(fields, 'name'),
          win: Number(fields.get('win')), loss: Number(fields.get('loss')) }).catch(error => setError(error.message));
      }}>
        <Field title="Название правил"><input name="name" defaultValue={original.scoringDefaults?.name ?? 'MafiaFantasy'} required maxLength={100} /></Field>
        <Field title="Баллы за победу"><input name="win" type="number" step="0.0001" defaultValue={original.scoringDefaults?.win ?? 0} required /></Field>
        <Field title="Баллы за поражение"><input name="loss" type="number" step="0.0001" defaultValue={original.scoringDefaults?.loss ?? 0} required /></Field>
        <button className="secondary" disabled={busy}>Сохранить версию правил</button>
      </form></details>}
    <form className="form panel wizard-form"  onSubmit={next}>
      {step === 0 && <><Field title="Название"><input required maxLength={100} value={form.name} onChange={event => put('name', event.target.value)} /></Field>
        <Field title="Описание"><textarea value={form.description} maxLength={1200} onChange={event => put('description', event.target.value)} /></Field>
        <ImageInput label="Обложка турнира" value={form.cover} change={value => put('cover', value)} />
        <div className="form-row"><Field title="Дата начала"><input type="date" required value={form.start} onChange={event => put('start', event.target.value)} /></Field>
          <Field title="Дата окончания"><input type="date" required value={form.end} onChange={event => put('end', event.target.value)} /></Field></div>
        <div className="form-row"><Field title="Число игр"><input type="number" min="1" max="100" required value={form.games} onChange={event => put('games', Number(event.target.value))} /></Field>
          <Field title="Число игроков"><select value={form.size} onChange={event => put('size', Number(event.target.value))}>{formats.map(item => <option key={item}>{item}</option>)}</select></Field>
          {data.relational ? <>{form.status === 'upcoming' && <label className="check"><input type="checkbox" checked={!form.draft}
            onChange={event => put('draft', !event.target.checked)} />Открыть регистрацию</label>}
            {owner && <label className="check"><input type="checkbox" disabled={Boolean(original && (original.status !== 'upcoming' || data.lobbies?.some(room => room.tournamentId === original.id && !room.cancelled && room.stage !== 'recruiting')))} checked={Boolean(form.test)}
            onChange={event => {
              const test = event.target.checked;
              setForm(current => ({ ...current, test, skillSetIds: current.skillSetIds?.filter(id => test || !data.skillSets?.find(set => set.id === id)?.test) }));
            }} />Тестовый турнир</label>}</> : <Field title="Статус турнира"><select value={form.status} onChange={event => put('status', event.target.value as Tournament['status'])}>
            {Object.entries(displayStatus).map(([value, name]) => <option value={value} key={value}>{name}</option>)}</select></Field>}</div></>}
      {step === 1 && <><SectionTitle title="Состав турнира" detail={form.roster.length + ' из ' + form.size} />
        <div className="form-row"><Field title="Поиск по базе"><input value={search} onChange={event => setSearch(event.target.value)} /></Field>
          <Field title="Игрок"><select value={selected} onChange={event => setSelected(event.target.value)}><option value="">Выберите из базы</option>
            {data.players.filter(player => player.active !== false && player.nickname.toLowerCase().includes(search.toLowerCase()) && !form.roster.some(item => item.playerId === player.id))
              .map(item => <option key={item.id} value={item.id}>{item.nickname}</option>)}</select></Field></div>
        <div className="button-row"><button type="button" className="secondary" disabled={!selected || form.roster.length >= form.size} onClick={() => {
          put('roster', [...form.roster, { playerId: selected }]); setSelected('');
        }}>Добавить в состав</button><button type="button" className="secondary" disabled={!global || form.roster.length >= form.size} onClick={() => setDialog('player')}>Создать игрока</button></div>
        <div className="admin-list">{form.roster.map(item => <div key={item.playerId}><strong>{item.nickname || data.players.find(player => player.id === item.playerId)?.nickname}</strong>
          <button type="button" className="secondary" onClick={() => { setEntry(item); setDialog('override'); }}>Данные для турнира</button>
          <button type="button" className="icon-button" aria-label="Убрать из состава" onClick={() => put('roster', form.roster.filter(found => found !== item))}><X size={16} /></button></div>)}</div></>}
      {step === 2 && (data.relational ? <><SectionTitle title="Наборы способностей" detail="Для каждого лобби можно выбрать один из отмеченных наборов." />
        {(data.skillSets ?? []).filter(set => set.active && (form.test || !set.test || original?.skillSetIds?.includes(set.id) && !original.test)).map(set => <label className="check" key={set.id}>
          <input type="checkbox" checked={(form.skillSetIds ?? []).includes(set.id)} disabled={original?.skillSetIds?.includes(set.id)}
            onChange={event => put('skillSetIds', event.target.checked ? [...(form.skillSetIds ?? []), set.id] : (form.skillSetIds ?? []).filter(id => id !== set.id))} />
          {set.name} · {set.items.reduce((sum, item) => sum + item.copies, 0)} копий</label>)}</> : <><div className="form-row"><Field title="Способностей на игрока"><input type="number" min="0" max="4" required value={form.abilityCount}
        onChange={event => put('abilityCount', Number(event.target.value))} /></Field></div>
        <button type="button" className="secondary" onClick={() => setDialog('ability')}><Plus size={16} /> Создать способность</button>
        <div className="admin-list">{data.abilities.map(item => {
          const used = form.abilities.find(ability => ability.id === item.id);
          return <div key={item.id}><label className="check"><input type="checkbox" checked={!!used} onChange={event => put('abilities',
            event.target.checked ? [...form.abilities, item] : form.abilities.filter(ability => ability.id !== item.id))} />{item.name}</label>
            {used && <button type="button" className="secondary" onClick={() => { setSelected(item.id); setDialog('override'); }}>Условия турнира</button>}</div>;
        })}</div></>)}
      {step === 3 && (data.relational ? <><SectionTitle title="Правила начисления" />
        <p>Исходные очки складываются из баллов за победу и дополнительных баллов за вычетом штрафов. Способности добавляют бонусы, а администратор может внести корректировки.</p>
        <p className="muted">Параметры эффектов задаются в версиях способностей. Равные очки дают одинаковое место.</p></> :
        <Rules roles={form.roles} events={form.events} setRoles={roles => put('roles', roles)} setEvents={events => put('events', events)} />)}
      {step === 4 && <div className="preview">{form.cover && <img src={imageSrc(form.cover)} alt="" />}<h3>{form.name}</h3><p>{form.description}</p>
        <dl><dt>Даты</dt><dd>{form.start} – {form.end}</dd><dt>Игроки</dt><dd>{form.roster.map(item => item.nickname || data.players.find(p => p.id === item.playerId)?.nickname).join(', ')}</dd>
          <dt>Игры</dt><dd>{form.games}</dd><dt>Способности ({form.abilityCount} на игрока)</dt><dd>{form.abilities.map(item => item.name).join(', ') || '—'}</dd>
          <dt>Роли</dt><dd>{form.roles.map(role => roleLabels[role] ?? role).join(', ')}</dd><dt>События</dt><dd>{form.events.join(', ') || '—'}</dd></dl></div>}
      <ErrorText message={error} /><div className="modal-actions">{step > 0 && <button type="button" className="secondary" onClick={() => setStep(step - 1)}><ArrowLeft size={16} /> Назад</button>}
        <button className="primary" disabled={busy}>{step === 4 ? 'Сохранить турнир' : 'Далее'} {step < 4 && <ArrowRight size={16} />}</button></div>
    </form>
    {dialog === 'player' && <Modal title="Новый игрок" close={() => setDialog(undefined)}><PlayerForm busy={busy} save={async player => {
      const result = await save({ type: 'savePlayer', player }); if (result.id) put('roster', [...form.roster, { playerId: result.id }]); setDialog(undefined);
    }} /></Modal>}
    {dialog === 'ability' && <Modal title="Новая способность" close={() => setDialog(undefined)}><AbilityForm busy={busy} save={async ability => {
      const result = await save({ type: 'saveAbility', ability }); if (result.id) put('abilities', [...form.abilities, { ...ability, id: result.id }]); setDialog(undefined);
    }} /></Modal>}
    {dialog === 'override' && step === 1 && entry && <Modal title="Данные для этого турнира" close={() => setDialog(undefined)}>
      <form className="form" onSubmit={event => {
        event.preventDefault(); put('roster', form.roster.map(item => item.playerId === entry.playerId ? {
          playerId: entry.playerId, ...(entry.nickname ? { nickname: entry.nickname } : {}), ...(entry.note ? { note: entry.note } : {}),
          ...(entry.image ? { image: entry.image } : {}),
        } : item)); setDialog(undefined);
      }}><Field title="Турнирный никнейм"><input value={entry.nickname ?? ''} onChange={event => setEntry({ ...entry, nickname: event.target.value })} /></Field>
        <Field title="Описание для турнира"><input value={entry.note ?? ''} onChange={event => setEntry({ ...entry, note: event.target.value })} /></Field>
        <ImageInput label="Турнирная фотография" value={entry.image ?? ''} change={image => setEntry({ ...entry, image })} />
        <button className="primary">Применить</button></form></Modal>}
    {dialog === 'override' && step === 2 && <Modal title="Настройки способности в турнире" close={() => setDialog(undefined)}>
      <AbilityForm original={form.abilities.find(item => item.id === selected)} busy={false} withName={false} save={async ability => {
        put('abilities', form.abilities.map(item => item.id === selected ? { ...ability, id: selected } : item)); setDialog(undefined);
      }} /></Modal>}
  </div>;
}
function Rules({ roles, events, setRoles, setEvents }: { roles: string[]; events: string[]; setRoles: (values: string[]) => void; setEvents: (values: string[]) => void }) {
  const list = (value: string) => value.split(',').map(item => item.trim()).filter(Boolean);
  return <><Field title="Игровые роли через запятую"><input defaultValue={roles.join(', ')} onChange={event => setRoles(list(event.target.value))} required /></Field>
    <Field title="Игровые события через запятую"><input defaultValue={events.join(', ')} onChange={event => setEvents(list(event.target.value))} /></Field>
    <p className="muted">Используйте эти названия в условиях способностей и при вводе результатов.</p></>;
}
function matchAbilities(abilities: Ability[], query: string) {
  const search = query.trim().toLocaleLowerCase('ru');
  return abilities.filter(item => item.name.toLocaleLowerCase('ru').includes(search))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru') || (b.version ?? 0) - (a.version ?? 0));
}

function AbilityLabel({ ability }: { ability: Ability }) {
  const details = [ability.version && 'Версия ' + ability.version, ability.effect?.testOnly && 'Тестовая'].filter(Boolean);
  return <span className="catalog-label"><strong>{ability.name}</strong>{details.length > 0 && <small>{details.join(' · ')}</small>}</span>;
}

function AbilityLibrary({ abilities, canEdit, versioned, edit }: {
  abilities: Ability[]; canEdit: boolean; versioned?: boolean; edit: (id?: string) => void;
}) {
  const [query, setQuery] = useState('');
  const visible = matchAbilities(abilities, query);
  return <section>
    <header className="catalog-heading"><h2>Библиотека способностей</h2>
      {canEdit && <button className="primary" onClick={() => edit()}><Plus size={17} /> Новая способность</button>}
    </header>
    <label className="catalog-search"><Search size={17} /><input type="search" aria-label="Поиск по названию способности"
      placeholder="Поиск по названию" value={query} onChange={event => setQuery(event.target.value)} /></label>
    {visible.length > 0 ? <ul className="catalog-list">{visible.map(ability => <li key={ability.id}>
      <div><AbilityLabel ability={ability} />{ability.description && <p>{ability.description}</p>}</div>
      {canEdit && <button className="secondary" onClick={() => edit(ability.id)}>{versioned ? 'Новая версия' : 'Изменить'}</button>}
    </li>)}</ul> : <Empty text={query.trim() ? 'Способности не найдены' : 'В библиотеке пока нет способностей'} />}
  </section>;
}

function SkillSets({ data, save, busy, global }: { data: Admin; save: Mutation; busy: boolean; global: boolean }) {
  const [creating, setCreating] = useState(false);
  return <section>
    {creating ? <SkillSetEditor abilities={data.abilities} busy={busy} save={save} close={() => setCreating(false)} /> : <>
      <header className="catalog-heading"><h2>Наборы способностей</h2>
        {global && <button className="primary" onClick={() => setCreating(true)}><Plus size={17} /> Создать набор</button>}
      </header>
      {data.skillSets?.length ? <div className="catalog-sets">{data.skillSets.map(set => <details className="panel" key={set.id}>
        <summary>{set.name}</summary>
        <p>Версия {set.version} · {set.items.length} способностей · {set.items.reduce((sum, item) => sum + item.copies, 0)} копий{set.test ? ' · Тестовый набор' : ''}</p>
        {set.description && <p>{set.description}</p>}
        <ul>{set.items.map(item => <li key={item.abilityId}>{data.abilities.find(ability => ability.id === item.abilityId)?.name ?? 'Способность'} × {item.copies}</li>)}</ul>
      </details>)}</div> : <Empty text="Пока нет наборов способностей" />}
    </>}
  </section>;
}

function SkillSetEditor({ abilities, busy, save, close }: {
  abilities: Ability[]; busy: boolean; save: Mutation; close: () => void;
}) {
  const [selected, setSelected] = useState<{ ability: Ability; copies: string }[]>([]);
  const [picker, setPicker] = useState<'library' | 'new'>();
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const limit = 100;
  const total = selected.reduce((sum, item) => sum + Number(item.copies), 0);
  const contains = (id: string) => selected.some(item => item.ability.id === id);
  const remove = (id: string) => setSelected(items => items.filter(item => item.ability.id !== id));
  function add(ability: Ability) {
    setSelected(items => items.length >= limit || items.some(item => item.ability.id === ability.id)
      ? items : [...items, { ability, copies: '1' }]);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const form = new FormData(event.currentTarget);
    const items = selected.map(({ ability, copies }) => ({ abilityId: ability.id, copies: Number(copies) }));
    void save({ type: 'saveSkillSet', name: text(form, 'name'), description: text(form, 'description'), items })
      .then(close).catch(error => setError(error.message));
  }
  const visible = matchAbilities(abilities, query);
  return <>
    <header className="catalog-heading"><h2>Новый набор</h2>
      <button className="secondary" type="button" onClick={close} disabled={busy}><ArrowLeft size={16} /> К наборам</button>
    </header>
    <form className="form panel catalog-editor" onSubmit={submit}>
      <Field title="Название набора"><input name="name" required maxLength={100} /></Field>
      <div className="catalog-builder-heading">
        <h3>Состав набора</h3>
        <p role="status">Способностей: {selected.length} · копий: {total}</p>
      </div>
      <div className="catalog-actions">
        <button type="button" className="secondary" disabled={busy} onClick={() => setPicker('library')}><LibraryBig size={16} /> Выбрать из библиотеки</button>
        <button type="button" className="secondary" disabled={busy || selected.length >= limit} onClick={() => setPicker('new')}><Plus size={16} /> Новая способность</button>
      </div>
      {selected.length === 0 ? <p className="muted">Добавьте хотя бы одну способность.</p> : <ul className="catalog-list catalog-selection">{selected.map(({ ability, copies }) =>
        <li key={ability.id}><AbilityLabel ability={ability} />
          <label className="catalog-copies"><span>Копии</span><input type="number" min="1" max="60" required
            aria-label={'Копии: ' + ability.name + (ability.version ? ', версия ' + ability.version : '')} value={copies}
            onChange={event => setSelected(items => items.map(item => item.ability.id === ability.id ? { ...item, copies: event.target.value } : item))} /></label>
          <button className="icon-button" type="button" aria-label={'Убрать ' + ability.name} onClick={() => remove(ability.id)}><X size={17} /></button>
        </li>)}</ul>}
      {selected.some(item => item.ability.effect?.testOnly) && <p className="muted">В составе есть тестовая способность. Набор будет доступен для тестовых турниров.</p>}
      <Field title="Описание набора"><textarea name="description" rows={2} maxLength={1200} /></Field>
      <ErrorText message={error} />
      <button className="primary" disabled={busy || selected.length === 0}>Сохранить набор</button>
    </form>
    {picker === 'library' && <Modal title="Способности из библиотеки" close={() => setPicker(undefined)}>
      <label className="catalog-search"><Search size={17} /><input type="search" aria-label="Поиск в библиотеке"
        placeholder="Поиск по названию" value={query} onChange={event => setQuery(event.target.value)} /></label>
      {visible.length ? <ul className="catalog-list catalog-picker-list">{visible.map(ability => {
        const included = contains(ability.id);
        return <li key={ability.id}><label><input type="checkbox" checked={included} disabled={!included && selected.length >= limit}
          onChange={() => included ? remove(ability.id) : add(ability)} /><AbilityLabel ability={ability} /></label></li>;
      })}</ul> : <Empty text="Нет подходящих способностей" />}
      <div className="catalog-picker-footer"><span role="status">Выбрано: {selected.length} из {limit}</span>
        <button className="primary" type="button" onClick={() => setPicker(undefined)}>Готово</button></div>
    </Modal>}
    {picker === 'new' && <Modal title="Новая способность для набора" close={() => { if (!busy) setPicker(undefined); }}>
      <p>После сохранения карточка появится в наборе и в библиотеке.</p>
      <AbilityForm busy={busy} relational save={async ability => {
        const result = await save({ type: 'saveAbility', ability });
        if (!result.id) throw new Error('Сервер не вернул идентификатор способности. Проверьте библиотеку.');
        add({ ...ability, id: result.id, version: 1 });
        setPicker(undefined);
      }} />
    </Modal>}
  </>;
}
function readLobbyOptions(form: FormData) {
  return { mode: text(form, 'mode') as Mode, teamSize: text(form, 'teamSize') ? Number(form.get('teamSize')) : undefined,
    abilityCount: text(form, 'abilityCount') === '2' ? 2 as const : 1 as const,
    skillSetId: text(form, 'skillSet') || undefined, allowSpectators: form.has('spectators') };
}
function LobbyOptions({ data, tournamentId, lobby }: { data: Admin; tournamentId?: string; lobby?: LobbyView['lobby'] }) {
  const [mode, setMode] = useState<Mode>(lobby?.mode ?? (data.relational ? 'exclusive' : 'free'));
  return <><Field title="Режим бонусов"><select name="mode" value={mode} onChange={event => setMode(event.target.value as Mode)}>
    {Object.entries(bonusModes).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></Field>
    <p className="muted">{mode === 'none' ? 'После драфта игроков участники подтверждают состав.' : mode === 'free'
      ? 'Каждая команда выбирает бонусы из общего набора. Внутри команды один бонус можно использовать только один раз.'
      : 'После драфта игроков участники по очереди выбирают доступные копии бонусов.'}</p>
    {data.relational && <><Field title="Игроков на команду"><input type="number" name="teamSize" min="1" max="15" defaultValue={lobby?.teamSize ?? 2} required /></Field>
    {mode !== 'none' && <><Field title="Бонусов на игрока"><select name="abilityCount" defaultValue={lobby?.abilityCount || 1}><option value="1">1</option><option value="2">2</option></select></Field>
    <Field title="Набор бонусов"><select key={tournamentId} name="skillSet" defaultValue={lobby?.skillSetId ?? ''}>
      <option value="">Первый набор турнира</option>{data.skillSets?.filter(set => data.tournaments.find(item => item.id === tournamentId)?.skillSetIds?.includes(set.id) && (!set.test || data.tournaments.some(item => item.id === tournamentId && item.test)))
        .map(set => <option key={set.id} value={set.id}>{set.name}</option>)}</select></Field></>}
    <label className="check"><input type="checkbox" name="spectators" defaultChecked={lobby?.allowSpectators} />Разрешить зрителей после старта</label></>}</>;
}
function LobbyForm({ data, busy, save }: { data: Admin; busy: boolean; save: (command: Command) => Promise<void> }) {
  const [error, setError] = useState('');
  const [tournamentId, setTournamentId] = useState('');
  return <form className="form" onSubmit={event => {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    void save({ type: 'createLobby', tournamentId, name: text(form, 'name'), password: text(form, 'password'),
      capacity: Number(form.get('capacity')), ...readLobbyOptions(form) }).catch(error => setError(error.message));
  }}>
    <Field title="Турнир"><select name="tournament" required value={tournamentId} onChange={event => setTournamentId(event.target.value)}><option value="">Выберите турнир</option>{data.tournaments.filter(t => t.status !== 'completed' && !t.deletedAt)
      .map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
    <Field title="Название лобби"><input name="name" maxLength={100} required /></Field>
    <Field title="Пароль для вступления"><input name="password" type="password" minLength={4} maxLength={100} required autoComplete="new-password" /></Field>
    <Field title="Вместимость"><input type="number" name="capacity" defaultValue={data.relational ? 5 : 6} min="2" max="30" required /></Field>
    <LobbyOptions data={data} tournamentId={tournamentId} />
    <ErrorText message={error} /><button className="primary" disabled={busy}>Создать лобби</button>
  </form>;
}
function ManageLobby({ id, data, home, save, openRoom }: { id: string; data: Admin; home: Home; save: Mutation; openRoom: (id: string) => void }) {
  const [view, setView] = useState<LobbyView>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'undo' | 'complete' | 'reset' | 'cancel'>();
  const load = () => api<LobbyView>('lobbies/' + id).then(setView).catch(error => setError(error.message));
  useEffect(() => { void load(); }, [id, home, data]);
  if (!view) return error ? <ErrorText message={error} /> : null;
  const { lobby, people, tournament } = view;
  const isTest = data.relational && tournament.test && home.me.role === 'owner';
  async function run(command: Command) {
    setBusy(true); setError('');
    try { await save(command); await load(); setConfirm(undefined); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  const activeDraft = lobby.stage === 'draft' || lobby.stage === 'abilities' && lobby.mode === 'exclusive';
  return <div className="panel manage"><SectionTitle title={lobby.name} detail={lobby.cancelled ? 'Отменено' : stages[lobby.stage]}>
    {!lobby.cancelled && <button className="secondary" onClick={() => openRoom(id)}>Открыть лобби</button>}</SectionTitle>
    <ErrorText message={error} />
    {data.relational && <div className="button-row">
      {!lobby.cancelled && !['playing', 'completed'].includes(lobby.stage) &&
        <button className="secondary" onClick={() => setConfirm('cancel')}>Отменить лобби</button>}
    </div>}
    {!lobby.cancelled && <><div className="button-row">
      {lobby.stage === 'recruiting' && <button className="primary" disabled={busy} onClick={() => void run({ type: 'control', lobbyId: id, action: 'start' })}>Начать драфт</button>}
      {activeDraft && <button className="secondary" disabled={busy} onClick={() => void run({ type: 'control', lobbyId: id, action: lobby.paused ? 'resume' : 'pause' })}>
        {lobby.paused ? 'Продолжить драфт' : 'Приостановить драфт'}</button>}
      {['draft', 'abilities', 'confirmation', 'waiting'].includes(lobby.stage) && lobby.picks.length > 0 && <button className="secondary" onClick={() => setConfirm('undo')}>Отменить последний пик</button>}
      {lobby.stage === 'waiting' && <><button className="secondary" disabled={busy} onClick={() => void run({ type: 'control', lobbyId: id, action: 'reopen' })}>Открыть составы</button>
        <button className="primary" disabled={busy} onClick={() => void run({ type: 'control', lobbyId: id, action: 'begin' })}>Запустить турнир</button></>}
      {!data.relational && lobby.stage === 'playing' && <button className="primary" onClick={() => setConfirm('complete')}>Завершить лобби</button>}
    </div>
    {isTest && <div className="button-row">
      {lobby.stage === 'recruiting' && lobby.members.length < lobby.capacity &&
        <button className="secondary" disabled={busy} onClick={() => void run({ type: 'testLobby', lobbyId: id, action: 'fill' })}>Заполнить тестовыми менеджерами</button>}
      {['draft', 'abilities', 'confirmation'].includes(lobby.stage) &&
        <button className="secondary" disabled={busy || lobby.paused} onClick={() => void run({ type: 'testLobby', lobbyId: id, action: 'auto' })}>Выполнить тестовые ходы</button>}
      {lobby.stage !== 'recruiting' && <button className="secondary" disabled={busy} onClick={() => setConfirm('reset')}>Сбросить тестовый драфт</button>}
    </div>}
    {data.relational && lobby.stage === 'recruiting' && <details><summary>Настройки лобби и пароль</summary>
      <form className="form" onSubmit={event => {
        event.preventDefault(); const form = new FormData(event.currentTarget);
        void run({ type: 'configureLobby', lobbyId: id, name: text(form, 'name'), capacity: Number(form.get('capacity')),
          password: text(form, 'password') || undefined, ...readLobbyOptions(form) });
      }}><Field title="Название"><input name="name" defaultValue={lobby.name} required /></Field>
        <Field title="Вместимость"><input name="capacity" type="number" defaultValue={lobby.capacity} min="2" max="30" required /></Field>
        <Field title="Новый пароль"><input name="password" type="password" autoComplete="new-password" minLength={4} maxLength={100} /></Field>
        <LobbyOptions data={data} tournamentId={tournament.id} lobby={lobby} />
        <button className="secondary" disabled={busy}>Сохранить настройки</button></form>
      </details>}
    <div className="admin-list">{people.map(person => <div key={person.id}><strong>{person.name}</strong>
      <span>{lobby.stage === 'recruiting' ? (lobby.ready?.includes(person.id) ? 'Готов' : 'Ожидаем')
        : lobby.confirmed.includes(person.id) ? 'Состав подтверждён' : ''}</span></div>)}</div>
    {lobby.stage === 'recruiting' && <form className="form form-row" onSubmit={event => {
      event.preventDefault(); const data = new FormData(event.currentTarget);
      void run({ type: 'member', lobbyId: id, add: text(data, 'add') || undefined, remove: text(data, 'remove') || undefined });
    }}><Field title="Исключить"><select name="remove"><option value="">—</option>{people.map(person => <option value={person.id} key={person.id}>{person.name}</option>)}</select></Field>
      <Field title="Добавить"><select name="add"><option value="">—</option>{data.people.filter(person => !lobby.members.includes(person.id) && (!person.test || isTest)).map(person =>
        <option value={person.id} key={person.id}>{person.name}</option>)}</select></Field>
      <button className="secondary" disabled={busy}>Изменить участников</button></form>}
    {!data.relational && ['playing', 'completed'].includes(lobby.stage) && <form className="form form-row" onSubmit={event => {
      event.preventDefault(); const data = new FormData(event.currentTarget);
      void run({ type: 'adjust', lobbyId: id, userId: text(data, 'user'), points: Number(data.get('points')), reason: text(data, 'reason') });
    }}><Field title="Участник"><select name="user" required>{people.map(person => <option value={person.id} key={person.id}>{person.name}</option>)}</select></Field>
      <Field title="Корректировка"><input name="points" type="number" step="0.01" required /></Field>
      <Field title="Причина"><input name="reason" required maxLength={100} /></Field><button className="secondary" disabled={busy}>Начислить</button></form>}
    </>}
    {confirm === 'cancel' && <Modal title="Отменить лобби?" close={() => setConfirm(undefined)}>
      <p>«{lobby.name}»</p><p>Лобби закроется для участников и перестанет учитываться при публикации итогов.</p>
      <ErrorText message={error} /><button className="primary" disabled={busy} onClick={() => void run({
        type: 'cancelLobby', lobbyId: id, name: lobby.name,
      })}>Подтвердить</button></Modal>}
    {confirm && confirm !== 'cancel' && <Modal title={confirm === 'undo' ? 'Отменить последний пик?' : confirm === 'reset' ? 'Сбросить тестовый драфт?' : 'Завершить лобби?'} close={() => setConfirm(undefined)}>
      <p>{confirm === 'undo' ? 'Драфт будет поставлен на паузу. Участникам потребуется заново подтвердить составы.' : confirm === 'reset' ? 'Лобби вернётся к набору. Исходные партии и опубликованные версии сохранятся.' : 'Лобби перейдёт в историю участников.'}</p>
      <ErrorText message={error} /><button className="primary" disabled={busy} onClick={() => void run(confirm === 'reset' ? { type: 'testLobby', lobbyId: id, action: 'reset' } : { type: 'control', lobbyId: id, action: confirm })}>Подтвердить</button></Modal>}
  </div>;
}

function Results({ data, save, refresh, busy }: { data: Admin; save: Mutation; refresh: () => Promise<void>; busy: boolean }) {
  const tournaments = data.tournaments.filter(item => !item.deletedAt);
  const [tournamentId, setTournament] = useState(tournaments[0]?.id ?? '');
  const tournament = tournaments.find(item => item.id === tournamentId);
  return <><SectionTitle title="Результаты игр" /><Field title="Турнир"><select value={tournamentId} onChange={event => setTournament(event.target.value)}>
    <option value="">Выберите турнир</option>{tournaments.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></Field>
    {tournament && (data.relational ? <ResultsEditor key={tournament.id} tournament={tournament} data={data} save={save} refresh={refresh} busy={busy} />
      : <ResultForms key={tournament.id} tournament={tournament} data={data} save={save} busy={busy} />)}</>;
}
function ResultForms({ tournament, data, save, busy }: { tournament: Tournament; data: Admin; save: Mutation; busy: boolean }) {
  const [game, setGame] = useState(1);
  const [batch, setBatch] = useState<number[]>([]);
  const [error, setError] = useState('');
  const [replace, setReplace] = useState(false);
  const [current, setCurrent] = useState<Result>();
  const drafts = data.resultDrafts[tournament.id] ?? [];
  const published = data.published[tournament.id] ?? [];
  const games = [...new Set(drafts.map(row => row.game))].sort((a, b) => a - b);
  async function run(command: Command) {
    setError('');
    try { await save(command); } catch (error) { setError((error as Error).message); }
  }
  const participants = [...new Set(tournament.roster.flatMap(entry => entry.scoreIds ?? [entry.playerId]))];
  return <><div className="panel manage"><SectionTitle title="Ввод и исправление" /><ErrorText message={error} />
    <Field title="Номер игры"><select value={game} onChange={event => { setGame(Number(event.target.value)); setCurrent(undefined); }}>
      {Array.from({ length: tournament.games }, (_, i) => <option key={i}>{i + 1}</option>)}</select></Field>
    <form className="form" key={game + '/' + (current?.playerId ?? 'new')} onSubmit={event => {
      event.preventDefault(); const form = new FormData(event.currentTarget);
      void run({ type: 'saveResults', tournamentId: tournament.id, rows: [{ game, playerId: text(form, 'player'), role: text(form, 'role'),
        base: Number(form.get('base')), judge: Number(form.get('judge')), outcome: text(form, 'outcome') as Result['outcome'],
        events: Object.fromEntries(tournament.events.map((name, index) => [name, Number(form.get('event-' + index))])) }] });
    }}>
      <div className="form-row"><Field title="Игрок"><select name="player" defaultValue={current?.playerId} required><option value="">Выберите игрока</option>
        {participants.map(id => <option key={id} value={id}>{data.players.find(player => player.id === id)?.nickname}</option>)}</select></Field>
        <Field title="Роль"><select name="role" defaultValue={current?.role}>{tournament.roles.map(item => <option key={item}>{item}</option>)}</select></Field>
        <Field title="Исход"><select name="outcome" defaultValue={current?.outcome ?? undefined}><option value="win">Победа</option><option value="loss">Поражение</option></select></Field></div>
      <div className="form-row"><Field title="Базовые баллы"><input type="number" name="base" step="0.01" defaultValue={current?.base ?? 0} required /></Field>
        <Field title="Баллы судей"><input type="number" name="judge" step="0.01" defaultValue={current?.judge ?? 0} required /></Field>
        {tournament.events.map((item, i) => <Field title={item} key={item}><input type="number" min="0" max="30" name={'event-' + i} defaultValue={current?.events[item] ?? 0} required /></Field>)}</div>
      <button className="primary" disabled={busy}>Сохранить строку</button>
    </form>
    <div className="admin-list">{drafts.filter(row => row.game === game).map(row => <div key={row.playerId}>
      <strong>{data.players.find(player => player.id === row.playerId)?.nickname}</strong><span>{row.role} · {row.base} + {row.judge} б.</span>
      <button className="secondary" onClick={() => setCurrent(row)}>Исправить</button></div>)}</div>
  </div><div className="panel manage"><SectionTitle title="Публикация" detail="Выберите одну или несколько игр для пересчёта." />
    <div className="button-row">{games.map(item => <label className="check" key={item}><input type="checkbox" checked={batch.includes(item)}
      onChange={event => setBatch(event.target.checked ? [...batch, item] : batch.filter(game => game !== item))} />
      Игра {item}{published.some(row => row.game === item) ? ' · опубликована' : ''}</label>)}</div>
    <button className="primary" disabled={busy || !batch.length} onClick={() => void run({ type: 'publish', tournamentId: tournament.id, games: batch })}>Опубликовать выбранные</button>
  </div><div className="panel manage"><SectionTitle title="Замены игроков" /><button className="secondary" onClick={() => setReplace(true)}>Заменить игрока турнира</button></div>
    {replace && <Modal title="Замена игрока турнира" close={() => setReplace(false)}>
      <p>Пик и накопленные результаты сохранятся за тем же местом в составе.</p><ErrorText message={error} />
      <form className="form" onSubmit={event => {
        event.preventDefault(); const form = new FormData(event.currentTarget);
        void save({ type: 'replace', tournamentId: tournament.id, outgoing: text(form, 'outgoing'), incoming: text(form, 'incoming') })
          .then(() => setReplace(false)).catch(error => setError(error.message));
      }}><Field title="Выбывает"><select required name="outgoing"><option value="">Выберите игрока</option>
        {tournament.roster.map(item => <option key={item.playerId} value={item.playerId}>{data.players.find(player => player.id === item.playerId)?.nickname}</option>)}</select></Field>
        <Field title="Входит в состав"><select required name="incoming"><option value="">Выберите игрока</option>
          {data.players.filter(player => !participants.includes(player.id)).map(player => <option key={player.id} value={player.id}>{player.nickname}</option>)}</select></Field>
        <button className="primary" disabled={busy}>Подтвердить замену</button>
      </form>
    </Modal>}
  </>;
}
