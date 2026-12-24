import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';

import { authenticatedFetch } from '../../../utils/api';
import PixelField, { Px } from '../bits/PixelField';
import { Tabs } from '../ui';
import BoardPage from '../board/BoardPage';

import {
  createQuick,
  deleteTask,
  fetchMozekItem,
  fetchUkoly,
  fetchVelin,
  parseQuick,
  patchTask,
  patchObsah,
  prepAct,
  type QuickParse,
  type QuickToken,
  type Task,
  type Ukoly,
  type Velin,
} from './api';
import { Empty, LiveCall, formatTime, usePolled } from './bits';
import TaskEditor, { Avatar, isoPlus } from './TaskEditor';
import { askWhy } from '../ui/ask';
import StoryViewer from './StoryViewer';
import PixelCheck from '../motion/PixelCheck';
import { RowMotion, useRow } from '../motion/RowMotion';
import TabSlide from '../motion/TabSlide';
import PixelNumber from '../bits/PixelNumber';
import { PixelState, severityKind } from '../bits/PixelMarks';
import { AllDone } from '../bits/SleepingBrain';

/**
 * Beyond Brain — the morning screen.
 *
 * One list of what has to happen today, the calls and the warnings beside it. A task carries a priority (the colour of its
 * circle), a state (left click: done, right click: in progress), who owns it
 * and who put it there. When the brain has already prepared something for a
 * task (a message, a draft, a rule change) it sits under the task and goes
 * out with one click.
 */

type Props = {
  onOpenClient: (slug: string) => void;
  onOpenCalls: () => void;
  onOpenChat: () => void;
};

const DATE_FMT: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' };
const ORDER: Record<Task['state'], number> = { work: 0, none: 1, done: 2 };
const DUE: Record<Task['dueKind'], number> = { over: 0, today: 1, '': 2 };

function sortTasks(list: Task[]): Task[] {
  return list.slice().sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.priority - b.priority || DUE[a.dueKind] - DUE[b.dueKind]);
}

/** What kind of thing the brain prepared, in one word. */
function prepKind(kind: string, prep: { images?: string[] | null; clip?: string | null }): string {
  if (kind === 'obsah') return prep.clip ? 'Reel' : prep.images?.length ? 'Stories' : 'Obsah';
  if (kind === 'navrh') return 'Návrh';
  return 'Podklad';
}

