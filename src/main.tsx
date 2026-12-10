import { useCallback, useEffect, useRef, useState, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, CalendarDays, ChevronDown, ChevronRight, CircleUserRound, Clock3, Flag, LayoutGrid, LockKeyhole, Radio, Settings2, Swords, Trophy, Users, WifiOff } from 'lucide-react';
import { act, api, ApiError, imageSrc, loadHome, subscribe, telegramBack } from './api.ts';
import type { Connection } from './api.ts';
import type { Command } from '../server/game.ts';
import { Avatar, Brand, Empty, Modal, SectionTitle, fmt, shortDate } from './common.tsx';
import { defaultNotifications, stages } from './model.ts';
import type { Admin, Home, LobbySummary, LobbyView } from './model.ts';
import { Room } from './room.tsx';
import '@fontsource-variable/manrope';
import './style.css';

const AdminPanel = lazy(() => import('./admin.tsx').then(module => ({ default: module.AdminPanel })));

type Page = 'my' | 'tournaments' | 'profile' | 'admin';
const navigation = [['my', 'Мои фэнтези', Swords], ['tournaments', 'Турниры', Trophy], ['profile', 'Профиль', CircleUserRound]] as const;
type Route = { page: Page; lobby?: string };
function currentRoute(): Route {
  const params = new URLSearchParams(location.search);
  const requested = params.get('page');
  const page = (requested === 'history' ? 'profile' : requested) as Page;
  return { page: page && ['my', 'tournaments', 'profile', 'admin'].includes(page) ? page : 'my', lobby: params.get('lobby') || undefined };
}
function App() {
  const [home, setHome] = useState<Home>();
  const [route, setRoute] = useState<Route>(currentRoute);
  const [visited, setVisited] = useState(() => location.search.length > 0);
  const [extra, setExtra] = useState<LobbyView>();
  const [admin, setAdmin] = useState<Admin>();
  const [connection, setConnection] = useState<Connection>('connecting');
  const [loadError, setLoadError] = useState('');
  const [slowStart, setSlowStart] = useState(false);
  const [roomError, setRoomError] = useState('');
  const [joining, setJoining] = useState<LobbySummary>();
  const [joinError, setJoinError] = useState('');
  const [busy, setBusy] = useState(false);
  const [actingUser, setActingUser] = useState('');
  const refreshNumber = useRef(0);
  const homeRef = useRef<Home | undefined>(undefined);

  const refresh = useCallback(async () => {
    const request = ++refreshNumber.current;
    const next = await loadHome(!homeRef.current);
    if (request === refreshNumber.current) {
      homeRef.current = next;
      setHome(next);
      setLoadError('');
    }
  }, []);
  function go(page: Page, lobby?: string, replace = false) {
    const params = new URLSearchParams({ page });
    if (lobby) params.set('lobby', lobby);
    window.history[replace ? 'replaceState' : 'pushState'](null, '', '?' + params.toString());
    setVisited(true);
    setRoute({ page, lobby });
    setExtra(undefined);
    setActingUser('');
    setRoomError('');
    window.scrollTo(0, 0);
  }
  const boot = useCallback(() => {
    setLoadError('');
    setSlowStart(false);
    const timer = window.setTimeout(() => setSlowStart(true), 3500);
    void refresh().catch(error => setLoadError(error.message)).finally(() => window.clearTimeout(timer));
  }, [refresh]);
  useEffect(boot, [boot]);
  useEffect(() => {
    function back() { setVisited(true); setRoute(currentRoute()); setExtra(undefined); setRoomError(''); }
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  useEffect(() => {
    if (!home || home.demo || !route.lobby && route.page === 'my') return;
    return telegramBack(() => go(route.lobby ? route.page : 'my', undefined, true));
  }, [home?.demo, route.page, route.lobby]);
  useEffect(() => {
    if (!home) return;
    const first = home.rooms.find(view => view.lobby.stage === 'draft');
    if (!visited && first) go('my', first.lobby.id, true);
  }, [home, visited]);
  const meId = home?.me.id;
  useEffect(() => {
    const current = homeRef.current;
    if (!current) return;
    setConnection('connecting');
    return subscribe(current, setConnection, refresh);
  }, [meId, refresh]);
  const refreshAdmin = useCallback(async () => { setAdmin(await api<Admin>('admin')); }, []);
  useEffect(() => {
    if (route.page === 'admin' && home?.me.admin) void refreshAdmin().catch(error => setRoomError(error.message));
  }, [route.page, home, refreshAdmin]);
  useEffect(() => {
    if (!route.lobby || !home || home.rooms.some(view => view.lobby.id === route.lobby)) return;
    let active = true;
    void api<LobbyView>('lobbies/' + encodeURIComponent(route.lobby)).then(room => {
      if (active) { setExtra(room); setRoomError(''); }
    }).catch(error => {
      if (!active) return;
      if (error instanceof ApiError && (error.status === 403 || error.status === 404)) go('my', undefined, true);
      setExtra(undefined);
      setRoomError(error.message);
    });
    return () => { active = false; };
  }, [route.lobby, home]);

  const mutate = async (command: Command) => {
    const result = await act(command);
    // If the response to a pick is lost, the dialog can retry the same request ID.
    await refresh().catch(() => setConnection('offline'));
    return result;
  };
  async function switchUser(id: string) {
    setBusy(true);
    const previous = sessionStorage.getItem('mf-demo-user');
    sessionStorage.setItem('mf-demo-user', id);
    try {
      await refresh();
      setAdmin(undefined);
      if (route.page === 'admin' && !homeRef.current?.me.admin) go('my');
      if (route.lobby && !homeRef.current?.rooms.some(view => view.lobby.id === route.lobby) && !homeRef.current?.me.admin) {
        const existing = homeRef.current?.lobbies.find(lobby => lobby.id === route.lobby);
        if (existing) go('tournaments');
      }
    } catch (error) {
      if (previous) sessionStorage.setItem('mf-demo-user', previous);
      else sessionStorage.removeItem('mf-demo-user');
      setRoomError((error as Error).message);
    } finally { setBusy(false); }
  }
  if (!home) return <div className="loading"><Brand />{loadError ? <><p role="alert">{loadError}</p><button className="primary" onClick={boot}>Повторить</button></>
    : <div role="status"><p>Открываем приложение…</p>
      {slowStart && <small>Первое открытие после перерыва может занять около минуты.</small>}
    </div>}</div>;
  const { me } = home;
  const room = route.lobby ? home.rooms.find(item => item.lobby.id === route.lobby) ?? (extra?.lobby.id === route.lobby ? extra : undefined) : undefined;
  const roomActor = me.role === 'owner' && room?.tournament.test
    ? room.people.find(person => person.test && person.id === actingUser) : undefined;
  const roomMutation = (command: Command) => mutate(roomActor && ['pick', 'assign', 'confirm'].includes(command.type)
    ? { ...command, actingUserId: roomActor.id } as Command : command);
  const active = home.rooms.filter(view => view.lobby.stage !== 'completed');
  const completed = home.rooms.filter(view => view.lobby.stage === 'completed');
  const openLobby = (item: LobbySummary) => {
    if (item.canJoin) {
      setJoinError('');
      setJoining(item);
    } else go(route.page, item.id);
  };
  return <div className="app-shell">
    <aside className="sidebar">
      <button className="brand-button" onClick={() => go('my')} aria-label="Mafia Fantasy, мои фэнтези"><Brand /></button>
      <div className="nav-caption">Игровое меню</div>
      <nav>{navigation.map(([id, text, Icon]) => <button key={id} className={route.page === id ? 'active' : ''} onClick={() => go(id)}><Icon size={19} />{text}</button>)}
        {me.admin && <button className={route.page === 'admin' ? 'active' : ''} onClick={() => go('admin')}><Settings2 size={19} /> Админка</button>}</nav>
      <div className="sidebar-bottom"><Avatar person={me} /><div><strong>{me.name}</strong><span>{me.admin ? 'Администратор' : 'Участник'}</span></div></div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <div className="mobile-brand"><Brand /></div><div className="top-title">Игровая арена</div>
        <div className="top-right">
          <div className={'connection ' + connection} role="status">{connection === 'offline' ? <WifiOff size={15} /> : <Radio size={15} />}
            <span>{connection === 'online' ? 'В сети' : connection === 'offline' ? 'Нет соединения' : 'Подключение…'}</span></div>
          {home.demo ? <label className="demo-selector"><span>Демо</span>
            <select value={me.id} disabled={busy} onChange={event => void switchUser(event.target.value)} aria-label="Тестовый пользователь">
              {home.people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select><ChevronDown size={14} /></label>
          : <Avatar person={me} />}
        </div>
      </header>
      <main className="page">
        {connection === 'offline' && <div className="offline-banner" role="status"><WifiOff size={17} /> Связь потеряна. Действия в драфте недоступны до восстановления.</div>}
        {room && !roomError ? <>{me.role === 'owner' && room.tournament.test && room.people.some(person => person.test) &&
          <label className="field panel test-selector"><span>Ходить за тестового менеджера</span><select value={roomActor?.id ?? ''} onChange={event => setActingUser(event.target.value)}>
            <option value="">Владелец · просмотр</option>{room.people.filter(person => person.test).map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select></label>}
          <Room key={room.lobby.id + '/' + (roomActor?.id ?? me.id)} view={room} me={roomActor ?? me} mutate={roomMutation}
            online={connection === 'online'} back={() => go(route.page)} onLeave={() => go('my')} /></>
          : route.lobby ? <Empty text={roomError || 'Открываем лобби…'}><button className="secondary" onClick={() => go('my')}>Мои фэнтези</button></Empty>
          : <>
            {roomError && <p className="error" role="alert">{roomError}</p>}
            {route.page === 'my' && <MyFantasy active={active} meId={me.id} open={id => go('my', id)} tour={() => go('tournaments')} />}
            {route.page === 'tournaments' && <Tournaments home={home} open={openLobby} />}
            {route.page === 'profile' && <section className="profile"><h1 className="page-title">Профиль</h1><div className="panel profile-panel"><Avatar person={me} /><div><h2>{me.name}</h2>
              <p>{me.admin ? 'Администратор' : 'Участник'}</p></div></div><div className="team-metrics">
                <div><Swords size={20} /><span>Активные фэнтези</span><strong>{active.length}</strong></div>
                <div><Flag size={20} /><span>Завершено</span><strong>{completed.length}</strong></div>
                <div><Trophy size={20} /><span>Первые места</span><strong>{completed.filter(view => view.publishedGames && view.standings.find(score => score.userId === me.id)?.place === 1).length}</strong></div>
              </div><SectionTitle title="История фэнтези" />{completed.length > 0 ? <div className="lobby-cards">{completed.map(view =>
                <LobbyTile key={view.lobby.id} view={view} meId={me.id} open={() => go('profile', view.lobby.id)} />)}</div>
                : <Empty text="Здесь появятся завершённые фэнтези" />}
              {!home.demo && <Preferences key={JSON.stringify(me.notifications)} me={me} save={mutate} />}</section>}
            {route.page === 'admin' && (me.admin ? <Suspense fallback={<Empty text="Открываем админку…" />}><AdminPanel home={home} data={admin} refresh={refreshAdmin} mutate={mutate} openRoom={id => go('admin', id)} /></Suspense>
              : <Empty text="Для этого раздела нужны права администратора" />)}
          </>}
      </main>
    </div>
    <nav className="bottom-nav" aria-label="Основное меню">{navigation.map(([id, title, Icon]) => <button key={id} className={route.page === id ? 'active' : ''} onClick={() => go(id)}>
      <Icon size={20} /><span>{title}</span></button>)}
      {me.admin && <button className={route.page === 'admin' ? 'active' : ''} onClick={() => go('admin')}><Settings2 size={20} /><span>Админка</span></button>}</nav>
    {joining && <Modal title={'Вступить в «' + joining.name + '»'} close={() => setJoining(undefined)}>
      <form className="form" onSubmit={event => {
        event.preventDefault();
        const password = new FormData(event.currentTarget).get('password') as string;
        setBusy(true); setJoinError('');
        void mutate({ type: 'join', lobbyId: joining.id, password }).then(() => { go('my', joining.id); setJoining(undefined); })
          .catch(error => setJoinError(error.message)).finally(() => setBusy(false));
      }}><label className="field"><span>Пароль лобби</span><input name="password" type="password" required autoComplete="off" maxLength={100} /></label>
        {joinError && <p className="error" role="alert">{joinError}</p>}
        <button className="primary" disabled={busy}>Вступить</button></form>
    </Modal>}
  </div>;
}
function Preferences({ me, save }: { me: Home['me']; save: (command: Command) => Promise<unknown> }) {
  const [values, setValues] = useState(me.notifications ?? defaultNotifications);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const labels = { new_tournament: 'Новые турниры', draft_turn: 'Мой ход в драфте', standings_update: 'Обновление таблицы', final_results: 'Итоги турнира' } as const;
  async function run(command: Command, success: string) {
    setBusy(true);
    setMessage('');
    try { await save(command); setMessage(success); }
    catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="panel manage"><SectionTitle title="Уведомления Telegram" />
    <form className="form" onSubmit={event => { event.preventDefault(); void run({ type: 'preferences', notifications: values }, 'Настройки сохранены'); }}>
      {(Object.keys(labels) as (keyof typeof labels)[]).map(key => <label className="check" key={key}>
        <input type="checkbox" checked={values[key]} onChange={event => setValues({ ...values, [key]: event.target.checked })} />{labels[key]}
      </label>)}
      <div className="button-row"><button className="primary" disabled={busy}>Сохранить настройки</button>
        {me.role === 'owner' && <button className="secondary" type="button" disabled={busy} onClick={() => void run({ type: 'testNotice' }, 'Проверка поставлена в очередь')}>Проверить уведомление</button>}</div>
      {message && <p role="status">{message}</p>}
    </form></section>;
}
function MyFantasy({ active, meId, open, tour }: { active: LobbyView[]; meId: string; open: (id: string) => void; tour: () => void }) {
  const order = [...active].sort((a, b) => Number(myTurn(b, meId)) - Number(myTurn(a, meId)));
  return <><SectionTitle title="Мои фэнтези"><button className="secondary" onClick={tour}><LayoutGrid size={17} /> Все турниры</button></SectionTitle>
    {order.length ? <div className="lobby-cards">{order.map(view => <LobbyTile key={view.lobby.id} view={view} meId={meId} open={() => open(view.lobby.id)} />)}</div>
      : <Empty text="У вас пока нет активных фэнтези"><button className="primary" onClick={tour}>Найти лобби <ArrowRight size={16} /></button></Empty>}</>;
}
function myTurn(view: LobbyView, meId: string) {
  const { lobby } = view;
  if (lobby.paused) return false;
  const [order, index] = lobby.stage === 'draft' ? [lobby.playerOrder, lobby.picks.length] : lobby.stage === 'abilities' && lobby.mode === 'exclusive'
    ? [lobby.abilityOrder, lobby.abilityPicks.length] : [[], 0];
  if (!order.length) return false;
  const pos = index % order.length;
  return order[Math.floor(index / order.length) % 2 ? order.length - pos - 1 : pos] === meId;
}
function LobbyTile({ view, meId, open }: { view: LobbyView; meId: string; open: () => void }) {
  const { lobby, tournament } = view;
  const score = view.standings.find(row => row.userId === meId);
  const highlight = myTurn(view, meId);
  const confirmed = lobby.confirmed.includes(meId);
  const team = lobby.picks.filter(pick => pick.userId === meId).map(pick => {
    const player = view.players.find(item => item.slot === pick.itemId);
    const skills = lobby.assignments[meId]?.[pick.itemId]?.map(id => view.abilities.find(item => item.id === id)?.name).filter(Boolean);
    return { id: pick.itemId, name: player?.nickname, skills };
  });
  const action = highlight ? 'Перейти к пику' : lobby.stage === 'confirmation' && !confirmed ? 'Подтвердить состав' :
    lobby.stage === 'playing' || lobby.stage === 'completed' ? 'Посмотреть таблицу' : 'Открыть лобби';
  return <article className="lobby-tile"><img className="cover-photo" src={imageSrc(tournament.cover || '/media/arena.webp')} alt="" />
    <span className={'badge ' + (highlight ? 'highlight' : '')}>{highlight ? 'Ваш ход' : stages[lobby.stage]}</span>
    <h2>{tournament.name}</h2><p>{lobby.name}</p>
    <div className="tile-meta"><span><Users size={15} />{lobby.members.length}/{lobby.capacity}</span>
      {view.publishedGames > 0 && <span><Trophy size={15} />{score?.place} место · {fmt(score?.total ?? 0)} б.</span>}</div>
    {!!team.length && <ul className="tile-roster">{team.map(player => <li key={player.id}>{player.name}
      {player.skills?.length ? <small>{player.skills.join(', ')}</small> : null}</li>)}</ul>}
    <button className={highlight ? 'primary' : 'secondary'} onClick={open}>{action} <ArrowRight size={16} /></button>
  </article>;
}
function Tournaments({ home, open }: { home: Home; open: (item: LobbySummary) => void }) {
  const [filter, setFilter] = useState('all');
  const filters = [['all', 'Все'], ['upcoming', 'Предстоящие'], ['active', 'Активные'], ['completed', 'Завершённые']];
  const manager = (id: string) => home.me.role || home.me.manages?.includes(id) || home.demo && home.me.admin;
  const shown = home.tournaments.filter(tournament => !tournament.archived && (filter === 'all' || tournament.status === filter));
  return <><h1 className="page-title">Турниры</h1><div className="filters">{filters.map(([id, text]) => <button key={id} onClick={() => setFilter(id)} className={filter === id ? 'active' : ''}>{text}</button>)}</div>
    {!shown.length && <Empty text="В этой категории пока нет турниров" />}
    {shown.map(tournament => <article className="panel tournament-tile" key={tournament.id}>
      <div className="tournament-cover"><img className="cover-photo" src={imageSrc(tournament.cover || '/media/arena.webp')} alt="" />
        <span className="badge">{tournament.test ? 'Тестовый турнир' : tournament.draft ? 'Черновик' : filters.find(([id]) => id === tournament.status)?.[1]}</span><h2>{tournament.name}</h2><p>{tournament.description}</p>
        <div className="arena-meta"><span><CalendarDays size={16} />{shortDate(tournament.start)}{tournament.start !== tournament.end && tournament.end ? ' – ' + shortDate(tournament.end) : ''}</span>
          <span><Users size={16} />{tournament.size} игроков</span></div>
      </div>
      <div className="tournament-lobbies">{home.lobbies.filter(lobby => lobby.tournamentId === tournament.id).map(lobby => <div key={lobby.id}>
        <div className="turn-icon">{lobby.stage === 'recruiting' ? <LockKeyhole size={17} /> : <Clock3 size={17} />}</div>
        <div><strong>{lobby.name}</strong><small>{stages[lobby.stage]} · {lobby.count}/{lobby.capacity}</small></div>
        <button className="secondary" disabled={!lobby.canJoin && !lobby.joined && !manager(lobby.tournamentId) && !lobby.spectator}
          onClick={() => open(lobby)}>{lobby.canJoin ? 'Вступить' : lobby.joined || manager(lobby.tournamentId) ? 'Открыть' : lobby.spectator ? 'Смотреть' : 'Набор закрыт'}
          <ChevronRight size={16} /></button></div>)}
        {!home.lobbies.some(item => item.tournamentId === tournament.id) && <p className="muted">Лобби пока нет</p>}
      </div>
    </article>)}</>;
}

createRoot(document.getElementById('root')!).render(<App />);
