/**
 * Beyond Brain — the client app's one question: when is this client's next call.
 *
 * The client app (repo beyond-klient) lives apart from the brain on purpose
 * and must not hold the calendar keys. It asks here instead, with its own key
 * (`x-beyond-klient`), and gets a start, an end, a link to join and, for a
 * Cal.com booking, its uid so the client can move or cancel it. No titles,
 * no other attendees, no other client. The agent token is not accepted: that
 * one can start the agent, this one can only read a time.
 *
 * Only the e-mail decides. Pairing by name, as the velín does for us, could
 * show a client somebody else's call.
 */
import { createHash, timingSafeEqual } from 'node:crypto';

import express from 'express';

import { getCalls } from '../services/beyond-calls.js';
import { getPeople } from '../services/beyond-people.js';

const DAYS = 60;
const EMAIL = /^[^\s@]+@[^\s@]+$/;
const digest = (s) => createHash('sha256').update(String(s)).digest();

/** The nearest call that has not ended, from what `getCalls` returned. */
export function nextCallFor(email, { configured, error, calendarErrors, calls }, now = Date.now()) {
  const mine = calls.find((c) => !c.block && Date.parse(c.endIso) > now
    && c.attendees.some((a) => String(a.email || '').trim().toLowerCase() === email));
  return {
    call: mine
      ? { start: mine.startIso, konec: mine.endIso, odkaz: /^https:\/\//.test(mine.meetingUrl || '') ? mine.meetingUrl : null, ...(mine.source === 'calcom' && mine.uid ? { uid: mine.uid } : {}) }
      : null,
    // With a source missing, "no call" would be a guess.
    jisty: Boolean(configured && !error && !Object.keys(calendarErrors || {}).length),
  };
}

const router = express.Router();

router.use((req, res, next) => {
  const expected = process.env.BEYOND_KLIENT_KEY?.trim();
  if (!expected) return res.status(503).json({ ok: false, error: 'klientská appka není zapojená' });
  if (!timingSafeEqual(digest(req.headers['x-beyond-klient'] || ''), digest(expected))) {
    return res.status(401).json({ ok: false, error: 'klíč neplatí' });
  }
  next();
});

// POST so that the e-mail stays out of URLs and access logs.
router.post('/call', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!EMAIL.test(email)) return res.status(400).json({ ok: false, error: 'e-mail chybí' });
  try {
    const data = await getCalls({ clients: [{ slug: 'klient', name: '', email }], people: getPeople(), days: DAYS });
    res.json({ ok: true, ...nextCallFor(email, data) });
  } catch (err) {
    console.error('[klient] call failed', err);
    res.status(500).json({ ok: false, error: 'call se nenačetl' });
  }
});

export default router;
