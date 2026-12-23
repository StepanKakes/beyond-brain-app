/**
 * One task as a card on the board.
 *
 * The whole card is the target: clicking anywhere but the circle opens the
 * task. Nothing is underlined, and the state lives in the circle on the left
 * the way a to-do list does it, not in a row of buttons.
 */
import { Calendar, Sparkles } from '../icons';

import { Card, Chip, Avatar } from '../ui';
import type { Task } from '../velin/api';

const PRIORITY_LABEL: Record<number, string> = { 1: 'Nejvyšší', 2: 'Vysoká', 3: 'Střední', 4: 'Nízká' };

export function TaskCard({
  task, person, onOpen, onToggle, onDragStart, onDragEnd, dragging,
}: {
  task: Task;
  /** Whose it is, when the column is not the person (the board by state). */
  person?: { key: string; displayName: string; avatar?: string };
  onOpen: () => void;
  onToggle: (next: Task['state']) => void;
  onDragStart?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
  dragging?: boolean;
}) {
  const done = task.state === 'done';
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
    <Card onClick={onOpen} dragging={dragging} draggable={!task.virtual} onDragStart={onDragStart} onDragEnd={onDragEnd} className={`bb-tc${done ? ' bb-tc--done' : ''}`}>
      {task.client && (
        <div className="bb-tc__head">
          <span className="bb-tc__from">{task.client.name}</span>
          {aside}
        </div>
      )}
      <div className="bb-tc__top">
        <button
          type="button"
          className={`bb-tc__chk bb-tc__chk--p${task.priority}${task.state !== 'none' ? ` bb-tc__chk--${task.state}` : ''}`}
          aria-label={done ? 'Vrátit' : 'Hotovo'}
          title={done ? 'Vrátit' : 'Levým hotovo, pravým pracuje se'}
          onClick={(e) => { e.stopPropagation(); onToggle(done ? 'none' : 'done'); }}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onToggle(task.state === 'work' ? 'none' : 'work'); }}
        />
        <p className={`bb-tc__t${done ? ' bb-tc__t--done' : ''}`}>{task.text}</p>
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