function Prep({ task, onDone, onOpenFile }: { task: Task; onDone: () => void; onOpenFile: (path: string) => void }) {
  const prep = task.prep;
  const [busy, setBusy] = useState<string | null>(null);
  // Which slide the story opens on; null means the viewer is closed.
  const [viewAt, setViewAt] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [diff, setDiff] = useState<{ removed: string[]; added: string[] } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [clipUrl, setClipUrl] = useState<string | null>(null);
  // A cut moment plays inside the proposal once it is opened.
  useEffect(() => {
    if (!prep?.clip || !expanded || clipUrl) return;
    let cancelled = false;
    authenticatedFetch(prep.clip)
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => { if (b && !cancelled) setClipUrl(URL.createObjectURL(b)); })
      .catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prep?.clip, expanded]);
  useEffect(() => () => { if (clipUrl) URL.revokeObjectURL(clipUrl); }, [clipUrl]);
  if (!prep) return null;
  const body = prep.body || '';
  const long = body.length > 160 || body.includes('\n');

  const run = async (action: string, path?: string) => {
    setErr(null);
    setBusy(action);
    try {
      const id = Number(prep.ref);
      if (action === 'obsah-schvalit') await patchObsah(String(prep.ref), { state: 'schvaleno' });
      else if (action === 'obsah-zahodit') {
        const why = await askWhy();
        if (why === null) { setBusy(null); return; }
        await patchObsah(String(prep.ref), { state: 'zahozeno', ...(why.trim() ? { note: `zahozeno: ${why.trim()}` } : {}) });
      }
      else if (action === 'mozek-schvalit') await prepAct(`/agent/mozek/${id}/schvalit`);
      else if (action === 'mozek-zahodit') await prepAct(`/agent/mozek/${id}/zahodit`);
      else if (action === 'mozek-diff') {
        if (diff) setDiff(null);
        else {
          const m = await fetchMozekItem(id);
          if (m) {
            const a = new Set((m.before || '').split('\n'));
            const b = new Set(m.after.split('\n'));
            setDiff({ removed: [...a].filter((l) => l.trim() && !b.has(l)), added: [...b].filter((l) => l.trim() && !a.has(l)) });
          }
        }
        setBusy(null);
        return;
      } else if (action === 'open-file' && path) {
        onOpenFile(path);
        setBusy(null);
        return;
      }
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'nešlo');
    } finally {
      setBusy(null);
    }
  };

  // The card already says it once; a second copy of the same sentence is
  // noise, not information.
  const firstLine = body.split('\n')[0]?.trim() || '';
  const echoesTitle = !expanded && firstLine.length > 0 && task.text.trim().endsWith(firstLine);
  return (
    <div className={`bb-uk__prep${expanded ? ' bb-uk__prep--open' : ''}`} onClick={(e) => e.stopPropagation()} role="presentation">
      <div className="bb-uk__ph">
        <span className="bb-uk__kind">{prepKind(prep.kind, prep)}</span>
      </div>
      {expanded ? (
        <div className="bb-uk__pb bb-uk__pb--full">{body}</div>
      ) : echoesTitle ? null : (
        <button type="button" className={`bb-uk__pb${prep.kind === 'navrh' ? ' bb-uk__pb--navrh' : ''}`} onClick={() => long && setExpanded(true)}>
          {body.split('\n').filter((l) => l.trim() !== '…').join('\n').trim()}
        </button>
      )}
      {expanded && clipUrl && (
        <div className="bb-uk__clip"><video src={clipUrl} controls playsInline preload="metadata" /></div>
      )}
      {prep.images && prep.images.length > 0 && (
        <div className="bb-uk__imgs">
          {prep.images.map((src, i) => (
            <button key={src} type="button" className="bb-uk__img" title={`Slide ${i + 1} z ${prep.images!.length}, otevřít jako stories`} onClick={() => setViewAt(i)}>
              <img src={src} alt={`Slide ${i + 1}`} loading="lazy" />
            </button>
          ))}
        </div>
      )}
      {viewAt != null && prep.images && prep.images.length > 0 && (
        <StoryViewer images={prep.images} startAt={viewAt} when="teď" onClose={() => setViewAt(null)} />
      )}
      {diff && (
        <pre className="bb-uk__diff">
          {diff.removed.map((l) => `− ${l}`).concat(diff.added.map((l) => `+ ${l}`)).join('\n') || '(jen přesuny řádků)'}
        </pre>
      )}
      <div className="bb-uk__pa">
        {prep.link && (
          <a className="bb-pill bb-pill--sm" href={prep.link.url} target="_blank" rel="noreferrer">{prep.link.label}</a>
        )}
        {long && (
          <button type="button" className="bb-pill bb-pill--sm" onClick={() => setExpanded((v) => !v)}>
            {expanded ? 'Sbalit' : 'Celý text'}
          </button>
        )}
        {prep.actions.map((a) => (
          <button
            key={a.action}
            type="button"
            className={`bb-pill bb-pill--sm${a.primary ? ' bb-pill--primary' : ''}`}
            disabled={busy != null}
            onClick={() => void run(a.action, a.path)}
          >
            {a.action === 'mozek-diff' && diff ? 'Skrýt změnu' : a.label}
          </button>
        ))}
        {err && <span className="bb-uk__err">{err}</span>}
      </div>
    </div>
  );
}

/**
 * A task's words with its links live. The brain writes URLs and brain paths
 * into task text; clicking one used to open the editor, because the whole
 * line was a button. Now the line is still clickable, the links inside it
 * are their own targets, and a brain path opens in the document panel.
 */
