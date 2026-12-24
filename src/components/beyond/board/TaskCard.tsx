/**
 * One task as a card on the board.
 *
 * The whole card is the target: clicking anywhere but the circle opens the
 * task. Nothing is underlined, and the state lives in the circle on the left
 * the way a to-do list does it, not in a row of buttons.
 */
import { useRef } from 'react';

import { Calendar, Sparkles } from '../icons';

import { Card, Chip, Avatar } from '../ui';
import type { Task } from '../velin/api';
import PixelCheck from '../motion/PixelCheck';
import { useRow } from '../motion/RowMotion';

const PRIORITY_LABEL: Record<number, string> = { 1: 'Nejvyšší', 2: 'Vysoká', 3: 'Střední', 4: 'Nízká' };

export function TaskCard({
  task, person, onOpen, onToggle, onDragStart, onDragEnd, dragging,
}: {
  task: Task;
  /** Whose it is, when the column is not the person (the board by state). */
  person?: { key: string; displayName: string; avatar?: string };
  onOpen: () => void;
  onToggle: (next: Task['state'], played: Promise<void>) => void;
  onDragStart?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
  dragging?: boolean;
}) {
  const done = task.state === 'done';
  const row = useRow();
  const mark = useRef<HTMLButtonElement>(null);
  const state = row.ticking ? 'done' : task.state;
  const toggle = (next: Task['state']) => {
    if (!row.ticking) onToggle(next, next === 'done' ? row.tick(mark.current) : row.fold());
  };
  const aside = (
    <>
      {task.dueLabel && (
        <span className={`bb-tc__due${task.dueKind ? ` bb-tc__due--${task.dueKind}` : ''}`}>
          <Calendar size={11} />{task.dueLabel}
        </span>
      )}
      {person && <Avatar name={person.displayName} src={person.avatar} size={18} />}
    </>
  );
  return (
    <Card box={row.ref} data-row={task.id} onClick={onOpen} dragging={dragging} draggable={!task.virtual} onDragStart={onDragStart} onDragEnd={onDragEnd} className={`bb-tc${done ? ' bb-tc--done' : ''}${row.ticking ? ' is-ticking' : ''}`}>
      {task.client && (
        <div className="bb-tc__head">
          <span className="bb-tc__from">{task.client.name}</span>
          {aside}
        </div>
      )}
      <div className="bb-tc__top">
        <button
          ref={mark}
          type="button"
          className={`bb-tc__chk bb-tc__chk--p${task.priority}${state !== 'none' ? ` bb-tc__chk--${state}` : ''}`}
          aria-label={done ? 'Vrátit' : 'Hotovo'}
          title={done ? 'Vrátit' : 'Levým hotovo, pravým pracuje se'}
          onClick={(e) => { e.stopPropagation(); toggle(done ? 'none' : 'done'); }}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); toggle(task.state === 'work' ? 'none' : 'work'); }}
        >
          {state === 'done' && <PixelCheck cell={1.5} arriving={row.ticking} />}
        </button>
        <p className={`bb-tc__t${done ? ' bb-tc__t--done' : ''}`}><span className="bb-strike">{task.text}</span></p>
      </div>
      <div className="bb-tc__meta">
        {!done && task.priority <= 2 && (
          <Chip tone={task.priority === 1 ? 'p1' : 'p2'}><i className="bb-tag" />{PRIORITY_LABEL[task.priority]}</Chip>
        )}
        {task.state === 'work' && <Chip tone="work"><i className="bb-tag bb-tag--work" />Dělá se</Chip>}
        {task.prep && <Chip icon={<Sparkles size={12} />}>Podklad</Chip>}
        {!task.client && (task.dueLabel || person) && <span className="bb-tc__aside">{aside}</span>}
      </div>
    </Card>
  );
}

/** A person's head at the top of their column. */
export function PersonHead({ person, me }: { person: { key: string; displayName: string; avatar?: string }; me: string }) {
  return <Avatar name={person.displayName} src={person.avatar} size={22} dim={person.key !== me} />;
}
