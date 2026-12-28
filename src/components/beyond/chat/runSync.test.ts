import assert from 'node:assert/strict';
import test from 'node:test';

import { foldRun, followRun, knowsBefore, layHistory, layRun, noPosition, type RunSnapshot } from './runSync';
import type { ChatMessage } from './types';

const at = Date.parse('2026-12-28T10:00:00Z');
const snapshot = (events: Record<string, unknown>[], seq = events.length): RunSnapshot => ({
  run: 'r', seq, startedAt: at, events: events.map((event, i) => ({ seq: i + 1, ...event })),
});
const saved = (role: string, content: string, minutes: number) => ({
  kind: 'text', role, content, timestamp: new Date(at + minutes * 60_000).toISOString(),
});
const say = (rows: ChatMessage[]) => rows.map((row) => (row.kind === 'text' ? `${row.role}: ${row.text}` : `steps ${row.steps.length}`));

const prompt = { kind: 'user_turn', mid: 'p1', text: 'ahoj' };

test('a missing number is a gap, a repeated one is old, a new run starts at one', () => {
  const position = noPosition();
  assert.equal(followRun(position, { run: 'a', seq: 3 }), 'gap');
  assert.equal(followRun(position, { run: 'a', seq: 1 }), 'next');
  assert.equal(followRun(position, { run: 'a', seq: 1 }), 'old');
  assert.equal(followRun(position, { run: 'a', seq: 3 }), 'gap');
  assert.equal(followRun(position, { run: 'a', seq: 2 }), 'next');
  assert.equal(followRun(position, { run: 'b', seq: 1 }), 'next');
  assert.equal(followRun(position, { kind: 'text' }), 'next');
});

test('a message still being written is the live one, a finished run has none', () => {
  const live = foldRun(snapshot([prompt, { kind: 'tool_use', toolName: 'Read', toolId: 't' }, { kind: 'stream_delta', content: 'pí' }]));
  assert.deepEqual(say(live.rows), ['user: ahoj', 'steps 1', 'assistant: pí']);
  assert.equal(live.liveId, 'r:3');
  assert.equal(foldRun(snapshot([prompt, { kind: 'text', role: 'assistant', content: 'hotovo' }])).liveId, null);
});

test('a window opened in the middle shows the past from disk and the run once', () => {
  const raw = [saved('user', 'dřív', -5), saved('assistant', 'ano', -4), saved('user', 'ahoj', 0.01), saved('assistant', 'půlka', 0.02)];
  const run = snapshot([prompt, { kind: 'text', role: 'assistant', content: 'půlka' }, { kind: 'text', role: 'assistant', content: 'celek' }]);
  const prev: ChatMessage[] = raw.map((m, i) => ({ id: `h${i}`, role: m.role, kind: 'text', text: m.content }) as ChatMessage);
  assert.equal(knowsBefore(prev, raw, run), true);
  const rows = layRun(prev, raw, run);
  assert.deepEqual(say(rows), ['user: dřív', 'assistant: ano', 'user: ahoj', 'assistant: půlka', 'assistant: celek']);
  assert.equal(rows[0], prev[0]);
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
});

test('the same run laid twice changes nothing on the screen', () => {
  const run = snapshot([prompt, { kind: 'text', role: 'assistant', content: 'ano' }]);
  const once = layRun([], null, run);
  assert.deepEqual(layRun(once, null, run), once);
});

test('what was said elsewhere in between is read and put above the run', () => {
  const prev: ChatMessage[] = [{ id: 'x', role: 'user', kind: 'text', text: 'dřív' }];
  const run = snapshot([prompt]);
  assert.equal(knowsBefore(prev, [saved('user', 'dřív', -9)], run), false);
  const rows = layHistory(layRun(prev, null, run), [saved('user', 'dřív', -9), saved('assistant', 'z mobilu', -8), saved('user', 'ahoj', 0.01)], run);
  assert.deepEqual(say(rows), ['user: dřív', 'assistant: z mobilu', 'user: ahoj']);
});

test('an unread transcript never counts as known and an empty one never erases', () => {
  const run = snapshot([prompt]);
  const rows: ChatMessage[] = [{ id: 'x', role: 'user', kind: 'text', text: 'dřív' }, { id: 'p1', role: 'user', kind: 'text', text: 'ahoj' }];
  assert.equal(knowsBefore(rows, null, run), false);
  assert.equal(layHistory(rows, [], run), rows);
});