const LINK_RE = /(https?:\/\/[^\s<>()"']+)|((?:[\w.@-]+\/)+[\w.@-]+\.(?:md|json|txt|csv|pdf|png|jpg|mp4))/g;

function Linkify({ text, onOpenFile }: { text: string; onOpenFile?: (path: string) => void }) {
  const out: React.ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const m of text.matchAll(LINK_RE)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const raw = m[0];
    // Trailing punctuation belongs to the sentence, not to the address.
    const trimmed = raw.replace(/[.,;:!?)\]]+$/, '');
    const tail = raw.slice(trimmed.length);
    n += 1;
    if (m[1]) {
      out.push(
        <a
          key={`l${n}`}
          className="bb-uk__lnk"
          href={trimmed}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
        >
          {trimmed}
        </a>,
      );
    } else if (onOpenFile) {
      out.push(
        <button
          key={`f${n}`}
          type="button"
          className="bb-uk__lnk"
          onClick={(e) => { e.stopPropagation(); onOpenFile(trimmed); }}
        >
          {trimmed}
        </button>,
      );
    } else {
      out.push(trimmed);
    }
    if (tail) out.push(tail);
    last = at + raw.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

/** Než dorazí úkoly: stejná karta a řádky, jen místo textu čtverečky. */
function TasksWaiting() {
  return (
    <PixelField label="Čtu úkoly">
      <div className="bb-uk__group">
        <div className="bb-uk__gh"><Px w={64} /></div>
        <div className="bb-uk__box">
          {[[62, 88], [44, 118], [71, 76], [53, 100], [38, 94], [66, 82]].map(([title, meta]) => (
            <div key={title} className="bb-uk__row">
              <Px w={17} h={17} className="bb-uk__wchk" />
              <div className="bb-uk__wait">
                <Px w={`${title}%`} />
                <Px w={meta} h={5} />
              </div>
              <Px w={35} h={5} className="bb-uk__wchk" />
            </div>
          ))}
        </div>
      </div>
    </PixelField>
  );
}

function TaskRow({ task, people, clients, me, onState, onRemove, onReload, onOpenFile, onOpenClient }: {
  task: Task;
  people: Ukoly['people'];
  clients: Ukoly['clients'];
  me: string;
  onState: (task: Task, next: Task['state'], played?: Promise<void>) => void;
  onRemove: (task: Task, played?: Promise<void>) => void;
  onReload: () => void;
  onOpenFile: (path: string) => void;
  onOpenClient: (slug: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const createdBy = String(task.createdBy || '');
  const by = createdBy === 'agent' || createdBy.includes('-') ? 'od brainu' : createdBy && createdBy !== task.owner ? `zadal ${people.find((p) => p.key === createdBy)?.displayName || createdBy}` : null;
  const row = useRow();
  const mark = useRef<HTMLButtonElement>(null);
  const state = row.ticking ? 'done' : task.state;
  // Na server to jde hned, seznam se přeskládá, až se odškrtnutí dohraje.
  const fire = (next: Task['state']) => {
    if (row.ticking) return;
    onState(task, next, next === 'done' ? row.tick(mark.current) : row.fold());
  };
  const drop = () => onRemove(task, row.crumble());
  if (editing && !task.virtual) {
    return (
      <div ref={row.ref} className="bb-uk__row bb-uk__row--edit">
        <TaskEditor task={task} people={people} clients={clients} onClose={() => setEditing(false)} onSaved={onReload} onRemove={drop} />
      </div>
    );
  }
  return (
    <div
      ref={row.ref}
      className={`bb-uk__row${row.ticking ? ' is-ticking' : ''}${task.state === 'work' ? ' bb-uk__row--work' : task.state === 'done' ? ' bb-uk__row--done' : ''}`}
      role={task.virtual ? undefined : 'button'}
      tabIndex={task.virtual ? undefined : 0}
      onClick={task.virtual ? undefined : () => setEditing(true)}
      onKeyDown={task.virtual ? undefined : (e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setEditing(true); }
      }}
    >
      <button
        ref={mark}
        type="button"
        className={`bb-uk__chk bb-uk__chk--p${task.priority}${state !== 'none' ? ` bb-uk__chk--${state}` : ''}`}
        aria-label={task.state === 'done' ? 'Vrátit' : 'Hotovo (pravé tlačítko: pracuje se)'}
        title={task.state === 'done' ? 'Vrátit' : 'Levým hotovo, pravým pracuje se'}
        onClick={(e) => { e.stopPropagation(); fire(task.state === 'done' ? 'none' : 'done'); }}
        onContextMenu={(e) => {
          e.preventDefault();
          fire(task.state === 'work' ? 'none' : 'work');
        }}
      >
        {state === 'done' && <PixelCheck arriving={row.ticking} />}
      </button>
      <div className="bb-uk__body">
        <div className="bb-uk__t"><span className="bb-strike"><Linkify text={task.text} onOpenFile={onOpenFile} /></span></div>
        <div className="bb-uk__meta" onClick={(e) => e.stopPropagation()} role="presentation">
          {task.client && (
            <button type="button" className="bb-uk__who" onClick={() => task.client && onOpenClient(task.client.slug)} title="Otevřít klienta">
              {task.client.name}
            </button>
          )}
          {task.note && <span><Linkify text={task.note} onOpenFile={onOpenFile} /></span>}
          {by && <span className={by === 'od brainu' ? 'bb-uk__brain' : ''}>{by}</span>}
          {!task.virtual && (
            <button type="button" className="bb-uk__x" onClick={drop} aria-label="Smazat úkol">
              smazat
            </button>
          )}
        </div>
      </div>
      <span className="bb-uk__end">
        {task.dueLabel && <span className={`bb-uk__due${task.dueKind ? ` bb-uk__due--${task.dueKind}` : ''}`}>{task.dueLabel}</span>}
        <Avatar person={task.owner} people={people} me={me} />
      </span>
      {task.state !== 'done' && task.prep && <Prep task={task} onDone={onReload} onOpenFile={onOpenFile} />}
    </div>
  );
}

const DAY_WORDS = new Set(['dnes', 'zitra', 'pozitri', 'pondeli', 'po', 'utery', 'ut', 'streda', 'st', 'ctvrtek', 'ct', 'patek', 'pa', 'sobota', 'so', 'nedele', 'ne']);
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/**
 * What the browser can tell on its own, before the server answers: priority,
 * day words, a date, an @person. Clients need the server (Czech declension
 * against the client list), so their colour arrives a beat later.
 */
function localTokens(value: string, people: Ukoly['people']): QuickToken[] {
  const out: QuickToken[] = [];
  let i = -1;
  for (const m of value.matchAll(/\S+/g)) {
    i += 1;
    const w = m[0];
    const f = fold(w).replace(/[.,!?]+$/, '');
    if (/^(?:p|!)[1-4]$/.test(f)) out.push({ i, word: w, kind: 'priority' });
    else if (DAY_WORDS.has(f) || /^\d{1,2}\.\d{1,2}\.?$/.test(f)) out.push({ i, word: w, kind: 'due' });
    else if (f.startsWith('@') && people.some((p) => p.key === f.slice(1) || fold(p.displayName) === f.slice(1))) out.push({ i, word: w, kind: 'owner' });
  }
  return out;
}

const DUE_LABEL: Record<string, string> = { dnes: 'Dnes', zitra: 'Zítra', pozitri: 'Pozítří' };

function dueLabel(iso: string | null, word: string | null): string {
  if (word) {
    const f = fold(word).replace(/[.,!?]+$/, '');
    if (DUE_LABEL[f]) return DUE_LABEL[f];
  }
  if (!iso) return '';
  const d = new Date(`${iso}T12:00:00`);
  return d.toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric' });
}

/**
 * The quick add, Todoist style: what the words mean lights up as they are
 * typed, the chips below say the same in plain terms, an × on a chip takes
 * the word out, Enter adds.
 */
function QuickAdd({ me, owner, people, onAdded }: { me: string; owner: string; people: Ukoly['people']; onAdded: () => void }) {
  const [value, setValue] = useState('');
  const [parsed, setParsed] = useState<QuickParse | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const mirrorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (!value.trim()) {
      setParsed(null);
      return;
    }
    timer.current = setTimeout(() => {
      parseQuick(value, owner).then(setParsed).catch(() => setParsed(null));
    }, 90);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [value, owner]);

  // Colours: the server's reading when it matches the current text, the
  // browser's own reading meanwhile.
  const tokens = useMemo(() => {
    const local = localTokens(value, people);
    if (!parsed) return local;
    const words = value.match(/\S+/g) || [];
    const serverFits = parsed.tokens.every((t) => words[t.i] === t.word);
    if (!serverFits) return local;
    const byIndex = new Map(parsed.tokens.map((t) => [t.i, t]));
    for (const t of local) if (!byIndex.has(t.i)) byIndex.set(t.i, t);
    return [...byIndex.values()].sort((a, b) => a.i - b.i);
  }, [value, parsed, people]);

  const tokenOf = (kind: QuickToken['kind']) => tokens.find((t) => t.kind === kind) || null;

  /** Take a word out of the text, by its index among the words. */
  const removeWord = (index: number) => {
    let i = -1;
    const next = value.replace(/\S+\s*/g, (m) => { i += 1; return i === index ? '' : m; }).replace(/\s{2,}/g, ' ').trimStart();
    setValue(next);
    inputRef.current?.focus();
  };

  const submit = async () => {
    if (!value.trim() || busy) return;
    // The field empties on Enter, the way a notes app does; the request
    // runs behind it and the text comes back only if it failed.
    const text = value;
    setValue('');
    setParsed(null);
    setBusy(true);
    inputRef.current?.focus();
    try {
      await createQuick(text, owner);
      onAdded();
    } catch {
      setValue(text);
    } finally {
      setBusy(false);
    }
  };

  // The coloured mirror sits under the input and must scroll with it.
  const syncScroll = () => {
    if (mirrorRef.current && inputRef.current) mirrorRef.current.scrollLeft = inputRef.current.scrollLeft;
  };

  const ownerName = (key: string) => people.find((p) => p.key === key)?.displayName || key;
  const priorityTok = tokenOf('priority');
  const dueTok = tokenOf('due');
  const ownerTok = tokenOf('owner');
  const clientTok = tokenOf('client');
  const priority = priorityTok ? Number(priorityTok.word.replace(/\D/g, '')) : parsed?.priority || 4;
  const hasText = value.trim().length > 0;

  // The text with each recognised word wrapped, whitespace kept as typed.
  const pieces: { text: string; kind: QuickToken['kind'] | null }[] = [];
  {
    const byIndex = new Map(tokens.map((t) => [t.i, t.kind]));
    let i = -1;
    let last = 0;
    for (const m of value.matchAll(/\S+/g)) {
      i += 1;
      const at = m.index ?? 0;
      if (at > last) pieces.push({ text: value.slice(last, at), kind: null });
      pieces.push({ text: m[0], kind: byIndex.get(i) ?? null });
      last = at + m[0].length;
    }
    if (last < value.length) pieces.push({ text: value.slice(last), kind: null });
  }

  return (
    <div className="bb-qa" data-active={hasText ? 'true' : undefined}>
      <div className="bb-qa__line">
        <div ref={mirrorRef} className="bb-qa__mirror" aria-hidden="true">
          {pieces.map((pc, idx) => pc.kind ? (
            <mark key={idx} className="bb-qa__tok" data-kind={pc.kind} data-p={pc.kind === 'priority' ? pc.text.replace(/\D/g, '') : undefined}>{pc.text}</mark>
          ) : (
            <span key={idx}>{pc.text}</span>
          ))}
        </div>
        <input
          ref={inputRef}
          id="bb-quick"
          className="bb-qa__input"
          type="text"
          value={value}
          placeholder="Přidej úkol, třeba: dnes vlog p1"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setValue(e.target.value)}
          onScroll={syncScroll}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); void submit(); }
            if (e.key === 'Escape') setValue('');
          }}
        />
      </div>
      {/* A chip only for what was actually recognised. An empty line shows the
          hint and nothing else: a dead button and a chip saying "no client"
          were furniture. */}
      <div className="bb-qa__chips">
        {hasText && (
          <button type="button" className="bb-qa__go" onClick={() => void submit()} disabled={busy} aria-label="Přidat úkol" title="Přidat (Enter)">+</button>
        )}
        {parsed?.clientName && (
          <span className="bb-qa__chip" data-kind="client" title="Klient">
            <span className="bb-qa__ico" aria-hidden="true">◎</span>
            {parsed.clientName}
            {clientTok && <button type="button" className="bb-qa__x" onClick={() => removeWord(clientTok.i)} aria-label="Odebrat klienta">×</button>}
          </span>
        )}
        {dueTok && (
          <span className="bb-qa__chip" data-kind="due">
            <span className="bb-qa__ico" aria-hidden="true">▣</span>
            {dueLabel(parsed?.due ?? null, dueTok.word)}
            <button type="button" className="bb-qa__x" onClick={() => removeWord(dueTok.i)} aria-label="Odebrat termín">×</button>
          </span>
        )}
        {priorityTok && (
          <span className="bb-qa__chip" data-kind="priority" data-p={priority}>
            <span className="bb-qa__ico" aria-hidden="true">⚑</span>
            P{priority}
            <button type="button" className="bb-qa__x" onClick={() => removeWord(priorityTok.i)} aria-label="Odebrat prioritu">×</button>
          </span>
        )}
        {ownerTok && (
          <span className="bb-qa__chip" data-kind="owner">
            <span className="bb-qa__ico" aria-hidden="true">@</span>
            {ownerName(parsed?.owner || ownerTok.word.slice(1))}
            <button type="button" className="bb-qa__x" onClick={() => removeWord(ownerTok.i)} aria-label="Odebrat osobu">×</button>
          </span>
        )}
        {!hasText && (
          <span className="bb-uk__hint">
            Rozumí <code>p1</code> až <code>p4</code>, <code>dnes</code>, <code>zítra</code>, <code>pátek</code>, <code>24.9.</code>, jménům klientů a <code>@{ownerName(people.find((p) => p.key !== owner)?.key || me).toLowerCase()}</code>
          </span>
        )}
      </div>
    </div>
  );
}

