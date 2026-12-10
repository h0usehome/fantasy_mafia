import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CalendarDays, Check, ChevronRight, Clock3, Download, Flag, ListOrdered, LogOut, Medal, Pause, Search, Share2, Swords, Trophy, Users, Zap } from 'lucide-react';
import { abilitySequence, bonusModes, playerSequence, stages } from './model.ts';
import type { Assignment, LobbyView, Person, TournamentPlayer } from './model.ts';
import type { Command } from '../server/game.ts';
import { AbilityCard, Avatar, Empty, fmt, Modal, personName, SectionTitle, shortDate } from './common.tsx';
import { imageSrc, shareInTelegram } from './api.ts';
import { createPoster } from './poster.ts';

type Mutate = (command: Command) => Promise<unknown>;
type RoomTab = 'game' | 'team' | 'standings' | 'history' | 'teams' | 'players' | 'bonuses';

export function Room({ view, me, mutate, online, back, onLeave }: {
  view: LobbyView; me: Person; mutate: Mutate; online: boolean; back: () => void; onLeave: () => void;
}) {
  const [tab, setTab] = useState<RoomTab>('game');
  const { lobby, tournament } = view;
  const isDraft = lobby.stage === 'draft' || lobby.stage === 'abilities' && lobby.mode === 'exclusive';
  const isLineup = ['abilities', 'confirmation', 'waiting'].includes(lobby.stage) && !isDraft;
  const current = isDraft ? (lobby.stage === 'draft' ? playerSequence(lobby, tournament.size)[lobby.picks.length]
    : abilitySequence(lobby, tournament.abilityCount)[lobby.abilityPicks.length]) : '';
  const playing = lobby.stage === 'playing' || lobby.stage === 'completed';
  const member = lobby.members.includes(me.id);
  const recruiting = lobby.stage === 'recruiting';
  const hasBonuses = (lobby.abilityCount ?? tournament.abilityCount) > 0;
  const tabs: [RoomTab, string][] = [];
  if (recruiting) {
    tabs.push(['game', 'Лобби']);
    if (member) {
      tabs.push(['players', 'Игроки']);
      if (hasBonuses) tabs.push(['bonuses', 'Бонусы']);
      tabs.push(['standings', 'Таблица']);
    }
  } else {
    if (!playing) tabs.push(['game', isDraft ? 'Драфт' : 'Состав']);
    if (!playing && member && !isLineup) tabs.push(['team', 'Моя команда']);
    tabs.push(['standings', 'Таблица']);
    if (playing) {
      tabs.push(['teams', 'Составы']);
      if (member) tabs.push(['team', 'Моя команда']);
    }
    if (!view.spectator) tabs.push(['history', 'История пиков']);
  }
  const panel = tabs.some(([id]) => id === tab) ? tab : tabs[0][0];
  return <>
    <button className="crumb" onClick={back}><ArrowLeft size={14} /> Мои фэнтези <ChevronRight size={13} /><span>{lobby.name}</span></button>
    <header className={'arena' + (isDraft || isLineup ? ' arena-compact' : '')}><img className="cover-photo" src={imageSrc(tournament.cover || '/media/arena.webp')} alt="" />
      <div className="arena-content">
        <div className={'hero-status ' + (lobby.paused ? 'paused' : '')}><span />{lobby.paused ? 'Драфт на паузе' : stages[lobby.stage]}</div>
        <h1>{tournament.name}</h1>
        <div className="arena-meta"><span><Trophy size={16} /> {lobby.name}</span><span><Users size={16} /> {lobby.members.length} из {lobby.capacity}</span>
          <span><CalendarDays size={16} /> {shortDate(tournament.start)}{tournament.start !== tournament.end && tournament.end ? ' – ' + shortDate(tournament.end) : ''}</span>
          <span><Zap size={16} /> {hasBonuses ? bonusModes[lobby.mode] : bonusModes.none}</span></div>
      </div>
    </header>
    <div className="room-tabs" aria-label="Разделы лобби">
      {tabs.map(([id, title]) =>
        <button key={id} className={panel === id ? 'selected' : ''} aria-current={panel === id ? 'page' : undefined} onClick={() => setTab(id)}>{title}</button>)}
    </div>
    {panel === 'game' && isDraft && <Draft key={lobby.stage} view={view} me={me} current={current} online={online} mutate={mutate} />}
    {panel === 'game' && isLineup && (member
      ? <Lineup key={JSON.stringify(lobby.assignments[me.id])} view={view} me={me} mutate={mutate} online={online} />
      : <LobbyTeams view={view} />)}
    {panel === 'game' && lobby.stage === 'recruiting' && <LobbyCheckIn view={view} me={me}
      member={member && !me.test} mutate={mutate} online={online} onLeave={onLeave} />}
    {panel === 'players' && <section><SectionTitle title="Игроки турнира" detail={view.players.length + ' в пуле драфта'} />
      <div className="players-grid">{view.players.map(player => <PlayerCard key={player.slot} player={player} />)}</div></section>}
    {panel === 'bonuses' && <section><SectionTitle title="Бонусы в лобби" detail={bonusModes[lobby.mode]} />
      <div className="abilities-grid">{view.abilities.map((ability, index) => <AbilityCard key={ability.id} ability={ability} index={index} />)}</div></section>}
    {panel === 'team' && <Team view={view} me={me} />}
    {panel === 'standings' && <Standings view={view} me={me} />}
    {panel === 'history' && !view.spectator && <History view={view} />}
    {panel === 'teams' && <LobbyTeams view={view} />}
  </>;
}
function LobbyCheckIn({ view, me, member, mutate, online, onLeave }: {
  view: LobbyView; me: Person; member: boolean; mutate: Mutate; online: boolean; onLeave: () => void;
}) {
  const { lobby } = view;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmLeave, setConfirmLeave] = useState(false);
  const ready = lobby.ready ?? [];
  const checkedIn = ready.includes(me.id);
  async function act(command: Command) {
    setError('');
    setBusy(true);
    try {
      await mutate(command);
      if (command.type === 'leave') onLeave();
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="check-in">
    <SectionTitle title="Участники лобби" detail="Когда все места заняты и участники готовы, драфт начнётся автоматически.">
      <span className="badge" role="status">Готовы {ready.length} из {lobby.capacity}</span>
    </SectionTitle>
    {member && <div className="check-in-actions">
      <button className={checkedIn ? 'secondary' : 'primary'} aria-pressed={checkedIn}
        disabled={busy || !online} onClick={() => void act({ type: 'setReady', lobbyId: lobby.id, ready: !checkedIn })}>
        <Check size={17} />{checkedIn ? 'Снять готовность' : 'Готов'}
      </button>
      <button className="secondary leave-lobby" disabled={busy || !online}
        onClick={() => { setError(''); setConfirmLeave(true); }}><LogOut size={16} />Выйти из лобби</button>
    </div>}
    {error && !confirmLeave && <p className="error" role="alert">{error}</p>}
    <LobbyTeams view={view} />
    {confirmLeave && <Modal title="Выйти из лобби?" close={() => setConfirmLeave(false)}>
      <p>Твоё место освободится. Вступить снова можно, пока идёт набор.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="button-row"><button className="secondary" onClick={() => setConfirmLeave(false)}>Остаться</button>
        <button className="primary" disabled={busy || !online}
          onClick={() => void act({ type: 'leave', lobbyId: lobby.id })}>Выйти</button></div>
    </Modal>}
  </section>;
}

function Draft({ view, me, current, online, mutate }: {
  view: LobbyView; me: Person; current: string; online: boolean; mutate: Mutate;
}) {
  const { lobby, players, abilities, people, tournament } = view;
  const abilityDraft = lobby.stage === 'abilities';
  const picks = abilityDraft ? lobby.abilityPicks : lobby.picks;
  const sequence = abilityDraft ? abilitySequence(lobby, tournament.abilityCount) : playerSequence(lobby, tournament.size);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'available' | 'picked'>('all');
  const [choice, setChoice] = useState<{ id: string; title: string; requestId: string; expectedTurn: number }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const yourTurn = current === me.id;
  const enabled = yourTurn && !lobby.paused && online;
  const picked = new Map(picks.map(pick => [pick.itemId, pick.userId]));
  const round = Math.floor(picks.length / lobby.members.length) + 1;
  const queue = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = queue.current;
    const step = container?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!container || !step) return;
    const frame = container.getBoundingClientRect();
    const tile = step.getBoundingClientRect();
    if (tile.right > frame.right || tile.left < frame.left) {
      container.scrollLeft += tile.left - frame.left - 8;
    }
  }, [picks.length]);
  const choose = (id: string, title: string) => {
    setChoice({ id, title, requestId: crypto.randomUUID(), expectedTurn: lobby.turn });
    setError('');
  };
  const confirm = async () => {
    if (!choice) return;
    setBusy(true);
    setError('');
    try {
      await mutate({ type: 'pick', lobbyId: lobby.id, itemId: choice.id, expectedTurn: choice.expectedTurn,
        requestId: choice.requestId, phase: abilityDraft ? 'abilities' : 'draft' });
      setChoice(undefined);
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  };
  const matches = (id: string, name: string) => name.toLowerCase().includes(query.trim().toLowerCase()) &&
    (filter === 'all' || (filter === 'picked') === picked.has(id));
  const filteredPlayers = players.filter(player => matches(player.slot, player.nickname));
  const filteredAbilities = abilities.filter(ability => matches(ability.id, ability.name));
  const available = (abilityDraft ? abilities : players).length - picks.length;
  return <>
    <section className="draft-strip" aria-labelledby="draft-queue">
      <div className="queue-heading"><div><ListOrdered size={20} /><h2 id="draft-queue">Очередь пиков</h2><span>Раунд {round} из {Math.ceil(sequence.length / lobby.members.length)}</span></div>
        <span className="progress-label"><b>{picks.length}/{sequence.length}</b> пиков <progress max={sequence.length} value={picks.length} /></span></div>
      <div className="queue" ref={queue} tabIndex={0} aria-label="Полная последовательность пиков">
        {sequence.map((id, index) => <div key={index} className={'queue-step ' + (index === picks.length ? 'current' : index < picks.length ? 'passed' : '')}
          aria-current={index === picks.length ? 'step' : undefined}>
          <span className="step-num">{index < picks.length ? <Check size={13} /> : String(index + 1).padStart(2, '0')}</span>
          <Avatar person={people.find(person => person.id === id)} index={people.findIndex(person => person.id === id)} />
          <span>{personName(people, id)}{id === me.id && index === picks.length && <small>Вы</small>}</span>
        </div>)}
      </div>
    </section>
    <div className={'turn-bar ' + (yourTurn && !lobby.paused ? 'your-turn' : '')} aria-live="polite">
      <div className="turn-icon">{lobby.paused ? <Pause size={20} /> : yourTurn ? <Zap size={20} fill="currentColor" /> : <Clock3 size={20} />}</div>
      <div><strong>{lobby.paused ? 'Драфт приостановлен' : yourTurn ? 'Ваш ход' : 'Ход участника «' + personName(people, current) + '»'}</strong>
        <span>{lobby.paused ? 'Администратор возобновит выбор' : yourTurn ? 'Выберите ' + (abilityDraft ? 'способность' : 'игрока в команду') : 'Очередь обновится после выбора'}</span></div>
      {yourTurn && !lobby.paused && <div className="live-label"><span /> Пик {picks.length + 1}</div>}
    </div>
    <div className="draft-layout">
      <section className="pool">
        <SectionTitle title={abilityDraft ? 'Пул способностей' : 'Пул игроков'} detail={available + ' из ' + (available + picks.length) + ' доступно'}>
          <label className="search"><Search size={17} /><input value={query} onChange={event => setQuery(event.target.value)}
            placeholder={abilityDraft ? 'Найти способность' : 'Поиск по нику'} aria-label={abilityDraft ? 'Найти способность' : 'Поиск по нику'} /></label>
        </SectionTitle>
        <div className="filters">{([['all', 'Все'], ['available', 'Доступные'], ['picked', 'Выбранные']] as const).map(([id, label]) =>
          <button key={id} className={filter === id ? 'active' : ''} onClick={() => setFilter(id)}>{label}{id === 'available' && <span>{available}</span>}</button>)}</div>
        {abilityDraft ? <div className="abilities-grid">{filteredAbilities.map(item => <AbilityCard key={item.id}
          ability={item} index={abilities.indexOf(item)} chosen={picked.has(item.id) ? personName(people, picked.get(item.id)!) : undefined}
          disabled={!enabled} select={() => choose(item.id, item.name)} />)}</div>
          : <div className="players-grid">{filteredPlayers.map(player => <PlayerCard key={player.slot} player={player}
            chosen={picked.has(player.slot) ? personName(people, picked.get(player.slot)!) : undefined}
            enabled={enabled} select={() => choose(player.slot, player.nickname)} />)}</div>}
        {!(abilityDraft ? filteredAbilities.length : filteredPlayers.length) && <Empty text="Подходящих карточек пока нет" />}
      </section>
      <aside className="side-feed"><LobbyTeams view={view} current={current} />
        <div className="panel recent"><h3><Clock3 size={17} /> Последние пики</h3>
          {picks.length ? picks.slice(-4).reverse().map(pick => <div className="recent-row" key={pick.requestId}>
            <span>{personName(people, pick.userId)} <ArrowRight size={12} /></span><strong>{abilityDraft ? abilities.find(item => item.id === pick.itemId)?.name : players.find(player => player.slot === pick.itemId)?.nickname}</strong>
          </div>) : <p className="muted">Здесь появятся первые пики</p>}</div>
      </aside>
    </div>
    {choice && <Modal title={'Выбрать «' + choice.title + '»?'} close={() => { if (!busy) setChoice(undefined); }}>
      <p>После подтверждения начнётся следующий ход.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="modal-actions"><button className="secondary" onClick={() => setChoice(undefined)} disabled={busy}>Отмена</button>
        <button className="primary" onClick={() => void confirm()} disabled={busy || !online}>{busy ? 'Сохраняем…' : 'Подтвердить пик'}</button></div>
    </Modal>}
  </>;
}

