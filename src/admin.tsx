import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Check, ClipboardList, ImagePlus, LibraryBig, Plus, Swords, Trophy, UserRound, Users, X, Zap } from 'lucide-react';
import { api, imageSrc, uploadImage } from './api.ts';
import { Empty, Modal, SectionTitle } from './common.tsx';
import { formats, stages } from './model.ts';
import type { Ability, Admin, Entry, Home, LobbyView, Player, Result, Tournament } from './model.ts';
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
  adjust: 'Баллы скорректированы', replace: 'Игрок заменён' };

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
  const [editor, setEditor] = useState<{ type: 'tournament' | 'player' | 'ability' | 'lobby'; id?: string }>();
  const [selected, setSelected] = useState<string>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(command: Command) {
    setError(''); setStatus(''); setBusy(true);
    try {
      const result = await mutate(command);
      await refresh();
      setStatus('Изменения сохранены');
      return result;
    } catch (error) { setError((error as Error).message); throw error; }
    finally { setBusy(false); }
  }
  if (!data) return <Empty text="Загружаем данные администрирования…" />;
  return <section className="admin">
    <h1>Администрирование</h1>
    <div className="admin-nav">{links.map(([id, label, Icon]) => <button key={id} className={panel === id ? 'active' : ''} onClick={() => {
      setPanel(id); setEditor(undefined); setSelected(undefined); setError(''); setStatus('');
    }}><Icon size={17} />{label}</button>)}</div>
    <ErrorText message={error} />{status && <p className="success" role="status"><Check size={16} /> {status}</p>}
    {panel === 'tournaments' && <>
      {editor?.type === 'tournament' ? <Wizard key={editor.id ?? 'new'} original={data.tournaments.find(item => item.id === editor.id)}
        data={data} save={save} done={() => setEditor(undefined)} busy={busy} /> :
        <><SectionTitle title="Турниры"><button className="primary" onClick={() => setEditor({ type: 'tournament' })}><Plus size={17} /> Новый турнир</button></SectionTitle>
          <div className="panel admin-list">{data.tournaments.map(item => <div key={item.id}><strong>{item.name}</strong><span>{item.size} игроков · {item.games} игр</span>
            <button className="secondary" onClick={() => setEditor({ type: 'tournament', id: item.id })}>Настроить</button></div>)}</div></>}
    </>}
    {panel === 'lobbies' && <><SectionTitle title="Лобби"><button className="primary" onClick={() => setEditor({ type: 'lobby' })}><Plus size={17} /> Новое лобби</button></SectionTitle>
      <div className="panel admin-list">{home.lobbies.map(item => <div key={item.id}><strong>{item.name}</strong>
        <span>{item.count}/{item.capacity} · {stages[item.stage]}</span>
        <button className="secondary" onClick={() => setSelected(selected === item.id ? undefined : item.id)}>Управлять</button></div>)}</div>
      {selected && <ManageLobby key={selected} id={selected} data={data} save={save} openRoom={openRoom} home={home} />}
    </>}
    {panel === 'players' && <><SectionTitle title="База игроков"><button className="primary" onClick={() => setEditor({ type: 'player' })}><Plus size={17} /> Добавить игрока</button></SectionTitle>
      <div className="panel admin-list">{data.players.map(item => <div key={item.id}>{item.image && <img src={imageSrc(item.image)} alt="" />}
        <strong>{item.nickname}</strong><span>{data.tournaments.filter(tournament => tournament.roster.some(entry => entry.playerId === item.id || entry.scoreIds?.includes(item.id)))
          .map(tournament => tournament.name).join(', ') || 'Без турниров'}</span>
        <button className="secondary" onClick={() => setEditor({ type: 'player', id: item.id })}>Изменить</button></div>)}</div></>}
    {panel === 'abilities' && <><SectionTitle title="Библиотека способностей"><button className="primary" onClick={() => setEditor({ type: 'ability' })}><Plus size={17} /> Добавить способность</button></SectionTitle>
      <div className="panel admin-list">{data.abilities.map(item => <div key={item.id}><strong>{item.name}</strong><span>{item.description}</span>
        <button className="secondary" onClick={() => setEditor({ type: 'ability', id: item.id })}>Изменить</button></div>)}</div></>}
    {panel === 'users' && <><SectionTitle title="Пользователи" /><div className="panel admin-list">{data.people.map(item => <div key={item.id}>
      <strong>{item.name}</strong><span>{item.admin ? 'Администратор' : 'Участник'} · лобби: {data.membershipCounts[item.id] ?? 0}</span></div>)}</div></>}
    {panel === 'results' && <Results data={data} save={save} busy={busy} />}
    {panel === 'audit' && <><SectionTitle title="Журнал действий" />{data.audit.length ? <div className="panel admin-list audit">{data.audit.map((item, i) =>
      <div key={i}><strong>{actions[item.action] ?? item.action}</strong><span>{new Date(item.time).toLocaleString('ru-RU')} · {item.actor}</span>
        <details><summary>Детали</summary><p>{item.detail}</p></details></div>)}</div> : <Empty text="Здесь появятся действия администратора" />}</>}
    {editor?.type === 'player' && <Modal title={editor.id ? 'Профиль игрока' : 'Новый игрок'} close={() => setEditor(undefined)}>
      <PlayerForm original={data.players.find(item => item.id === editor.id)} busy={busy} save={async player => {
        await save({ type: 'savePlayer', player }); setEditor(undefined);
      }} /></Modal>}
    {editor?.type === 'ability' && <Modal title={editor.id ? 'Настройка способности' : 'Новая способность'} close={() => setEditor(undefined)}>
      <AbilityForm original={data.abilities.find(item => item.id === editor.id)} busy={busy} save={async ability => {
        await save({ type: 'saveAbility', ability }); setEditor(undefined);
      }} /></Modal>}
    {editor?.type === 'lobby' && <Modal title="Новое лобби" close={() => setEditor(undefined)}>
      <LobbyForm data={data} busy={busy} save={async command => { await save(command); setEditor(undefined); }} /></Modal>}
  </section>;
}

