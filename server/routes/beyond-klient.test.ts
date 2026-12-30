import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import express from 'express';

import klientRoutes, { nextCallFor } from './beyond-klient.js';

const now = Date.parse('2026-12-29T12:00:00Z');
const call = (startIso: string, endIso: string, email: string, extra = {}) => ({
  startIso, endIso, title: 'Tajný název', block: false, meetingUrl: 'https://meet.google.com/abc', attendees: [{ name: 'X', email }], ...extra,
});
const data = (calls: unknown[], extra = {}) => ({ configured: true, error: null, calendarErrors: {}, calls, ...extra });

test('only this client\'s next call, and nothing but its time and link', () => {
  const calls = [
    call('2026-12-29T09:00:00Z', '2026-12-29T10:00:00Z', 'petr@vzor.cz'),
    call('2026-12-29T13:00:00Z', '2026-12-29T14:00:00Z', 'jiny@vzor.cz'),
    call('2026-12-30T08:00:00Z', '2026-12-30T09:00:00Z', 'Petr@vzor.cz'),
  ];
  assert.deepEqual(nextCallFor('petr@vzor.cz', data(calls), now), {
    call: { start: '2026-12-30T08:00:00Z', konec: '2026-12-30T09:00:00Z', odkaz: 'https://meet.google.com/abc' },
    jisty: true,
  });
  assert.deepEqual(nextCallFor('nikdo@vzor.cz', data(calls), now), { call: null, jisty: true });
  // only a Cal.com booking can be moved from the client app
  const uid = (source: string) => nextCallFor('petr@vzor.cz', data([call('2026-12-30T08:00:00Z', '2026-12-30T09:00:00Z', 'petr@vzor.cz', { uid: 'abc123', source })]), now).call?.uid;
  assert.equal(uid('calcom'), 'abc123');
  assert.equal(uid('google'), undefined);
  assert.equal(nextCallFor('petr@vzor.cz', data([call('2026-12-30T08:00:00Z', '2026-12-30T09:00:00Z', 'petr@vzor.cz', { meetingUrl: 'Praha 1' })]), now).call?.odkaz, null);
});

test('a source that failed or is not wired is not "no call"', () => {
  assert.equal(nextCallFor('petr@vzor.cz', data([], { error: 'Cal.com 500' }), now).jisty, false);
  assert.equal(nextCallFor('petr@vzor.cz', data([], { calendarErrors: { beyond: '404' } }), now).jisty, false);
  assert.equal(nextCallFor('petr@vzor.cz', data([], { configured: false }), now).jisty, false);
});

test('closed without a key, refuses a wrong one', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/klient', klientRoutes);
  const server = app.listen(0);
  const ask = (key: string, body: unknown = { email: 'petr@vzor.cz' }) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/klient/call`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-beyond-klient': key }, body: JSON.stringify(body),
  }).then((r) => r.status);
  try {
    delete process.env.BEYOND_KLIENT_KEY;
    assert.equal(await ask(''), 503);
    process.env.BEYOND_KLIENT_KEY = 'spravny';
    assert.equal(await ask(''), 401);
    assert.equal(await ask('spatny'), 401);
    assert.equal(await ask('spravny', {}), 400);
  } finally {
    delete process.env.BEYOND_KLIENT_KEY;
    server.close();
  }
});