const MODE_KEY = 'beyond:velin-mode';
const WHEN_KEY = 'beyond:velin-kdy';
const WHENS = [
  { key: 'dnes', label: 'Dnes' },
  { key: 'zitra', label: 'Zítra' },
  { key: 'vse', label: 'Vše' },
];

/** Dnes keeps what is late, due today or has no date; Zítra only tomorrow. */
function inWhen(task: Task, when: string): boolean {
  if (when === 'vse') return true;
  if (when === 'zitra') return task.due === isoPlus(1);
  return !task.due || task.due <= isoPlus(0);
}
const MODES = [
  { key: 'dnes', label: 'Dnes' },
  { key: 'stav', label: 'Stav' },
  { key: 'tym', label: 'Tým' },
  { key: 'klienti', label: 'Klienti' },
];

const ukolu = (n: number) => (n === 1 ? 'úkol' : n >= 2 && n <= 4 ? 'úkoly' : 'úkolů');

function TodayTitle({ today, left }: { today: string; left: number | null }) {
  return (
    <div>
      <h1 className="bb-vel__title">{today[0].toUpperCase() + today.slice(1)}</h1>
      <p className="bb-vel__sub bb-vel__left">
        {left === null ? '\u00a0' : <><PixelNumber value={left} height={20} /> {ukolu(left)} na dnešek</>}
      </p>
    </div>
  );
}