function PlayerCard({ player, chosen, enabled, select }: { player: TournamentPlayer; chosen?: string; enabled?: boolean; select?: () => void }) {
  return <article className={'player-card ' + (chosen ? 'picked' : '')}>
    <div className="player-photo">{player.image ? <img src={imageSrc(player.image)} alt="" /> : <span>{player.nickname[0]}</span>}
      {chosen && <div className="taken"><Check size={13} /> Выбран</div>}</div>
    <div className="player-info"><h3>{player.nickname}</h3>{player.note && <span>{player.note}</span>}
      {chosen ? <div className="picked-by">{chosen}</div> : select &&
        <button className="pick-button" aria-label={'Выбрать ' + player.nickname} disabled={!enabled} onClick={select}>Выбрать <ArrowRight size={15} /></button>}</div>
  </article>;
}
function LobbyTeams({ view, current }: { view: LobbyView; current?: string }) {
  const { lobby, people, players, tournament } = view;
  const recruiting = lobby.stage === 'recruiting';
  const order = lobby.playerOrder.length ? lobby.playerOrder : lobby.members;
  return <div className="panel team-feed">{!recruiting && <h3><Users size={18} /> Составы команд</h3>}
    {!order.length && <p className="muted">В лобби пока нет участников.</p>}
    {order.map(id => {
      const team = lobby.picks.filter(pick => pick.userId === id).map(pick => players.find(player => player.slot === pick.itemId));
      return <div className={'feed-row ' + (id === current ? 'active' : '')} key={id}>
        <Avatar person={people.find(person => person.id === id)} index={lobby.members.indexOf(id)} />
        <div><strong>{personName(people, id)}{id === current && <span className="inline-status">Выбирает</span>}</strong>
          {!recruiting && <small>{team.length ? team.map(player => {
            const skills = (lobby.assignments[id]?.[player?.slot ?? ''] ?? []).map(slot => view.abilities.find(ability => ability.id === slot)?.name).filter(Boolean);
            return player?.nickname + (skills.length ? ' (' + skills.join(', ') + ')' : '');
          }).join(' · ') : '—'}</small>}</div>
        {recruiting ? (lobby.ready?.includes(id) ? <span className="ready-state"><Check size={14} /> Готов</span>
          : <span className="team-count">Ожидаем</span>)
          : <span className="team-count">{team.length}/{(lobby.teamSize ?? Math.floor(tournament.size / order.length))}</span>}
      </div>;
    })}
  </div>;
}

