import { appendStep, rebuildHistory, sameMessage, taskStep, uid, updateStep } from './transcript';
import type { ChatMessage, ToolStep } from './types';

/**
 * Beyond Brain chat: keeping one conversation the same in every window.
 *
 * The server numbers the events of a run (a prompt and everything it started).
 * A window remembers how far it got. When a number is missing, or the window
 * comes back, it asks, and gets the whole run, which is laid over the screen.
 * So what a window shows never depends on what it happened to be there for.
 */

type Event = Record<string, unknown>;

export type RunPosition = { run: string | null; seq: number };

/** The server or the whole machine restarted in the middle of an answer. */
export const CUT_OFF_ID = 'cut-off';
export const CUT_OFF_TEXT = 'Server se uprostřed odpovědi restartoval. Napiš pokračuj a navážu tam, kde jsem skončil';

export const noPosition = (): RunPosition => ({ run: null, seq: 0 });

/**
 * Place a live event in the run: `next` belongs on the screen, `old` is there
 * already, `gap` means something before it never arrived. Moves the position.
 */
export function followRun(position: RunPosition, m: Event): 'next' | 'old' | 'gap' {
  if (typeof m.run !== 'string' || typeof m.seq !== 'number') return 'next';
  if (position.run !== m.run) {
    if (m.seq !== 1) return 'gap';
    position.run = m.run;
    position.seq = 1;
    return 'next';
  }
  if (m.seq <= position.seq) return 'old';
  if (m.seq > position.seq + 1) return 'gap';
  position.seq = m.seq;
  return 'next';
}

export type RunSnapshot = { run: string; seq: number; startedAt: number; events: Event[] };

export function readSnapshot(m: Event): RunSnapshot | null {
  if (typeof m.run !== 'string' || !Array.isArray(m.events)) return null;
  return { run: m.run, seq: Number(m.seq), startedAt: Number(m.startedAt), events: m.events as Event[] };
}

/**
 * Rows of a run from its events. `liveId` is the message still being written.
 * Rows are named after their events, so the same run always gives the same keys.
 */
export function foldRun(snapshot: RunSnapshot): { rows: ChatMessage[]; liveId: string | null } {
  let rows: ChatMessage[] = [];
  let liveId: string | null = null;
  for (const m of snapshot.events) {
    const id = `${snapshot.run}:${String(m.seq)}`;
    const content = typeof m.content === 'string' ? m.content : '';
    if (m.kind === 'user_turn') {
      rows.push({ id: String(m.mid || id), role: 'user', kind: 'text', text: String(m.display || m.text || '') });
    } else if (m.kind === 'stream_delta' && content) {
      rows.push({ id, role: 'assistant', kind: 'text', text: content });
      liveId = id;
      continue;
    } else if (m.kind === 'text' && m.role !== 'user' && content) {
      rows.push({ id, role: 'assistant', kind: 'text', text: content });
    } else if (m.kind === 'error') {
      rows.push({ id, role: 'assistant', kind: 'text', text: content || 'Odpověď se přerušila' });
    } else if (m.kind === 'tool_use' && m.toolName) {
      const step: ToolStep = {
        id: `t${String(m.toolId ?? id)}`,
        toolId: String(m.toolId ?? id),
        name: String(m.toolName),
        input: m.toolInput,
        status: 'running',
      };
      rows = appendStep(rows, step);
    } else if (m.kind === 'tool_result') {
      rows = updateStep(rows, String(m.toolId ?? ''), content, Boolean(m.isError));
    } else if (m.kind === 'task_notification') {
      rows = appendStep(rows, taskStep(m));
    } else {
      continue;
    }
    liveId = null;
  }
  return { rows, liveId };
}

/** The prompt that began the run; its row marks where the run starts on the screen. */
const firstPrompt = (snapshot: RunSnapshot): string | null => {
  const first = snapshot.events.find((m) => m.kind === 'user_turn');
  return first ? String(first.mid) : null;
};

const isShown = (rows: ChatMessage[], snapshot: RunSnapshot): boolean => {
  const mid = firstPrompt(snapshot);
  return rows.some((row) => row.id === mid);
};

const timeOf = (entry: unknown): number => Date.parse(String((entry as Event | null)?.timestamp ?? ''));

/** The transcript on disk as it was before the run, whose rows come from the snapshot. */
export function rowsBefore(raw: unknown[], startedAt: number): ChatMessage[] {
  return rebuildHistory(raw.filter((entry) => !(timeOf(entry) >= startedAt)));
}

/**
 * Can this window tell what came before the run? Yes when it saw the run begin,
 * or when it read the transcript after that. Otherwise something may have been
 * said elsewhere in between, and the transcript has to be read again.
 */
export function knowsBefore(shown: ChatMessage[], raw: unknown[] | null, snapshot: RunSnapshot): boolean {
  // Never read, for instance a chat opened before its transcript was on disk.
  if (!raw?.length) return false;
  return isShown(shown, snapshot) || Boolean(raw.some((entry) => timeOf(entry) >= snapshot.startedAt));
}

/**
 * Lay a run over the screen. Rows already there keep their keys and objects, so
 * nothing blinks; only prompts and the message being written keep the key the
 * server knows them by, because later events refer to it.
 */
export function layRun(
  prev: ChatMessage[],
  raw: unknown[] | null,
  snapshot: RunSnapshot,
): ChatMessage[] {
  const { rows, liveId } = foldRun(snapshot);
  const mid = firstPrompt(snapshot);
  const at = prev.findIndex((row) => row.id === mid);
  const readSince = raw?.some((entry) => timeOf(entry) >= snapshot.startedAt);
  const before = at >= 0 ? prev.slice(0, at) : raw && readSince ? rowsBefore(raw, snapshot.startedAt) : prev;
  const top = keepRows(before === prev ? [] : prev, before);
  const taken = new Set(top.map((row) => row.id));
  const bottom = rows.map((row, index) => {
    const old = prev[before.length + index];
    const same = old && old.role === row.role && old.kind === row.kind && row.role !== 'user' && row.id !== liveId;
    const id = same && !taken.has(old.id) ? old.id : row.id;
    taken.add(id);
    return id === row.id ? row : ({ ...row, id } as ChatMessage);
  });
  return [...top, ...bottom];
}

/** The transcript arrived: put it above the run and leave the run alone. */
export function layHistory(prev: ChatMessage[], raw: unknown[], snapshot: RunSnapshot): ChatMessage[] {
  const at = prev.findIndex((row) => row.id === firstPrompt(snapshot));
  if (at < 0 || !raw.length) return prev;
  return [...keepRows(prev.slice(0, at), rowsBefore(raw, snapshot.startedAt)), ...prev.slice(at)];
}

/** `next` in place of `prev`, reusing the rows that did not change. */
function keepRows(prev: ChatMessage[], next: ChatMessage[]): ChatMessage[] {
  if (!prev.length || !next.length) return next;
  const shift = sameMessage(prev[0], next[0]) ? 0 : prev.length - next.length;
  const kept = new Map<number, ChatMessage>();
  next.forEach((row, index) => {
    const old = prev[index + shift];
    if (old && sameMessage(old, row)) kept.set(index, old);
  });
  const taken = new Set([...kept.values()].map((row) => row.id));
  return next.map((row, index) => kept.get(index) ?? (taken.has(row.id) ? { ...row, id: uid() } : row));
}