const placeIn = (items: { key: string }[], key: string) => items.findIndex((item) => item.key === key);

export default function VelinPage({ onOpenClient, onOpenCalls, onOpenChat }: Props) {
  const loadVelin = useCallback(() => fetchVelin(), []);
  const loadUkoly = useCallback(() => fetchUkoly(), []);
  const velin = usePolled<Velin>(loadVelin, 120_000);
  const ukoly = usePolled<Ukoly>(loadUkoly, 60_000);
  // Whose list: a person's key, everyone, or only what the brain prepared.
  const [view, setView] = useState<string>('me');
  // Dnes (the list) | Tým | Klienti — remembered between visits.
  const [mode, setMode] = useState<string>(() => localStorage.getItem(MODE_KEY) || 'dnes');
  useEffect(() => { localStorage.setItem(MODE_KEY, mode); }, [mode]);
  const [showDone, setShowDone] = useState(false);
  const [when, setWhen] = useState<string>(() => {
    try { return localStorage.getItem(WHEN_KEY) || 'dnes'; } catch { return 'dnes'; }
  });
  useEffect(() => { try { localStorage.setItem(WHEN_KEY, when); } catch { /* private window */ } }, [when]);
  const [local, setLocal] = useState<Task[] | null>(null);

  const today = useMemo(() => new Date().toLocaleDateString('cs-CZ', DATE_FMT), []);
  const tasks = local || ukoly.data?.tasks || [];
  useEffect(() => {
    setLocal(null);
  }, [ukoly.data]);

  const me = ukoly.data?.me || 'tim';
  const people = ukoly.data?.people || [];
  const viewedPerson = view === 'me' ? me : view === 'all' || view === 'ready' ? null : view;

  // Čerstvá data uprostřed odškrtávání by dalšímu řádku sebrala konec, počkají na poslední.
  const playing = useRef(0);
  const settle = async (saved: Promise<unknown>, played: Promise<void> | undefined, change: (list: Task[]) => Task[]) => {
    playing.current += 1;
    await played;
    setLocal((cur) => change(cur || tasks));
    await saved.catch(() => undefined);
    playing.current -= 1;
    if (!playing.current) void ukoly.reload();
  };
  const setState = (task: Task, next: Task['state'], played?: Promise<void>) =>
    void settle(patchTask(task.id, { state: next }), played, (list) => list.map((t) => (t.id === task.id ? { ...t, state: next } : t)));
  const remove = (task: Task, played?: Promise<void>) =>
    void settle(deleteTask(task.id), played, (list) => list.filter((t) => t.id !== task.id));
  const openFile = (path: string) => window.dispatchEvent(new CustomEvent('beyond:open-file', { detail: { path } }));

  const visible = sortTasks(
    tasks.filter((t) => {
      if (!inWhen(t, when)) return false;
      if (viewedPerson) return t.owner === viewedPerson || t.owner === 'all';
      if (view === 'ready') return Boolean(t.prep) && t.state !== 'done';
      return true;
    }),
  );
  const work = visible.filter((t) => t.state === 'work');
  const open = visible.filter((t) => t.state === 'none');
  const done = visible.filter((t) => t.state === 'done');

  const leftToday = tasks.filter((t) => t.state !== 'done' && inWhen(t, 'dnes') && (t.owner === me || t.owner === 'all')).length;

  const calls = velin.data?.calls;
  const risks = (velin.data?.risks || []).slice(0, 4);

  const rowProps = { people, clients: ukoly.data?.clients || [], me, onState: setState, onRemove: remove, onReload: () => void ukoly.reload(), onOpenFile: openFile, onOpenClient };

  // Three ways of looking at the same day: the list, the team's board, the
  // clients' board. One screen, one switch, no separate place to go.
  if (mode !== 'dnes') {
    return (
      <div className="bb-vel">
        <div className="bb-vel__in bb-uk">
          <header className="bb-vel__head">
            <TodayTitle today={today} left={ukoly.data ? leftToday : null} />
            <Tabs items={MODES} value={mode} onChange={setMode} />
            <button type="button" className="bb-pill" onClick={onOpenChat}>Řekni agentovi</button>
          </header>
          <TabSlide key="face" at={mode} place={placeIn(MODES, mode)} className="bb-vel__face">
            <BoardPage mode={mode === 'tym' ? 'lide' : mode === 'stav' ? 'stav' : 'klienti'} onOpenClient={onOpenClient} />
          </TabSlide>
        </div>
      </div>
    );
  }

  return (
    <div className="bb-vel">
      <div className="bb-vel__in bb-uk">
        <header className="bb-vel__head">
          <TodayTitle today={today} left={ukoly.data ? leftToday : null} />
          <Tabs items={MODES} value={mode} onChange={setMode} />
          <button type="button" className="bb-pill" onClick={onOpenChat}>
            Řekni agentovi
          </button>
        </header>

        {calls?.live.map((c) => <LiveCall key={c.uid} call={c} />)}

        <TabSlide key="face" at={mode} place={placeIn(MODES, mode)} className="bb-vel__face">
        <div className="bb-uk__grid">
          <div>
            <QuickAdd me={me} owner={viewedPerson || me} people={people} onAdded={() => void ukoly.reload()} />
            <div className="bb-uk__filters">
              <Tabs
                label="Čí úkoly"
                value={view}
                onChange={setView}
                items={[
                  ...people.map((p) => ({
                    key: p.key === me ? 'me' : p.key,
                    label: <span className="bb-uk__who"><Avatar person={p.key} people={people} me="" />{p.key === me ? 'Já' : p.displayName}</span>,
                  })),
                  { key: 'all', label: 'Všichni' },
                  { key: 'ready', label: 'Připravené brainem' },
                ]}
              />
              <span className="bb-uk__when">
                <Tabs label="Kdy" value={when} onChange={setWhen} items={WHENS} />
              </span>
            </div>

            <RowMotion view={`${view}:${when}:${showDone}`} ready={Boolean(ukoly.data)}>
            <TabSlide at={`${when}:${view}`} place={placeIn(WHENS, when) * 100 + (view === 'me' ? placeIn(people, me) : viewedPerson ? placeIn(people, view) : view === 'all' ? 98 : 99)}>
            {ukoly.error && !ukoly.data && <Empty>Úkoly se nenačetly: {ukoly.error}</Empty>}
            {ukoly.loading && !ukoly.data && <TasksWaiting />}

            {work.length > 0 && (
              <div className="bb-uk__group">
                <p className="bb-uk__gh"><b className="bb-uk__gh--work">Pracuje se</b><span>{work.length}</span></p>
                <div className="bb-uk__box">
                  {work.map((t) => <TaskRow key={t.id} task={t} {...rowProps} />)}
                </div>
              </div>
            )}
            {open.length > 0 && (
              <div className="bb-uk__group">
                <p className="bb-uk__gh"><b>{view === 'all' ? 'Na řadě, všichni' : viewedPerson && viewedPerson !== me ? `Na řadě u ${people.find((p) => p.key === viewedPerson)?.displayName || viewedPerson}` : 'Na řadě'}</b><span>{open.length}</span></p>
                <div className="bb-uk__box">
                  {open.map((t) => <TaskRow key={t.id} task={t} {...rowProps} />)}
                </div>
              </div>
            )}
            {ukoly.data && work.length === 0 && open.length === 0 && (
              done.length > 0 && when !== 'zitra' && view !== 'ready' ? (
                <AllDone className="bb-uk__done">{when === 'dnes' ? 'Dnes máš hotovo' : 'Všechno je hotové'}</AllDone>
              ) : (
                <Empty nap>{view === 'ready' ? 'Brain teď nic připraveného nemá' : when === 'zitra' ? 'Na zítřek zatím nic' : 'Nic na řadě, napiš úkol nahoře'}</Empty>
              )
            )}
            {done.length > 0 && (
              <div className="bb-uk__group">
                <p className="bb-uk__gh">
                  <b>Hotovo</b><span>{done.length}</span>
                  <button type="button" onClick={() => setShowDone((v) => !v)}>{showDone ? 'skrýt' : 'ukázat'}</button>
                </p>
                {showDone && <div className="bb-uk__box bb-enter">{done.map((t) => <TaskRow key={t.id} task={t} {...rowProps} />)}</div>}
              </div>
            )}
            </TabSlide>
            </RowMotion>
          </div>

          <aside className="bb-uk__rail">
            <div>
              <p className="bb-uk__h">Hovory dnes {calls?.today.length ? <span>{calls.today.length}</span> : null}</p>
              {!calls ? null : !calls.configured ? (
                <Empty>Kalendář není napojený</Empty>
              ) : calls.error && calls.today.length === 0 ? (
                <Empty>Cal.com neodpovídá: {calls.error}</Empty>
              ) : calls.today.length === 0 ? (
                <Empty>
                  Dnes žádný hovor
                  {calls.next && <> Nejbližší {new Date(calls.next.startIso).toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric' })} v {formatTime(calls.next.startIso)}.</>}
                </Empty>
              ) : (
                calls.today.map((c) => (
                  <div key={c.uid} className="bb-uk__call">
                    <span className="bb-uk__tm">{formatTime(c.startIso)}</span>
                    <div>
                      <button type="button" className="bb-uk__nm" onClick={() => c.clientSlug && onOpenClient(c.clientSlug)}>
                        {c.clientName || c.title}
                      </button>
                      <div className="bb-uk__w">
                        {c.host?.name || 'neznámý host'}
                        {c.durationMin ? ` · ${c.durationMin} min` : ''}
                        {c.meetingUrl && <> · <a href={c.meetingUrl} target="_blank" rel="noreferrer">připojit</a></>}
                      </div>
                    </div>
                  </div>
                ))
              )}
              {calls?.configured && calls.error && calls.today.length > 0 && (
                <Empty>Cal.com neodpovídá: {calls.error}</Empty>
              )}
              {calls?.configured && (
                <button type="button" className="bb-uk__more" onClick={onOpenCalls}>všechny hovory</button>
              )}
              {calls && (!calls.calendars?.beyond || calls.calendarErrors?.beyond) && (
                <button
                  type="button"
                  className="bb-uk__more"
                  title={calls.calendarErrors?.beyond || undefined}
                  onClick={() => window.dispatchEvent(new CustomEvent('beyond:open-settings', { detail: { section: 'kalendare' } }))}
                >
                  {calls.calendarErrors?.beyond ? 'Beyond kalendář nejde načíst, opravit' : 'napojit kalendář'}
                </button>
              )}
            </div>
            <div>
              <p className="bb-uk__h">Pozor</p>
              {risks.length === 0 ? (
                <Empty>Nic nehoří</Empty>
              ) : (
                <div className="bb-uk__watch">
                  {risks.map((s) => (
                    <button key={`${s.clientSlug}-${s.type}`} type="button" className={`bb-uk__wi${s.severity === 'critical' ? ' bb-uk__wi--crit' : ''}`} onClick={() => s.clientSlug && onOpenClient(s.clientSlug)}>
                      <PixelState kind={severityKind(s.severity)} />
                      <div>
                        {s.clientName ? `${s.clientName}: ` : ''}{s.title}
                        <small>{s.detail}</small>
                      </div>
                    </button>
                  ))}
                </div>
              )}
              <button type="button" className="bb-uk__more" onClick={() => setMode('klienti')}>všichni klienti</button>
            </div>
          </aside>
        </div>
        </TabSlide>
      </div>
    </div>
  );
}