function PlayerForm({ original, busy, save }: { original?: Player; busy: boolean; save: (player: Omit<Player, 'id'> & { id?: string }) => Promise<void> }) {
  const [image, setImage] = useState(original?.image ?? '');
  const [error, setError] = useState('');
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void save({ id: original?.id, nickname: text(data, 'nickname'), note: text(data, 'note'), image }).catch(error => setError(error.message));
  };
  return <form className="form" onSubmit={submit}><Field title="Никнейм"><input name="nickname" defaultValue={original?.nickname} required maxLength={100} /></Field>
    <Field title="Дополнительная информация"><textarea name="note" defaultValue={original?.note} maxLength={1200} /></Field>
    <ImageInput label="Основная фотография" value={image} change={setImage} /><ErrorText message={error} />
    <button className="primary" disabled={busy}>Сохранить игрока</button></form>;
}
function AbilityForm({ original, busy, save, roles, events, withName = true }: {
  original?: Ability; busy: boolean; save: (item: Omit<Ability, 'id'> & { id?: string }) => Promise<void>; roles?: string[]; events?: string[]; withName?: boolean;
}) {
  const [error, setError] = useState('');
  const [image, setImage] = useState(original?.image ?? '');
  const [condition, setCondition] = useState<Ability['condition']>(original?.condition ?? 'win');
  const options = condition === 'role' ? roles : events;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void save({ id: original?.id, name: withName ? text(data, 'name') : original!.name, description: text(data, 'description'), image, condition,
      key: text(data, 'key'), bonus: Number(data.get('bonus')), multiplier: Number(data.get('multiplier')), limit: Number(data.get('limit')) })
      .catch(error => setError(error.message));
  };
  return <form className="form" onSubmit={submit}>
    {withName && <Field title="Название"><input name="name" defaultValue={original?.name} required maxLength={100} /></Field>}
    <Field title="Описание"><textarea name="description" defaultValue={original?.description} maxLength={1200} /></Field>
    <Field title="Условие срабатывания"><select value={condition} onChange={event => setCondition(event.target.value as Ability['condition'])}>
      <option value="any">Участие</option><option value="win">Победа</option><option value="loss">Поражение</option>
      <option value="role">Роль</option><option value="event">Событие</option></select></Field>
    {(condition === 'event' || condition === 'role') && <Field title={condition === 'role' ? 'Роль' : 'Событие'}>
      {options?.length ? <select key={condition} name="key" defaultValue={original?.key} required>{options.map(item => <option key={item}>{item}</option>)}</select>
        : <input key={condition} name="key" defaultValue={original?.key} required />}</Field>}
    <div className="form-row"><Field title="Доп. баллы"><input name="bonus" type="number" min="0" max="100" step="0.01" defaultValue={original?.bonus ?? 1} required /></Field>
      <Field title="Множитель"><input name="multiplier" type="number" min="1" max="10" step="0.01" defaultValue={original?.multiplier ?? 1} required /></Field>
      <Field title="Лимит (0 — без лимита)"><input name="limit" type="number" min="0" max="100" defaultValue={original?.limit ?? 0} required /></Field></div>
    <ImageInput label="Изображение карточки" value={image} change={setImage} /><ErrorText message={error} />
    <button className="primary" disabled={busy}>Сохранить способность</button>
  </form>;
}

