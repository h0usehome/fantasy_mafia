import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { Aperture, ArrowUpRight, CircleDot, Crosshair, Eye, Flame, Gem, Layers, Orbit, Shield, Sparkles, Target, Trophy, X, Zap } from 'lucide-react';
import { imageSrc } from './api.ts';
import type { Ability, Person } from './model.ts';

export const colors = ['#efa0a0', '#e8b7a4', '#f1c4bd', '#e59aa5', '#d4a09c', '#f4d4c7'];
export const fmt = (value: number) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value);
const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });
export function shortDate(date: string) {
  const time = Date.parse(date);
  return Number.isFinite(time) ? dateFormat.format(time) : 'Дата уточняется';
}
export const personName = (people: Person[], id: string) => people.find(person => person.id === id)?.name ?? 'Участник';

export function Avatar({ person, index = 0 }: { person?: Person; index?: number }) {
  const color = colors[((index % colors.length) + colors.length) % colors.length];
  return person?.avatar ? <img className="avatar" src={person.avatar} alt="" />
    : <span className="avatar" style={{ color, backgroundColor: color + '24' }}>{person?.name?.slice(0, 1) ?? '?'}</span>;
}
export function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} aria-labelledby={titleId} className="modal" onCancel={event => { event.preventDefault(); close(); }}>
    <div className="modal-title"><h2 id={titleId}>{title}</h2><button autoFocus className="icon-button" aria-label="Закрыть" onClick={close}><X size={21} /></button></div>
    {children}
  </dialog>;
}
export function Empty({ text, children }: { text: string; children?: ReactNode }) {
  return <div className="empty"><Layers size={27} /><p>{text}</p>{children}</div>;
}
const glyphs = [Flame, Target, Eye, Orbit, Crosshair, Shield, Gem, Zap, Sparkles, Aperture, CircleDot];
export function AbilityArt({ ability, index }: { ability: Ability; index: number }) {
  const Glyph = glyphs[index % glyphs.length];
  return <div className="ability-art" style={{ color: colors[index % colors.length] }}>
    {ability.image ? <img src={imageSrc(ability.image)} alt="" /> : <><div className="ability-diamond" /><Glyph size={41} strokeWidth={1.45} /></>}
  </div>;
}
export function AbilityCard({ ability, index, chosen, select, disabled }: {
  ability: Ability; index: number; chosen?: string; select?: () => void; disabled?: boolean;
}) {
  return <article className={'ability-card ' + (chosen ? 'claimed' : '')}>
    <AbilityArt ability={ability} index={index} />
    <div className="ability-copy"><strong>{ability.name}</strong>{ability.copy && ability.copy > 1 && <small>Копия {ability.copy}</small>}<p>{ability.description}</p>
      <span className="bonus">{ability.effect ? '+' + fmt(ability.effect.type === 'fixed_bonus' ? ability.effect.amount : ability.effect.amount * 100) + (ability.effect.type === 'fixed_bonus' ? ' б.' : '%') : (ability.bonus ? '+' + fmt(ability.bonus) + ' б.' : '') + (ability.multiplier > 1 ? ' ×' + fmt(ability.multiplier) : '')}</span>
      {ability.limit > 0 && <small> · до {ability.limit} раз</small>}
      {chosen && <p className="muted">Выбрано: {chosen}</p>}
      {select && !chosen && <button className="small-button" disabled={disabled} onClick={select}>Выбрать <ArrowUpRight size={14} /></button>}
    </div>
  </article>;
}
export function SectionTitle({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  return <div className="section-title"><div><h2>{title}</h2>{detail && <p>{detail}</p>}</div>{children}</div>;
}
export function Brand() {
  return <div className="brand"><div className="brand-icon"><Trophy size={20} strokeWidth={2.2} /></div><div>MAFIA<span>FANTASY</span></div></div>;
}
