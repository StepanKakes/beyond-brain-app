import { useEffect, useRef, useState } from 'react';
import type React from 'react';

import GlideSelect from '../bits/GlideSelect';
import Dialog from '../ui/Dialog';

import { deleteTask, patchTask, type Task, type Ukoly } from './api';
import { crumble } from '../motion/rows';

/** Úprava úkolu: v seznamu přímo v řádku, na tabuli v okně. */

export function Avatar({ person, people, me }: { person: string; people: Ukoly['people']; me: string }) {
  const p = people.find((x) => x.key === person);
  const [broken, setBroken] = useState(false);
  const name = p?.displayName || (person === 'all' ? 'Všichni' : person);
  if (person === 'all') {
    return <span className="bb-uk__av bb-uk__av--all" title="Všichni">∗</span>;
  }
  if (p?.avatar && !broken) {
    return <img className={`bb-uk__av${person === me ? ' bb-uk__av--me' : ''}`} src={p.avatar} alt={name} title={name} onError={() => setBroken(true)} />;
  }
  return (
    <span className={`bb-uk__av bb-uk__av--txt${person === me ? ' bb-uk__av--me' : ''}`} title={name}>
      {name[0]}
    </span>
  );
}

export function isoPlus(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const DUE_QUICK: { label: string; iso: () => string | null }[] = [
  { label: 'bez termínu', iso: () => null },
  { label: 'dnes', iso: () => isoPlus(0) },
  { label: 'zítra', iso: () => isoPlus(1) },
  { label: 'za týden', iso: () => isoPlus(7) },
];

/** A chip that opens a small menu; the choice applies at once. */
function Chip({ label, tone, children, open, onToggle }: { label: React.ReactNode; tone?: string; children: React.ReactNode; open: boolean; onToggle: () => void }) {
  return (
    <span className="bb-te__chipwrap">
      <button type="button" className="bb-te__chip" data-tone={tone} aria-expanded={open} onClick={onToggle}>{label}</button>
      {open && <div className="bb-te__menu" role="menu">{children}</div>}
    </span>
  );
}

/**
 * Everything about a task in one line under its words. Nothing to save:
 * every choice applies as it is made, the text saves as it is typed, a
 * click outside or Escape closes.
 */
export default function TaskEditor({ task, people, clients, onClose, onSaved, onRemove }: {
  task: Task;
  people: Ukoly['people'];
  clients: Ukoly['clients'];
  onClose: () => void;
  onSaved: () => void;
  onRemove: () => void;
}) {
  const [text, setText] = useState(task.text);
  const [cur, setCur] = useState<{ priority: Task['priority']; due: string | null; owner: string; client: string | null }>({ priority: task.priority, due: task.due, owner: task.owner, client: task.client?.slug ?? null });
  const [menu, setMenu] = useState<'due' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const textTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const apply = async (patch: Parameters<typeof patchTask>[1]) => {
    setErr(null);
    try {
      await patchTask(task.id, patch);
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Nešlo uložit');
    }
  };
  const pick = (patch: Partial<typeof cur>) => {
    setCur((c) => ({ ...c, ...patch }));
    setMenu(null);
    void apply(patch as Parameters<typeof patchTask>[1]);
  };
  // Napsaný text drží ref: časovač i zavření tak vždycky uloží poslední znak.
  const typed = useRef(task.text);
  const saved = useRef(task.text);
  const flushText = () => {
    if (textTimer.current) clearTimeout(textTimer.current);
    const next = typed.current.trim();
    if (!next || next === saved.current) return;
    saved.current = next;
    void apply({ text: next });
  };
  const onText = (v: string) => {
    setText(v);
    typed.current = v;
    if (textTimer.current) clearTimeout(textTimer.current);
    textTimer.current = setTimeout(flushText, 600);
  };

  // Click outside closes; the text is flushed first.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) { flushText(); onClose(); }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={boxRef}
      className="bb-te"
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); flushText(); onClose(); }
        if (e.key === 'Enter' && !e.shiftKey && (e.target as HTMLElement).tagName === 'TEXTAREA') { e.preventDefault(); flushText(); onClose(); }
      }}
    >
      <textarea
        id={`bb-te-text-${task.id}`}
        className="bb-te__text"
        rows={1}
        value={text}
        onChange={(e) => onText(e.target.value.replace(/\n/g, ' '))}
        onBlur={flushText}
        onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
        autoFocus
        placeholder="Co je potřeba udělat"
      />
      <div className="bb-te__chips">
        <span className="bb-te__gs" data-tone={`p${cur.priority}`}>
          <GlideSelect
            className="bb-gs"
            ariaLabel="Priorita"
            size="sm"
            menuWidth={150}
            value={String(cur.priority)}
            options={([1, 2, 3, 4] as Task['priority'][]).map((p) => ({
              value: String(p),
              label: <><i className="bb-te__flag" style={{ background: `var(--bb-p${p})` }} />P{p}{p === 1 ? ' nejvyšší' : p === 4 ? ' běžná' : ''}</>,
            }))}
            onChange={(v) => pick({ priority: Number(v) as Task['priority'] })}
          />
        </span>
        <Chip label={cur.due ? new Date(`${cur.due}T12:00:00`).toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric' }) : 'bez termínu'} tone={cur.due ? 'due' : undefined} open={menu === 'due'} onToggle={() => setMenu(menu === 'due' ? null : 'due')}>
          {DUE_QUICK.map((q) => (
            <button key={q.label} type="button" className="bb-te__opt" aria-pressed={cur.due === q.iso()} onClick={() => pick({ due: q.iso() })}>{q.label}</button>
          ))}
          <input id={`bb-te-due-${task.id}`} className="bb-te__date" type="date" value={cur.due || ''} onChange={(e) => pick({ due: e.target.value || null })} aria-label="Datum" />
        </Chip>
        <GlideSelect
          className="bb-gs"
          ariaLabel="Kdo to dělá"
          size="sm"
          menuWidth={190}
          value={cur.owner}
          options={[
            ...people.map((p) => ({ value: p.key, label: <><Avatar person={p.key} people={people} me="" />{p.displayName}</> })),
            { value: 'all', label: <><span className="bb-uk__av bb-uk__av--all">∗</span>Všichni</> },
          ]}
          onChange={(v) => pick({ owner: v })}
        />
        <GlideSelect
          className="bb-gs"
          ariaLabel="Klient"
          size="sm"
          menuWidth={210}
          value={cur.client ?? ''}
          options={[{ value: '', label: 'bez klienta' }, ...clients.map((c) => ({ value: c.slug, label: c.name }))]}
          onChange={(v) => pick({ client: v || null })}
        />
        <button type="button" className="bb-te__del" onClick={onRemove} title="Smazat úkol">smazat</button>
        {err && <span className="bb-fx__err">{err}</span>}
      </div>
    </div>
  );
}

/** Karta na tabuli je úzká, celý úkol i s poznámkou se otevře v okně. */
export function TaskDialog({ task, people, clients, onClose, onChanged }: {
  task: Task;
  people: Ukoly['people'];
  clients: Ukoly['clients'];
  onClose: () => void;
  onChanged: () => void;
}) {
  const remove = () => {
    const card = document.querySelector<HTMLElement>(`[data-row="${CSS.escape(task.id)}"]`);
    onClose();
    void Promise.all([deleteTask(task.id).catch(() => {}), crumble(card)]).then(onChanged);
  };
  return (
    <Dialog title={task.client ? task.client.name : 'Úkol'} onClose={onClose}>
      {task.virtual ? (
        <p className="bb-te__text">{task.text}</p>
      ) : (
        <TaskEditor task={task} people={people} clients={clients} onClose={onClose} onSaved={onChanged} onRemove={remove} />
      )}
      {task.note && <p className="bb-dialog__text">{task.note}</p>}
      {task.prep?.body && <p className="bb-te__prep">{task.prep.body}</p>}
    </Dialog>
  );
}