const steps = ['Турнир', 'Игроки', 'Способности', 'Правила', 'Предпросмотр'];
function Wizard({ original, data, save, done, busy }: { original?: Tournament; data: Admin; save: Mutation; done: () => void; busy: boolean }) {
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState<Omit<Tournament, 'id'> & { id?: string }>(original ?? {
    name: '', cover: '', description: '', start: today, end: today, games: 8, size: 12, roster: [], abilities: [], abilityCount: 1,
    roles: ['Мирный', 'Мафия', 'Шериф', 'Дон'], events: [], status: 'upcoming',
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
    <form className="form panel wizard-form" onSubmit={next}>
      {step === 0 && <><Field title="Название"><input required maxLength={100} value={form.name} onChange={event => put('name', event.target.value)} /></Field>
        <Field title="Описание"><textarea value={form.description} maxLength={1200} onChange={event => put('description', event.target.value)} /></Field>
        <ImageInput label="Обложка турнира" value={form.cover} change={value => put('cover', value)} />
        <div className="form-row"><Field title="Дата начала"><input type="date" required value={form.start} onChange={event => put('start', event.target.value)} /></Field>
          <Field title="Дата окончания"><input type="date" required value={form.end} onChange={event => put('end', event.target.value)} /></Field></div>
        <div className="form-row"><Field title="Число игр"><input type="number" min="1" max="100" required value={form.games} onChange={event => put('games', Number(event.target.value))} /></Field>
          <Field title="Число игроков"><select value={form.size} onChange={event => put('size', Number(event.target.value))}>{formats.map(item => <option key={item}>{item}</option>)}</select></Field>
          <Field title="Статус турнира"><select value={form.status} onChange={event => put('status', event.target.value as Tournament['status'])}>
            {Object.entries(displayStatus).map(([value, name]) => <option value={value} key={value}>{name}</option>)}</select></Field></div></>}
      {step === 1 && <><SectionTitle title="Состав турнира" detail={form.roster.length + ' из ' + form.size} />
        <div className="form-row"><Field title="Поиск по базе"><input value={search} onChange={event => setSearch(event.target.value)} /></Field>
          <Field title="Игрок"><select value={selected} onChange={event => setSelected(event.target.value)}><option value="">Выберите из базы</option>
            {data.players.filter(player => player.nickname.toLowerCase().includes(search.toLowerCase()) && !form.roster.some(item => item.playerId === player.id))
              .map(item => <option key={item.id} value={item.id}>{item.nickname}</option>)}</select></Field></div>
        <div className="button-row"><button type="button" className="secondary" disabled={!selected || form.roster.length >= form.size} onClick={() => {
          put('roster', [...form.roster, { playerId: selected }]); setSelected('');
        }}>Добавить в состав</button><button type="button" className="secondary" disabled={form.roster.length >= form.size} onClick={() => setDialog('player')}>Создать игрока</button></div>
        <div className="admin-list">{form.roster.map(item => <div key={item.playerId}><strong>{item.nickname || data.players.find(player => player.id === item.playerId)?.nickname}</strong>
          <button type="button" className="secondary" onClick={() => { setEntry(item); setDialog('override'); }}>Данные для турнира</button>
          <button type="button" className="icon-button" aria-label="Убрать из состава" onClick={() => put('roster', form.roster.filter(found => found !== item))}><X size={16} /></button></div>)}</div></>}
      {step === 2 && <><div className="form-row"><Field title="Способностей на игрока"><input type="number" min="0" max="4" required value={form.abilityCount}
        onChange={event => put('abilityCount', Number(event.target.value))} /></Field></div>
        <button type="button" className="secondary" onClick={() => setDialog('ability')}><Plus size={16} /> Создать способность</button>
        <div className="admin-list">{data.abilities.map(item => {
          const used = form.abilities.find(ability => ability.id === item.id);
          return <div key={item.id}><label className="check"><input type="checkbox" checked={!!used} onChange={event => put('abilities',
            event.target.checked ? [...form.abilities, item] : form.abilities.filter(ability => ability.id !== item.id))} />{item.name}</label>
            {used && <button type="button" className="secondary" onClick={() => { setSelected(item.id); setDialog('override'); }}>Условия турнира</button>}</div>;
        })}</div></>}
      {step === 3 && <Rules roles={form.roles} events={form.events} setRoles={roles => put('roles', roles)} setEvents={events => put('events', events)} />}
      {step === 4 && <div className="preview">{form.cover && <img src={imageSrc(form.cover)} alt="" />}<h3>{form.name}</h3><p>{form.description}</p>
        <dl><dt>Даты</dt><dd>{form.start} – {form.end}</dd><dt>Игроки</dt><dd>{form.roster.map(item => item.nickname || data.players.find(p => p.id === item.playerId)?.nickname).join(', ')}</dd>
          <dt>Игры</dt><dd>{form.games}</dd><dt>Способности ({form.abilityCount} на игрока)</dt><dd>{form.abilities.map(item => item.name).join(', ') || '—'}</dd>
          <dt>Роли</dt><dd>{form.roles.join(', ')}</dd><dt>События</dt><dd>{form.events.join(', ') || '—'}</dd></dl></div>}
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
function LobbyForm({ data, busy, save }: { data: Admin; busy: boolean; save: (command: Command) => Promise<void> }) {
  const [error, setError] = useState('');
  return <form className="form" onSubmit={event => {
    event.preventDefault(); const data = new FormData(event.currentTarget);
    void save({ type: 'createLobby', tournamentId: text(data, 'tournament'), name: text(data, 'name'), password: text(data, 'password'),
      capacity: Number(data.get('capacity')), mode: text(data, 'mode') as 'free' | 'exclusive' }).catch(error => setError(error.message));
  }}>
    <Field title="Турнир"><select name="tournament" required><option value="">Выберите турнир</option>{data.tournaments.filter(t => t.status !== 'completed')
      .map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
    <Field title="Название лобби"><input name="name" maxLength={100} required /></Field>
    <Field title="Пароль для вступления"><input name="password" type="password" minLength={4} maxLength={100} required autoComplete="new-password" /></Field>
    <Field title="Вместимость"><input type="number" name="capacity" defaultValue="6" min="2" max="30" required /></Field>
    <Field title="Способности"><select name="mode"><option value="free">Свободный выбор</option><option value="exclusive">Эксклюзивный драфт</option></select></Field>
    <ErrorText message={error} /><button className="primary" disabled={busy}>Создать лобби</button>
  </form>;
}
function ManageLobby({ id, data, home, save, openRoom }: { id: string; data: Admin; home: Home; save: Mutation; openRoom: (id: string) => void }) {
  const [view, setView] = useState<LobbyView>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'undo' | 'complete'>();
  const load = () => api<LobbyView>('lobbies/' + id).then(setView).catch(error => setError(error.message));
  useEffect(() => { void load(); }, [id, home, data]);
  if (!view) return error ? <ErrorText message={error} /> : null;
  const { lobby, people } = view;
  async function run(command: Command) {
    setBusy(true); setError('');
    try { await save(command); await load(); setConfirm(undefined); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  const activeDraft = lobby.stage === 'draft' || lobby.stage === 'abilities' && lobby.mode === 'exclusive';
  return <div className="panel manage"><SectionTitle title={lobby.name} detail={stages[lobby.stage]}><button className="secondary" onClick={() => openRoom(id)}>Открыть лобби</button></SectionTitle>
    <ErrorText message={error} />
    <div className="button-row">
      {lobby.stage === 'recruiting' && <button className="primary" disabled={busy} onClick={() => void run({ type: 'control', lobbyId: id, action: 'start' })}>Начать драфт</button>}
      {activeDraft && <button className="secondary" disabled={busy} onClick={() => void run({ type: 'control', lobbyId: id, action: lobby.paused ? 'resume' : 'pause' })}>
        {lobby.paused ? 'Продолжить драфт' : 'Приостановить драфт'}</button>}
      {['draft', 'abilities', 'confirmation', 'waiting'].includes(lobby.stage) && lobby.picks.length > 0 && <button className="secondary" onClick={() => setConfirm('undo')}>Отменить последний пик</button>}
      {lobby.stage === 'waiting' && <><button className="secondary" disabled={busy} onClick={() => void run({ type: 'control', lobbyId: id, action: 'reopen' })}>Открыть составы</button>
        <button className="primary" disabled={busy} onClick={() => void run({ type: 'control', lobbyId: id, action: 'begin' })}>Запустить турнир</button></>}
      {lobby.stage === 'playing' && <button className="primary" onClick={() => setConfirm('complete')}>Завершить лобби</button>}
    </div>
    <div className="admin-list">{people.map(person => <div key={person.id}><strong>{person.name}</strong>
      <span>{lobby.confirmed.includes(person.id) ? 'Состав подтверждён' : ''}</span></div>)}</div>
    {lobby.stage === 'recruiting' && <form className="form form-row" onSubmit={event => {
      event.preventDefault(); const data = new FormData(event.currentTarget);
      void run({ type: 'member', lobbyId: id, add: text(data, 'add') || undefined, remove: text(data, 'remove') || undefined });
    }}><Field title="Исключить"><select name="remove"><option value="">—</option>{people.map(person => <option value={person.id} key={person.id}>{person.name}</option>)}</select></Field>
      <Field title="Добавить"><select name="add"><option value="">—</option>{data.people.filter(person => !lobby.members.includes(person.id)).map(person =>
        <option value={person.id} key={person.id}>{person.name}</option>)}</select></Field>
      <button className="secondary" disabled={busy}>Изменить участников</button></form>}
    {['playing', 'completed'].includes(lobby.stage) && <form className="form form-row" onSubmit={event => {
      event.preventDefault(); const data = new FormData(event.currentTarget);
      void run({ type: 'adjust', lobbyId: id, userId: text(data, 'user'), points: Number(data.get('points')), reason: text(data, 'reason') });
    }}><Field title="Участник"><select name="user" required>{people.map(person => <option value={person.id} key={person.id}>{person.name}</option>)}</select></Field>
      <Field title="Корректировка"><input name="points" type="number" step="0.01" required /></Field>
      <Field title="Причина"><input name="reason" required maxLength={100} /></Field><button className="secondary" disabled={busy}>Начислить</button></form>}
    {confirm && <Modal title={confirm === 'undo' ? 'Отменить последний пик?' : 'Завершить лобби?'} close={() => setConfirm(undefined)}>
      <p>{confirm === 'undo' ? 'Драфт будет поставлен на паузу. Участникам потребуется заново подтвердить составы.' : 'Лобби перейдёт в историю участников.'}</p>
      <ErrorText message={error} /><button className="primary" disabled={busy} onClick={() => void run({ type: 'control', lobbyId: id, action: confirm })}>Подтвердить</button></Modal>}
  </div>;
}

function Results({ data, save, busy }: { data: Admin; save: Mutation; busy: boolean }) {
  const [tournamentId, setTournament] = useState(data.tournaments[0]?.id ?? '');
  const tournament = data.tournaments.find(item => item.id === tournamentId);
  return <><SectionTitle title="Результаты игр" /><Field title="Турнир"><select value={tournamentId} onChange={event => setTournament(event.target.value)}>
    <option value="">Выберите турнир</option>{data.tournaments.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></Field>
    {tournament && <ResultForms key={tournament.id} tournament={tournament} data={data} save={save} busy={busy} />}</>;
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
        <Field title="Исход"><select name="outcome" defaultValue={current?.outcome}><option value="win">Победа</option><option value="loss">Поражение</option></select></Field></div>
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