function Lineup({ view, me, mutate, online }: { view: LobbyView; me: Person; mutate: Mutate; online: boolean }) {
  const { lobby, tournament, players, abilities } = view;
  const assigned = lobby.assignments[me.id] ?? {};
  const [draft, setDraft] = useState<Assignment>(assigned);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [slotPicker, setSlotPicker] = useState<{ slot: string; nickname: string; index: number }>();
  const team = lobby.picks.filter(pick => pick.userId === me.id).map(pick => players.find(player => player.slot === pick.itemId)!);
  const allowed = lobby.mode === 'free' ? abilities : abilities.filter(ability => lobby.abilityPicks.some(pick => pick.userId === me.id && pick.itemId === ability.id));
  const confirmed = lobby.confirmed.includes(me.id);
  const dirty = JSON.stringify(draft) !== JSON.stringify(assigned);
  const count = lobby.abilityCount ?? tournament.abilityCount;
  const ready = team.every(player => (draft[player.slot]?.filter(Boolean).length ?? 0) === count);
  function change(slot: string, index: number, value: string) {
    setDraft(current => {
      const next = structuredClone(current);
      const old = next[slot]?.[index] ?? '';
      for (const [key, ids] of Object.entries(next)) {
        const position = value ? ids.indexOf(value) : -1;
        if (position >= 0) next[key][position] = old;
      }
      (next[slot] ??= [])[index] = value;
      return next;
    });
  }
  async function save(confirm: boolean) {
    setBusy(true);
    setError('');
    try {
      if (dirty) await mutate({ type: 'assign', lobbyId: lobby.id,
        assignments: Object.fromEntries(Object.entries(draft).map(([slot, list]) => [slot, list.filter(Boolean)])), confirm });
      else if (confirm) await mutate({ type: 'confirm', lobbyId: lobby.id });
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  return <section>
    <SectionTitle title="Мой состав" detail={!count ? 'Проверьте игроков и подтвердите состав.' : lobby.mode === 'free'
      ? 'Выберите бонусы под фото. Каждый бонус можно взять один раз.' : 'Распределите бонусы, полученные на драфте.'}>
      <span className="badge">{lobby.confirmed.length}/{lobby.members.length} подтвердили</span>
    </SectionTitle>
    <div className="lineup-grid">{team.map(player => <article className="lineup-card" key={player.slot}>
      <div className="player-photo">{player.image ? <img src={imageSrc(player.image)} alt="" /> : <span>{player.nickname[0]}</span>}</div>
      <div className="lineup-copy"><h3>{player.nickname}</h3>
        {Array.from({ length: count }, (_, index) => {
          const item = allowed.find(ability => ability.id === draft[player.slot]?.[index]);
          const name = item ? item.name + (item.copy && item.copy > 1 ? ' · копия ' + item.copy : '') : 'Выбрать бонус';
          return <button type="button" className={'lineup-slot ' + (item ? 'assigned' : '')} key={index}
            aria-label={player.nickname + ' · бонус ' + (index + 1) + ' · ' + name}
            onClick={() => setSlotPicker({ slot: player.slot, nickname: player.nickname, index })}>
            <Zap size={16} /><span>{name}</span><ChevronRight size={15} /></button>;
        })}</div></article>)}</div>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="lineup-actions">
      {dirty && <button className="secondary" onClick={() => void save(false)} disabled={busy || !online}>Сохранить</button>}
      <button className="primary" onClick={() => void save(true)} disabled={!ready || busy || !online || confirmed && !dirty}>
        {confirmed && !dirty ? 'Состав подтверждён' : 'Подтвердить состав'}</button>
    </div>
    {slotPicker && <Modal title={'Бонус для ' + slotPicker.nickname} close={() => setSlotPicker(undefined)}>
      <div className="abilities-grid bonus-picker">{allowed.map(item => {
        const current = draft[slotPicker.slot]?.[slotPicker.index] === item.id;
        const used = !current && Object.values(draft).some(items => items.includes(item.id));
        return <AbilityCard key={item.id} ability={item} index={abilities.indexOf(item)}
          chosen={current ? 'этот слот' : used ? 'в другом слоте' : undefined}
          select={() => { change(slotPicker.slot, slotPicker.index, item.id); setSlotPicker(undefined); }} />;
      })}</div>
      {draft[slotPicker.slot]?.[slotPicker.index] && <div className="modal-actions"><button className="secondary" onClick={() => {
        change(slotPicker.slot, slotPicker.index, ''); setSlotPicker(undefined);
      }}>Снять бонус</button></div>}
    </Modal>}
  </section>;
}

function Team({ view, me }: { view: LobbyView; me: Person }) {
  const { lobby, players, standings, abilities, publishedGames } = view;
  const hasBonuses = (lobby.abilityCount ?? view.tournament.abilityCount) > 0;
  const team = lobby.picks.filter(pick => pick.userId === me.id).map(pick => players.find(player => player.slot === pick.itemId)!);
  const score = standings.find(row => row.userId === me.id);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const canShare = typeof navigator.canShare === 'function' && typeof navigator.share === 'function';
  async function poster(share: boolean) {
    setError('');
    setBusy(true);
    try {
      const file = await createPoster(view, me.id);
      if (share && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: 'Mafia Fantasy' });
          return;
        } catch (error) {
          if ((error as Error).name === 'AbortError') return;
        }
      }
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      if ((error as Error).name !== 'AbortError') setError((error as Error).message);
    } finally { setBusy(false); }
  }
  function shareTeam() {
    const roster = team.map(player => {
      const skills = (lobby.assignments[me.id]?.[player.slot] ?? []).map(id => abilities.find(ability => ability.id === id)?.name).filter(Boolean);
      return player.nickname + (skills.length ? ' — ' + skills.join(', ') : '');
    });
    shareInTelegram([view.tournament.name + ' · ' + lobby.name, ...roster,
      ...(publishedGames && score ? [score.place + ' место · ' + fmt(score.total) + ' б.'] : [])].join('\n'), lobby.id);
  }
  return <section>
    <SectionTitle title="Моя команда"  >
      {team.length > 0 && <div className="button-row">
        <button className="primary" disabled={busy} onClick={() => void poster(false)}><Download size={16} /> Постер команды</button>
        <button className="secondary" onClick={shareTeam}><Share2 size={16} /> В Telegram</button>
        {canShare && <button className="secondary" aria-label="Поделиться постером" disabled={busy} onClick={() => void poster(true)}><Share2 size={16} /></button>}</div>}
    </SectionTitle>
    {error && <p className="error" role="alert">{error}</p>}
    {!team.length && <Empty text="После первого пика здесь появится ваша команда" />}
    {team.length > 0 && <>
      <div className="team-metrics team-overview"><div><Trophy size={20} /><span>Результат</span><strong>{publishedGames ? fmt(score?.total ?? 0) : '—'}</strong></div>
        <div><Medal size={20} /><span>Место в лобби</span><strong>{publishedGames ? score?.place : '—'}</strong></div>
        <div><Flag size={20} /><span>Исходные</span><strong>{publishedGames ? fmt(score?.base ?? 0) : '—'}</strong></div>
        {hasBonuses && <div><Zap size={20} /><span>Бонусы</span><strong>{publishedGames ? fmt(score?.bonus ?? 0) : '—'}</strong></div>}</div>
      <div className="results-cards">{team.map(player => {
        const detail = score?.players.find(item => item.slot === player.slot);
        return <article className="result-card" key={player.slot}>
          <div className="player-photo">{player.image ? <img src={imageSrc(player.image)} alt="" /> : <span>{player.nickname.slice(0, 1)}</span>}</div><div className="result-copy"><h3>{player.nickname}</h3>
          {hasBonuses && <p className="muted">{(lobby.assignments[me.id]?.[player.slot] ?? []).map(id => abilities.find(item => item.id === id)?.name).filter(Boolean).join(', ') || 'Бонусы не назначены'}</p>}
          <strong>{publishedGames ? fmt(detail?.total ?? 0) + ' б.' : '—'}</strong> {hasBonuses && publishedGames > 0 && <span className="bonus">+{fmt(detail?.bonus ?? 0)} от бонусов</span>}
          {detail && detail.lines.length > 0 && <details><summary>Начисления</summary>{detail.lines.map(line => <div className="score-detail" key={line.game}>
            Игра {line.game} · база {fmt(line.base)} · судьи {fmt(line.judge)}
            {line.bonuses.map(item => <small key={item.name}> {item.name} +{fmt(item.points)}</small>)}</div>)}</details>}</div>
        </article>;
      })}</div>
    </>}
  </section>;
}
function Standings({ view, me }: { view: LobbyView; me: Person }) {
  const { lobby, people, publishedGames, standings, players, abilities } = view;
  const [expanded, setExpanded] = useState<string[]>([]);
  const points = (value: number) => publishedGames ? fmt(value) : '—';
  const name = (slot: string) => players.find(player => player.slot === slot)?.nickname ?? 'Игрок';
  return <section><SectionTitle title="Общий зачёт" detail={publishedGames ? 'Опубликовано игр: ' + publishedGames + (view.publication ? ' · версия ' + view.publication : '') : 'Баллы появятся после публикации результатов.'} />
    {standings.length ? <table className="score-table" aria-label="Общий зачёт">
      <colgroup><col /><col /><col /><col /></colgroup>
      <thead><tr><th scope="col">Команда</th><th scope="col">Баллы за игру</th><th scope="col">Бонусные баллы</th><th scope="col">Сумма</th></tr></thead>
      {standings.map(score => {
        const open = expanded.includes(score.userId);
        const content = <><span className="score-place">{publishedGames ? score.place : '—'}</span><span>{personName(people, score.userId)}
          {score.userId === me.id && <small>Твоя команда</small>}</span></>;
        return <tbody key={score.userId} className={score.userId === me.id ? 'mine' : ''}>
          <tr className="score-team"><th scope="row">
            {score.players.length ? <button className="score-toggle" type="button" aria-expanded={open} onClick={() => setExpanded(current =>
              open ? current.filter(id => id !== score.userId) : [...current, score.userId])}>{content}<ChevronRight size={13} /></button>
              : <span className="score-toggle">{content}</span>}</th>
            <td>{points(score.base ?? score.total - score.bonus - score.adjustments.reduce((sum, item) => sum + item.points, 0))}</td>
            <td>{points(score.bonus)}</td><td>{points(score.total)}</td>
          </tr>
          {open && score.players.map(row => <tr key={row.slot} className="score-player"><th scope="row">{name(row.slot)}</th>
            <td>{points(row.base ?? row.total - row.bonus)}</td><td>{points(row.bonus)}</td><td>{points(row.total)}</td></tr>)}
          {open && publishedGames > 0 && <tr className="score-detail-row"><td colSpan={4}><details>
            <summary>Начисления по партиям</summary>
            {score.players.map(row => <div className="score-detail" key={row.slot}><b>{name(row.slot)}</b>
              {(lobby.assignments[score.userId]?.[row.slot] ?? []).map(id => <small key={id}>{abilities.find(item => item.id === id)?.name}</small>)}
              {row.lines.map(line => <small key={line.game}>Игра {line.game} · за игру {fmt(line.source ?? (line.base + line.judge))} · бонусы {fmt(line.bonus)}
                {line.bonuses.length ? ' (' + line.bonuses.map(item => item.name + ' +' + fmt(item.points)).join(', ') + ')' : ''}</small>)}</div>)}
            {score.adjustments.map(item => <div className="score-detail" key={item.id}>{item.reason} · {fmt(item.points)} б.</div>)}
          </details></td></tr>}
        </tbody>;
      })}</table>
      : <Empty text="Таблица появится после вступления участников" />}
  </section>;
}
function History({ view }: { view: LobbyView }) {
  const { lobby, people, players, abilities } = view;
  return <section><SectionTitle title="История пиков" />
    {!lobby.picks.length && <Empty text="В лобби пока нет пиков" />}
    <div className="panel history-list">{[...lobby.picks.map(pick => ({ ...pick, ability: false })), ...lobby.abilityPicks.map(pick => ({ ...pick, ability: true }))]
      .map((pick, i) => <div key={pick.requestId}><span>{String(i + 1).padStart(2, '0')}</span>
        {pick.ability ? <Zap size={16} /> : <Swords size={16} />}
        <strong>{personName(people, pick.userId)}</strong><ArrowRight size={14} />
        <b>{pick.ability ? abilities.find(item => item.id === pick.itemId)?.name : players.find(player => player.slot === pick.itemId)?.nickname}</b>
        <time dateTime={pick.time}>{new Date(pick.time).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}</time></div>)}</div>
  </section>;
}
