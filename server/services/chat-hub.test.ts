import assert from 'node:assert/strict';
import test from 'node:test';

import { detachEverywhere, findHub, findHubByRunId, firstTimeSeen, hubFor } from './chat-hub.js';

function openWindow() {
  const got: any[] = [];
  return { got, ws: { readyState: 1 }, send: (m: any) => { got.push(m); } };
}

test('every window of a chat gets the same numbered events', () => {
  const hub = hubFor('s1');
  const [a, b] = [openWindow(), openWindow()];
  hub.attach(a as any);
  hub.attach(b as any);
  hub.prompt({ mid: 'm', text: 'ahoj', fresh: true } as any);
  hub.send({ kind: 'text', role: 'assistant', content: 'ano' });
  assert.deepEqual(a.got, b.got);
  assert.deepEqual(a.got.map((m) => m.seq), [1, 2]);
});

test('closing one window, or one that throws, takes nothing from the others', () => {
  const hub = hubFor('s2');
  const [gone, broken, stays] = [openWindow(), openWindow(), openWindow()];
  broken.send = () => { throw new Error('no'); };
  [gone, broken, stays].forEach((w) => hub.attach(w as any));
  gone.ws.readyState = 3;
  hub.send({ kind: 'text', content: 'x' });
  assert.equal(gone.got.length, 0);
  assert.equal(stays.got.length, 1);
  detachEverywhere(stays as any);
  assert.equal(hub.watched, false);
});

test('a late window gets the run whole, words of one message as one, one in sync gets nothing', () => {
  const hub = hubFor('s3');
  hub.prompt({ mid: 'm', text: 'ahoj', fresh: true } as any);
  hub.send({ kind: 'stream_delta', content: 'a' });
  hub.send({ kind: 'stream_delta', content: 'b' });
  const half: any = hub.snapshot();
  assert.deepEqual(half.events.map((m: any) => m.content ?? m.text), ['ahoj', 'ab']);
  hub.send({ kind: 'text', role: 'assistant', content: 'ab!' });
  const whole: any = hub.snapshot();
  assert.deepEqual(whole.events.map((m: any) => m.content ?? m.text), ['ahoj', 'ab!']);
  assert.equal((hub.snapshot({ run: whole.run, seq: whole.seq } as any) as any).inSync, true);
});

test('a prompt into a quiet chat begins a new run, into a busy one joins it', () => {
  const hub = hubFor('s4');
  hub.prompt({ mid: '1', text: 'a', fresh: true } as any);
  const first = (hub.snapshot() as any).run;
  hub.prompt({ mid: '2', text: 'b', fresh: false } as any);
  assert.equal((hub.snapshot() as any).run, first);
  hub.prompt({ mid: '3', text: 'c', fresh: true } as any);
  assert.notEqual((hub.snapshot() as any).run, first);
});

test('a chat is found by the run id before it has its own', () => {
  const hub = hubFor(null as any, 'run-1' as any);
  assert.equal(findHubByRunId('run-1'), hub);
  hub.setSessionId('s5');
  assert.equal(findHub('s5'), hub);
});

test('a repeated message counts once', () => {
  assert.equal(firstTimeSeen('x'), true);
  assert.equal(firstTimeSeen('x'), false);
});
