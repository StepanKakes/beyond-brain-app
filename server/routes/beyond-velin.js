/**
 * Beyond Brain — the velín's read API.
 *
 * Mounted at `/api/beyond/velin` behind the usual JWT. Everything here is
 * derived from the brain repo plus Cal.com; nothing writes. The heavy lifting
 * lives in the services, so these handlers only shape responses and keep the
 * client from having to know how the brain is laid out.
 */
import express from 'express';

import { getBrainIndex, invalidateBrainIndex, daysSince } from '../services/brain-index.js';
import { inbox, signalsForClient } from '../services/brain-signals.js';
import { getCalls, isConfigured as callsConfigured, invalidateCallsCache } from '../services/beyond-calls.js';
import { getKpi } from '../services/beyond-kpi.js';
import { getEtapy, setEtapa } from '../services/beyond-etapy.js';
import { lastCall, stavKlienta } from '../services/beyond-stav-klienta.js';
import { calendarStatus, invalidateCalendars, testIcsUrl } from '../services/beyond-kalendar.js';
import { beginAuthorization, disconnectGoogle, googleStatus, invalidateGoogle } from '../services/beyond-google.js';
import { usageReport, subscriptionLimits, brainShare } from '../services/beyond-usage.js';
import { getPeople, personForUser } from '../services/beyond-people.js';
import { STAGES, stageFor, setStage } from '../services/beyond-pipeline.js';
import { mcpOauthDb, pushSubscriptionsDb, userDb, widgetKeysDb } from '../modules/database/index.js';
import { BRIEF_ROUTINE, ROUTINE_TEMPLATES, briefDetail, listRoutines, reportRoutineZone, routineDetail, routineView, skipMissedSlot } from '../services/beyond-rutiny.js';
import { getJobState, lastOkSummary, listRuns, setJobEnabled } from '../services/beyond-runs.js';
import { describeJobs, runJob, schedulerStatus, setPaused } from '../services/beyond-scheduler.js';
import { enqueueInternal, listEvents, listRoutes } from '../services/beyond-events.js';
import * as mozek from '../services/beyond-mozek.js';
import { createTask, getTask, removeTask, phoneZone, setScheduleOverride, updateTask } from '../services/beyond-tasks.js';
import { snapshot as memorySnapshot } from '../services/beyond-memory.js';
import * as ukoly from '../services/beyond-ukoly.js';
import * as hlidani from '../services/beyond-hlidani.js';
import { closePromise, moveFlag, reopenPromise } from '../services/beyond-klient-zapis.js';
import * as obsah from '../services/beyond-obsah.js';
import * as planner from '../services/beyond-planner.js';
import * as beoPublikace from '../services/beyond-beo-publikace.js';
import { listConnectors } from '../services/beyond-mcp-connectors-store.js';
import { clipFileFor, cutForItem, removeClipFile } from '../services/beyond-clip.js';
import { pullBrain } from '../services/beyond-git.js';
import { todayIso, tz } from '../services/beyond-time.js';
import { describe as describeSettings, save as saveSettings } from '../services/beyond-settings.js';
import { invalidateWahaConfig } from '../services/beyond-waha.js';
import { invalidatePeopleCache } from '../services/beyond-people.js';
import { startTelegramBot } from '../services/beyond-telegram-bot.js';
import fs from 'node:fs';
import path from 'node:path';
import { resolveBrainPath } from '../utils/brain-path.js';
import {
  countPending,
  editProposal,
  getProposal,
  listProposals,
  markFailed,
  markSent,
  rejectProposal,
} from '../services/beyond-proposals.js';
import { isConfigured as wahaConfigured, sendText } from '../services/beyond-waha.js';
import { mcpBase } from './beyond-mcp-server.js';

const router = express.Router();

/** Everything the dashboards need, fetched once. */
async function load({ force = false, days } = {}) {
  const index = await getBrainIndex({ force });
  const people = getPeople();
  const calls = await getCalls({ clients: index.clients, people, force, days });
  return { index, people, calls };
}

/** When the WhatsApp pull is failing: the day it last worked. Null when it runs. */
function whatsappStoji() {
  if (getJobState('wa-raw').lastStatus !== 'error') return null;
  return lastOkSummary('wa-raw')?.at || 'nikdy';
}

/** Strip a client down to what a board card renders. */
function clientCard(client, row, calls, waOdKdy = null) {
  const next = calls.calls.find((c) => c.clientSlug === client.slug) || null;
  const latest = client.measurements[0] || null;
  return {
    slug: client.slug,
    name: client.name,
    initials: client.initials,
    stav: client.stav,
    isActive: client.isActive,
    programWeek: client.programWeek,
    totalWeeks: client.totalWeeks,
    daysToEnd: client.daysToEnd,
    endIso: client.endIso,
    priceCzk: client.priceCzk,
    notionUrl: client.notionUrl,
    spine: client.spine,
    latestWeek: latest ? { isoWeek: latest.isoWeek, range: latest.range, values: latest.values } : null,
    history: client.measurements.slice(0, 8).map((w) => ({ isoWeek: w.isoWeek, values: w.values })),
    openOurs: client.promises.ours.length,
    openTheirs: client.promises.theirs.length,
    sliby: {
      ours: client.promises.ours,
      theirs: client.promises.theirs,
      ongoing: client.promises.ongoing,
      dropped: client.promises.dropped,
    },
    openFlags: client.flags.filter((f) => f.open).length,
    lastInboundIso: client.whatsappRaw?.lastInboundIso || null,
    waBroken: Boolean(client.whatsappRaw?.syncedButEmpty),
    lastCallIso: lastCall(client),
    etapa: client.etapa,
    beforeStart: !client.kickoffIso && !client.calls.length,
    stavKlienta: stavKlienta(client, { chatKnown: !waOdKdy }),
    nextCall: next,
    score: row.score,
    worst: row.worst,
    counts: row.counts,
    /** Severity excluding roster-wide conditions — what the board's chip uses. */
    ownCounts: row.ownCounts || row.counts,
    systemicTypes: row.systemicTypes || [],
    signals: row.signals,
    missing: Object.entries(client.has)
      .filter(([, present]) => !present)
      .map(([k]) => k),
  };
}

/**
 * The velín. Three lists plus the systemic conditions, the calls for today and
 * whatever is live right now.
 */
router.get('/', async (req, res) => {
  try {
    const { index, people, calls } = await load({ force: req.query.force === '1' });
    const me = personForUser(req.user);
    const { needsUs, risks, agent, systemic, rows } = inbox(index.clients, {
      upcomingCalls: calls.calls,
    });

    const today = todayFor(req);
    const zone = phoneZone(req.user?.username) || undefined;
    const todaysCalls = calls.calls.filter((c) => todayIso(new Date(c.startIso), zone) === today);

    res.json({
      builtAt: index.builtAt,
      brainPath: index.brainPath,
      exists: index.exists,
      me: me ? { key: me.key, displayName: me.displayName } : null,
      people: people.map((p) => ({ key: p.key, displayName: p.displayName })),
      needsUs,
      risks,
      agent,
      systemic,
      calls: {
        configured: calls.configured,
        error: calls.error,
        calendarErrors: calls.calendarErrors || {},
        today: todaysCalls,
        live: calls.live,
        next: calls.calls.find((c) => !c.live) || null,
        calendars: calendarStatus(),
      },
      proposals: { waiting: countPending(), canSend: wahaConfigured() },
      totals: {
        clients: index.clients.filter((c) => c.isActive !== false).length,
        finished: index.clients.filter((c) => c.isActive === false).length,
        critical: rows.filter((r) => r.counts.critical > 0).length,
        needsUs: needsUs.length,
      },
    });
  } catch (err) {
    console.error('[velin] / failed', err);
    res.status(500).json({ error: err?.message || 'velín selhal' });
  }
});

/** The client board, already ordered by how much attention each one needs. */
router.get('/board', async (req, res) => {
  try {
    // Two months ahead, so a call after the holidays does not read as no call.
    const { index, calls } = await load({ days: 60 });
    const { rows } = inbox(index.clients, { upcomingCalls: calls.calls });
    const waOdKdy = whatsappStoji();
    res.json({
      builtAt: index.builtAt,
      waOdKdy,
      clients: rows.map((row) => clientCard(row.client, row, calls, waOdKdy)),
    });
  } catch (err) {
    console.error('[velin] /board failed', err);
    res.status(500).json({ error: err?.message || 'board selhal' });
  }
});

/**
 * One client in full, including the merged timeline.
 *
 * The timeline is the piece that does not exist anywhere else: calls, WhatsApp
 * summaries, Fathom recordings and booked calls are four separate files, and
 * only interleaved do they read as the story of the relationship.
 */
router.get('/client/:slug', async (req, res) => {
  try {
    const { index, calls } = await load();
    const client = index.clients.find((c) => c.slug === req.params.slug);
    if (!client) return res.status(404).json({ error: 'Klient nenalezen' });

    const sig = signalsForClient(client, { upcomingCalls: calls.calls });
    const now = Date.now();

    const timeline = [
      ...client.calls.map((c) => ({
        kind: 'call',
        dateIso: c.dateIso,
        title: c.title || 'Call',
        excerpt: c.excerpt,
        body: c.body || null,
      })),
      ...client.whatsappSummaries.map((w) => ({
        kind: 'whatsapp',
        dateIso: w.dateIso,
        title: 'WhatsApp',
        excerpt: w.excerpt,
        body: w.body || null,
      })),
      ...client.fathom.map((f) => ({
        kind: 'fathom',
        dateIso: f.dateIso,
        title: 'Fathom přepis',
        excerpt: f.file,
      })),
      ...calls.calls
        .filter((c) => c.clientSlug === client.slug)
        .map((c) => ({
          kind: 'booked',
          dateIso: c.startIso.slice(0, 10),
          title: c.title,
          excerpt: `${c.host?.name || 'neznámý host'} · ${c.durationMin ?? '?'} min`,
          future: true,
        })),
    ].sort((a, b) => b.dateIso.localeCompare(a.dateIso));

    res.json({
      client: {
        ...client,
        daysSinceLastCall: client.calls[0] ? daysSince(client.calls[0].dateIso, now) : null,
      },
      signals: sig.signals,
      hidden: sig.hidden,
      ticked: hlidani.listTicked(client.slug),
      score: sig.score,
      timeline,
      calls: calls.calls.filter((c) => c.clientSlug === client.slug),
    });
  } catch (err) {
    console.error('[velin] /client failed', err);
    res.status(500).json({ error: err?.message || 'klient selhal' });
  }
});

/** Booked calls, grouped by day, with whatever is running right now. */
router.get('/calls', async (req, res) => {
  try {
    const { index, people, calls } = await load({ force: req.query.force === '1' });
    const days = Math.min(60, Math.max(1, Number(req.query.days) || 14));
    const full = await getCalls({ clients: index.clients, people, days, includeBlocks: true });

    const byDay = new Map();
    for (const c of full.calls) {
      const day = c.startIso.slice(0, 10);
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push(c);
    }

    res.json({
      configured: full.configured,
      error: full.error,
      calendarErrors: full.calendarErrors || {},
      fetchedAt: full.fetchedAt,
      live: full.live,
      days: [...byDay.entries()].map(([day, items]) => ({ day, calls: items })),
      people: people.map((p) => ({ key: p.key, displayName: p.displayName })),
      unmatched: full.calls.filter((c) => !c.clientSlug).length,
    });
  } catch (err) {
    console.error('[velin] /calls failed', err);
    res.status(500).json({ error: err?.message || 'hovory selhaly' });
  }
});

/**
 * Q4 KPI: targets from workspace/kpi/cile.json, week files from the kpi-raw
 * job, sales calls live from Cal.com. Unknown stays null.
 */
router.get('/kpi', async (req, res) => {
  try {
    res.json(await getKpi({ force: req.query.force === '1' }));
  } catch (err) {
    console.error('[velin] /kpi failed', err);
    res.status(500).json({ error: err?.message || 'KPI selhalo' });
  }
});

/** Force a rebuild after a sync. Cheap: the whole parse is milliseconds. */
router.post('/refresh', async (_req, res) => {
  try {
    const pulled = await pullBrain();
    if (pulled.note) console.warn('[velin] refresh:', pulled.note);
    invalidateBrainIndex();
    const index = await getBrainIndex({ force: true });
    res.json({ ok: true, builtAt: index.builtAt, clients: index.clients.length });
  } catch (err) {
    res.status(500).json({ ok: false, error: err?.message || 'refresh selhal' });
  }
});

/* ------------------------------------------------------------------ */
/* tasks: one list for the morning                                      */
/* ------------------------------------------------------------------ */

/** "Dnes" of this person: their phone's day, or the app's until it reports. */
const todayFor = (req) => todayIso(new Date(), phoneZone(req.user?.username) || undefined);

const DEFAULT_OWNER = () => process.env.BEYOND_DEFAULT_OWNER || getPeople()[0]?.key || 'tim';

function dueKind(due, today) {
  if (!due) return '';
  if (due < today) return 'over';
  if (due === today) return 'today';
  return '';
}

function dueLabel(due, today) {
  if (!due) return null;
  if (due === today) return 'dnes';
  const d = new Date(`${due}T12:00:00`);
  const t = new Date(`${today}T12:00:00`);
  const diff = Math.round((d - t) / 86_400_000);
  if (diff === 1) return 'zítra';
  if (diff === -1) return 'včera';
  if (diff > 1 && diff < 7) return ['neděle', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota'][d.getDay()];
  return `${d.getDate()}. ${d.getMonth() + 1}.`;
}

/**
 * The task list as the velín shows it: the stored tasks, plus every prepared
 * message and every proposed brain change folded in as a task with a prep.
 * Nothing is duplicated into the file; a sent message simply stops appearing.
 */
function composeTasks(index, today) {
  const nameOf = (slug) => index.clients.find((c) => c.slug === slug)?.name || null;
  const shapeClient = (slug) => (slug ? { slug, name: nameOf(slug) || slug } : null);

  const stored = ukoly.listTasks().map((t) => ({
    id: t.id,
    text: t.text,
    priority: t.priority,
    state: t.state,
    client: shapeClient(t.client),
    owner: t.owner,
    createdBy: t.createdBy,
    due: t.due,
    dueLabel: dueLabel(t.due, today),
    dueKind: dueKind(t.due, today),
    note: t.note,
    prep: t.prep,
    createdAt: t.createdAt,
    doneAt: t.doneAt,
    virtual: false,
  }));

  const messages = listProposals({ status: 'pending' }).map((p) => ({
    id: `navrh:${p.id}`,
    text: p.kind === 'shrnuti-callu' ? 'Poslat shrnutí callu' : p.kind === 'pripomenuti' ? 'Připomenout se' : 'Ozvat se',
    priority: p.kind === 'shrnuti-callu' ? 1 : 2,
    state: ukoly.virtualState(`navrh:${p.id}`),
    client: shapeClient(p.clientSlug),
    owner: DEFAULT_OWNER(),
    createdBy: 'agent',
    due: today,
    dueLabel: 'dnes',
    dueKind: 'today',
    note: p.reason,
    prep: {
      kind: 'zprava',
      title: 'Brain připravil zprávu na WhatsApp',
      body: p.body,
      ref: p.id,
      canSend: wahaConfigured(),
      actions: [
        { label: 'Odeslat', action: 'navrh-odeslat', primary: true },
        { label: 'Upravit', action: 'navrh-upravit' },
        { label: 'Zahodit', action: 'navrh-zahodit' },
      ],
    },
    createdAt: p.createdAt,
    doneAt: null,
    virtual: true,
  }));

  const brain = mozek.listProposals({ status: 'pending' }).map((m) => ({
    id: `mozek:${m.id}`,
    text: `Schválit změnu: ${m.path.replace(/^\.claude\/skills\//, 'skill ').replace(/^system\//, '').replace(/\.md$/, '')}`,
    priority: 3,
    state: ukoly.virtualState(`mozek:${m.id}`),
    client: null,
    owner: DEFAULT_OWNER(),
    createdBy: m.source && m.source !== 'agent' ? m.source : 'agent',
    due: null,
    dueLabel: null,
    dueKind: '',
    note: null,
    prep: {
      kind: 'navrh',
      title: m.kind === 'skill' ? 'Brain navrhuje změnu skillu' : 'Brain navrhuje změnu pravidla',
      body: m.reason || '',
      ref: m.id,
      actions: [
        { label: 'Schválit', action: 'mozek-schvalit', primary: true },
        { label: 'Ukázat změnu', action: 'mozek-diff' },
        { label: 'Zahodit', action: 'mozek-zahodit' },
      ],
    },
    createdAt: m.createdAt,
    doneAt: null,
    virtual: true,
  }));

  // What the brain proposed for Instagram and nobody has looked at yet.
  const content = obsah.pending().map((o) => {
    const isReel = o.kind === 'reel';
    const fathomAt = isReel && o.source?.fathom && o.startSec != null
      ? `${o.source.fathom}${o.source.fathom.includes('?') ? '&' : '?'}timestamp=${Math.max(0, Math.floor(o.startSec) - 2)}`
      : null;
    const zdroj = o.zdroj || (isReel && o.source ? `call ${o.client || ''} ${o.source.date || ''}`.trim() : null);
    const body = isReel
      ? [o.hook, '', o.quote ? `„${o.quote}"` : '', '', zdroj ? `Zdroj: ${zdroj}` : '', o.why ? `Proč: ${o.why}` : '', o.broll ? `B-roll: ${o.broll}` : ''].filter((x) => x != null).join('\n').replace(/\n{3,}/g, '\n\n').trim()
      : [o.hook || o.title, '', zdroj ? `Zdroj: ${zdroj}` : '', '', ...(o.slides || []).map((sl, i) => `${i + 1}. ${sl}`)].join('\n').replace(/\n{3,}/g, '\n\n').trim();
    return {
      id: `obsah:${o.id}`,
      text: isReel ? `Reel z callu: ${o.title || o.hook}` : `Stories: ${o.title || o.hook}`,
      priority: 3,
      state: ukoly.virtualState(`obsah:${o.id}`),
      client: shapeClient(o.client),
      owner: DEFAULT_OWNER(),
      createdBy: 'agent',
      due: null,
      dueLabel: null,
      dueKind: '',
      note: isReel && o.startSec != null ? `${fmtSec(o.startSec)} až ${fmtSec(o.endSec)}${o.speaker ? ` · ${o.speaker}` : ''}` : null,
      prep: {
        kind: 'obsah',
        title: isReel ? 'Brain našel moment na reel' : 'Brain připravil stories',
        body,
        ref: o.id,
        images: !isReel && o.studio?.renders?.length ? o.studio.renders : [],
        clip: isReel && o.clip?.status === 'ready' ? `/api/beyond/velin/obsah/${encodeURIComponent(o.id)}/clip` : null,
        link: fathomAt ? { label: 'Přehrát ve Fathomu', url: fathomAt } : o.studio?.url ? { label: 'Upravit ve Story Studiu', url: o.studio.url } : null,
        actions: [
          { label: 'Schválit', action: 'obsah-schvalit', primary: true },
          { label: 'Zahodit', action: 'obsah-zahodit' },
        ],
      },
      createdAt: o.createdAt,
      doneAt: null,
      virtual: true,
    };
  });

  return [...stored, ...messages, ...brain, ...content];
}

function fmtSec(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Where to open Story Studio so it is already logged in: the studio accepts
 * the same API key the agent uses, as a one-shot login link. The key never
 * needs typing; the browser follows the link inside the Stories tab.
 */
router.get('/studio', async (_req, res) => {
  try {
    const all = await listConnectors();
    const c = all.find((x) => x.enabled && /stories\.growbeyond\.cz|story/i.test(`${x.url} ${x.name}`) && /^Bearer\s+\S+/.test(x.headers?.Authorization || ''));
    const base = (process.env.BEYOND_STORY_STUDIO_URL || 'https://stories.growbeyond.cz').replace(/\/+$/, '');
    if (!c) return res.json({ url: base, signedIn: false });
    const key = c.headers.Authorization.replace(/^Bearer\s+/, '');
    res.json({ url: `${base}/api/auth/login?key=${encodeURIComponent(key)}&next=%2F`, signedIn: true });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'studio failed' });
  }
});

/* ---- content line ------------------------------------------------- */

router.get('/planner', (_req, res) => {
  try {
    res.json(planner.list());
  } catch (err) {
    res.status(500).json({ ok: false, error: err?.message || 'planner se nenačetl' });
  }
});

router.post('/planner', async (req, res) => {
  try {
    const card = await planner.add(req.body || {}, { by: req.user?.username || 'app' });
    res.json({ ok: true, card });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'kartu nešlo přidat' });
  }
});

router.post('/planner/z-notionu', async (req, res) => {
  try {
    res.json({ ok: true, ...(await planner.importFromNotion({ by: req.user?.username || 'app' })) });
  } catch (err) {
    res.status(502).json({ ok: false, error: err?.message || 'import z Notionu selhal' });
  }
});

// Instagram přes Beo. Stav se ptá najednou za všechny karty na obrazovce.
router.get('/planner/instagram', async (req, res) => {
  try {
    const ids = String(req.query.ids || '').split(',').map((s) => s.trim()).filter(Boolean);
    res.json({ ok: true, ...(await beoPublikace.stav(ids)) });
  } catch (err) {
    // Schválně 200: Cloudflare tunel by odpověď 502 nahradil svou stránkou
    // a planner by místo důvodu (chybí klíč, Beo spí) ukázal jen číslo.
    res.json({ ok: false, posty: {}, error: err?.message || 'Beo neodpovědělo' });
  }
});

router.post('/planner/instagram/nahrani', async (req, res) => {
  try {
    res.json({ ok: true, ...(await beoPublikace.nahrani(req.body?.soubory || [])) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'nahrání nešlo připravit' });
  }
});

router.post('/planner/instagram/novy', async (req, res) => {
  try {
    res.json({ ok: true, ...(await beoPublikace.novy(req.body || {})) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'reel nešlo naplánovat' });
  }
});

router.post('/planner/:id/instagram', async (req, res) => {
  try {
    res.json({ ok: true, post: await beoPublikace.naplanuj(req.params.id, req.body || {}) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'příspěvek nešlo naplánovat' });
  }
});

router.patch('/planner/instagram/:postId', async (req, res) => {
  try {
    res.json({ ok: true, post: await beoPublikace.uprav(req.params.postId, req.body || {}) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'příspěvek nešlo upravit' });
  }
});

router.delete('/planner/instagram/:postId', async (req, res) => {
  try {
    await beoPublikace.zrus(req.params.postId);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'příspěvek nešlo zrušit' });
  }
});

router.patch('/planner/:id', async (req, res) => {
  try {
    const card = await planner.update(req.params.id, req.body || {}, { by: req.user?.username || 'app' });
    // Nový den karty posune i reel, který na ni v Beovi čeká, ať nevyjde jindy.
    let posunutoIg = null;
    if (req.body?.datum) {
      posunutoIg = await beoPublikace.posunKeKarte(req.params.id, card.datum).catch((err) => ({ chyba: err?.message || 'reel se neposunul' }));
    }
    res.json({ ok: true, card, posunutoIg });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'kartu nešlo upravit' });
  }
});

router.delete('/planner/:id', async (req, res) => {
  try {
    const zrusenoIg = await beoPublikace.zrusKeKarte(req.params.id);
    await planner.remove(req.params.id, { by: req.user?.username || 'app' });
    res.json({ ok: true, zrusenoIg });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'kartu nešlo smazat' });
  }
});

router.get('/obsah', (_req, res) => {
  res.json({ items: obsah.listItems() });
});

router.patch('/obsah/:id', async (req, res) => {
  try {
    const by = req.user?.username || 'velin';
    const it = await obsah.updateItem(req.params.id, req.body || {}, { by });
    // Approved means it goes on the plan, there is one place to look.
    if (req.body?.state === 'schvaleno') await planner.addFromProposal(it, { by });
    // An approved moment gets its clip cut right away, and a moment whose
    // seconds changed gets a fresh one.
    // A discarded moment does not keep its video around.
    if (req.body?.state === 'zahozeno' && it.kind === 'reel') {
      removeClipFile(it.id);
      if (it.clip) await obsah.updateItem(it.id, { clip: null }, { by }).catch(() => {});
    }
    const secondsChanged = req.body?.startSec !== undefined || req.body?.endSec !== undefined;
    if (it.kind === 'reel' && it.source?.fathom && ((req.body?.state === 'schvaleno' && it.clip?.status !== 'ready') || (secondsChanged && it.clip))) {
      void cutForItem(it, by);
    }
    res.json({ ok: true, item: it });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'nešlo upravit' });
  }
});

router.post('/obsah/:id/strih', async (req, res) => {
  const item = obsah.getItem(req.params.id);
  if (!item) return res.status(404).json({ ok: false, error: 'položka neexistuje' });
  if (item.kind !== 'reel') return res.status(400).json({ ok: false, error: 'střih jde jen u reelu' });
  if (!item.source?.fathom) return res.status(400).json({ ok: false, error: 'chybí odkaz na Fathom' });
  void cutForItem(item, req.user?.username || 'velin');
  res.json({ ok: true, status: 'cutting' });
});

router.get('/obsah/:id/clip', (req, res) => {
  const file = clipFileFor(req.params.id);
  if (!file) return res.status(404).json({ error: 'výsek ještě není' });
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Cache-Control', 'private, max-age=60');
  res.sendFile(file);
});

router.delete('/obsah/:id', async (req, res) => {
  try {
    removeClipFile(req.params.id);
    await obsah.removeItem(req.params.id, { by: req.user?.username || 'velin' });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'nešlo smazat' });
  }
});

/* ------------------------------------------------------------------ */
/* the boards                                                          */
/* ------------------------------------------------------------------ */

/**
 * Two boards over the same data the velín already has: who on the team is
 * carrying what, and how each client is doing. A column per person (only
 * people who can log in get one, plus one for what nobody has taken), and a
 * column per stage of the relationship.
 */
router.get('/tabule', async (req, res) => {
  try {
    const { index, calls } = await load();
    const me = personForUser(req.user);
    const logins = new Set(userDb.listUsernames().map((u) => String(u).toLowerCase()));
    const withLogin = getPeople().filter((p) => p.usernames.some((u) => logins.has(String(u).toLowerCase())));
    // A board with no columns would be worse than a wrong one: if nobody's
    // login matches (a fresh box, renamed accounts), show the whole team.
    const people = (withLogin.length ? withLogin : getPeople())
      .map((p) => ({ key: p.key, displayName: p.displayName, avatar: `/avatars/${p.key}.jpg` }));
    const { rows } = inbox(index.clients, { upcomingCalls: calls.calls });
    res.json({
      me: me ? me.key : DEFAULT_OWNER(),
      today: todayFor(req),
      people,
      tasks: composeTasks(index, todayFor(req)),
      stages: STAGES,
      clients: rows.map((row) => {
        const card = clientCard(row.client, row, calls, whatsappStoji());
        return { ...card, ...stageFor(card) };
      }),
    });
  } catch (err) {
    console.error('[velin] /tabule failed', err);
    res.status(500).json({ error: err?.message || 'tabule selhala' });
  }
});

/**
 * The few numbers the left panel shows next to its items. Cheap on purpose:
 * it runs on every screen, so it reads the cached index and nothing else.
 */
router.get('/pocty', async (req, res) => {
  try {
    const index = await getBrainIndex();
    const me = personForUser(req.user)?.key || DEFAULT_OWNER();
    const today = todayFor(req);
    const tasks = ukoly.listTasks().filter((t) => t.state !== 'done');
    res.json({
      velin: tasks.filter((t) => (t.owner === me || t.owner === 'all') && t.due && t.due <= today).length,
      klienti: index.clients.filter((c) => c.isActive !== false).length,
      obsah: obsah.pending().length,
      navrhy: countPending(),
    });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'počty selhaly' });
  }
});

/** Move a client's card, or (stage: null) hand it back to the signals. */
router.patch('/tabule/klient/:slug', async (req, res) => {
  try {
    const out = await setStage(req.params.slug, req.body?.stage ?? null, { by: req.user?.username || 'velin' });
    res.json({ ok: true, ...out });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'nešlo přesunout' });
  }
});

router.get('/ukoly', async (req, res) => {
  try {
    const index = await getBrainIndex();
    const me = personForUser(req.user);
    res.json({
      me: me ? me.key : DEFAULT_OWNER(),
      tz: tz(),
      today: todayFor(req),
      people: getPeople().map((p) => ({ key: p.key, displayName: p.displayName, avatar: `/avatars/${p.key}.jpg` })),
      clients: index.clients.filter((c) => c.isActive !== false).map((c) => ({ slug: c.slug, name: c.name })),
      tasks: composeTasks(index, todayFor(req)),
    });
  } catch (err) {
    console.error('[velin] /ukoly failed', err);
    res.status(500).json({ error: err?.message || 'úkoly selhaly' });
  }
});

/** Create from quick text (`{ quick: "p1 dnes zavolat Pavlovi" }`) or from fields. */
router.post('/ukoly', async (req, res) => {
  try {
    const index = await getBrainIndex();
    const me = personForUser(req.user)?.key || DEFAULT_OWNER();
    const body = req.body || {};
    let fields = body;
    if (typeof body.quick === 'string') {
      // When you are looking at someone else's list, a task you add there is
      // theirs unless the text says otherwise.
      const known = getPeople().some((p) => p.key === body.owner);
      fields = ukoly.parseQuick(body.quick, {
        zone: phoneZone(req.user?.username) || undefined,
        me: known ? body.owner : me,
        clients: index.clients.filter((c) => c.isActive !== false).map((c) => ({ slug: c.slug, name: c.name, first: c.name.split(' ')[0] })),
      });
    }
    // The list you add from decides the day, unless the text names one.
    if (!fields.due && /^\d{4}-\d{2}-\d{2}$/.test(body.defaultDue || '')) fields = { ...fields, due: body.defaultDue };
    const task = await ukoly.createTask({ ...fields, createdBy: me });
    res.json({ ok: true, task });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'nešlo založit' });
  }
});

/** Just look at what quick add would make of a line. */
router.post('/ukoly/parse', async (req, res) => {
  try {
    const index = await getBrainIndex();
    const me = personForUser(req.user)?.key || DEFAULT_OWNER();
    const known = getPeople().some((p) => p.key === req.body?.owner);
    const parsed = ukoly.parseQuick(String(req.body?.quick || ''), {
      zone: phoneZone(req.user?.username) || undefined,
      me: known ? req.body.owner : me,
      clients: index.clients.filter((c) => c.isActive !== false).map((c) => ({ slug: c.slug, name: c.name, first: c.name.split(' ')[0] })),
    });
    res.json({ ...parsed, clientName: parsed.client ? index.clients.find((c) => c.slug === parsed.client)?.name || null : null });
  } catch (err) {
    res.status(400).json({ error: err?.message || 'parse selhal' });
  }
});

router.patch('/ukoly/:id', async (req, res) => {
  try {
    const by = req.user?.username || 'velin';
    const id = req.params.id;
    if (id.startsWith('navrh:') || id.startsWith('mozek:') || id.startsWith('obsah:')) {
      if (req.body?.state == null) return res.status(400).json({ ok: false, error: 'u připravené věci jde měnit jen stav' });
      await ukoly.setVirtualState(id, req.body.state, { by });
      return res.json({ ok: true, id, state: req.body.state });
    }
    const task = await ukoly.updateTask(id, req.body || {}, { by });
    res.json({ ok: true, task });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'nešlo upravit' });
  }
});

router.delete('/ukoly/:id', async (req, res) => {
  try {
    await ukoly.removeTask(req.params.id, { by: req.user?.username || 'velin' });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'nešlo smazat' });
  }
});

/** A prepared file (a draft, a brief) the velín wants to show inline. */
router.get('/soubor', (req, res) => {
  const rel = String(req.query.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!rel || rel.includes('..') || !/^workspace\//.test(rel)) return res.status(400).json({ error: 'jen soubory z workspace/' });
  try {
    res.json({ path: rel, text: fs.readFileSync(path.join(resolveBrainPath(), rel), 'utf8') });
  } catch {
    res.status(404).json({ error: 'soubor neexistuje' });
  }
});

/* ------------------------------------------------------------------ */
/* prepared messages                                                   */
/* ------------------------------------------------------------------ */

/** What is written and waiting for a click. */
router.get('/navrhy', (req, res) => {
  try {
    res.json({
      canSend: wahaConfigured(),
      pending: listProposals({ status: 'pending' }),
      recent: listProposals({ status: 'all', limit: 20 }).filter((p) => p.status !== 'pending'),
    });
  } catch (err) {
    console.error('[velin] /navrhy failed', err);
    res.status(500).json({ error: err?.message || 'návrhy selhaly' });
  }
});

/** Edit the text before sending. */
router.patch('/navrhy/:id', (req, res) => {
  try {
    const updated = editProposal(Number(req.params.id), req.body?.body, req.user?.username);
    res.json({ ok: true, proposal: updated });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'úprava selhala' });
  }
});

router.post('/navrhy/:id/zahodit', (req, res) => {
  try {
    res.json({ ok: true, proposal: rejectProposal(Number(req.params.id), req.user?.username) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'nešlo zahodit' });
  }
});

/** WAHA's answer in words that say what to do about it. */
function explainWaha(message) {
  const m = String(message);
  if (/\b401\b/.test(m)) return 'WhatsApp (WAHA) odmítl klíč: v nastavení je starý BEYOND_WAHA_API_KEY';
  if (/\b404\b/.test(m)) return 'WAHA nezná tuhle session nebo chat, zpráva se neodeslala';
  if (/422/.test(m)) return 'WAHA zprávu odmítla, nejspíš neplatné číslo nebo skupina';
  if (/neodpověděla/.test(m)) return m;
  return m;
}

/**
 * Send it. The stored text goes out untouched — the point of the click is that
 * what was read is what leaves, so nothing re-renders it here.
 */
router.post('/navrhy/:id/odeslat', async (req, res) => {
  const id = Number(req.params.id);
  try {
    const p = getProposal(id);
    if (!p) return res.status(404).json({ ok: false, error: 'Návrh neexistuje' });
    if (p.status !== 'pending') {
      return res.status(409).json({ ok: false, error: `Návrh je ve stavu ${p.status}` });
    }
    if (p.channel !== 'whatsapp') {
      return res.status(400).json({ ok: false, error: `Kanál ${p.channel} zatím neumíme` });
    }
    // Leaves from the number of whoever pressed send. No fallback to the other
    // number on failure: a client must not get a message from someone who didn't send it.
    const session = personForUser(req.user)?.wahaSession || undefined;
    console.log(`[velin] ${req.user?.username} odesílá návrh ${id} klientovi ${p.clientSlug} (session ${session || 'default'})`);
    await sendText({ chatId: p.target, text: p.body, session });
    res.json({ ok: true, proposal: markSent(id, req.user?.username) });
  } catch (err) {
    const message = err?.message || 'odeslání selhalo';
    console.error(`[velin] odeslání návrhu ${id} selhalo:`, message);
    try {
      markFailed(id, message);
    } catch { /* keep the original error */ }
    // 200 with ok:false on purpose: a 5xx gets swapped for the proxy's own
    // error page on the way through Cloudflare, and the screen then shows
    // "HTTP 502" instead of the reason WhatsApp gave.
    res.json({ ok: false, error: explainWaha(message) });
  }
});

/* ------------------------------------------------------------------ */
/* the agent                                                           */
/* ------------------------------------------------------------------ */

/** What the agent does, when it last did it, and how the last runs went. */
/** What the brain spent and how much of the account is left. */
router.get('/spotreba', async (req, res) => {
  try {
    const [report, limits] = await Promise.all([
      Promise.resolve(usageReport()),
      subscriptionLimits({ force: req.query.force === '1' }),
    ]);
    res.json({ ...report, limits, brain: brainShare(limits) });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'spotřeba selhala' });
  }
});

router.get('/agent', (_req, res) => {
  try {
    res.json({
      scheduler: schedulerStatus(),
      jobs: describeJobs(),
      runs: listRuns({ limit: 30 }),
      events: listEvents({ limit: 20 }),
      routes: listRoutes(),
      mozek: { pending: mozek.countPending() },
      pamet: { agent: memorySnapshot('agent'), tim: memorySnapshot('tim') },
    });
  } catch (err) {
    console.error('[velin] /agent failed', err);
    res.status(500).json({ error: err?.message || 'agent selhal' });
  }
});

/* ---- routines: the person's own view of custom tasks -------------- */

const ROUTINE_ERROR = 'Tuhle rutinu nastavil někdo jiný';

const routineOf = (req) => {
  const task = getTask(req.params.name);
  if (!task) throw new Error('Rutina neexistuje');
  if (task.createdBy !== req.user?.username) throw new Error(ROUTINE_ERROR);
  return task;
};

router.get('/rutiny', (req, res) => {
  res.json({
    rutiny: listRoutines(req.user.username),
    sablony: ROUTINE_TEMPLATES,
    notifikace: pushSubscriptionsDb.getSubscriptions(req.user.id).length > 0,
    pasmo: phoneZone(req.user.username),
  });
});

router.post('/rutiny/pasmo', async (req, res) => {
  try {
    res.json({ ok: true, zmeneno: await reportRoutineZone(req.user.username, req.body?.zone) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'pásmo nešlo uložit' });
  }
});

router.get('/rutiny/:name', (req, res) => {
  try {
    res.json(req.params.name === BRIEF_ROUTINE ? briefDetail() : routineDetail(routineOf(req)));
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'rutina se nenačetla' });
  }
});

router.post('/rutiny', async (req, res) => {
  try {
    const { title, prompt, schedule, notion } = req.body || {};
    const task = await createTask({
      title,
      prompt,
      schedule,
      deliver: { kind: 'push' },
      mcp: notion ? ['notion'] : [],
      createdBy: req.user.username,
    });
    skipMissedSlot(task);
    res.json({ ok: true, rutina: routineView(task) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'rutina nešla založit' });
  }
});

router.patch('/rutiny/:name', async (req, res) => {
  try {
    const current = routineOf(req);
    const { title, prompt, schedule, enabled, notion } = req.body || {};
    const task = await updateTask(
      current.name,
      { title, prompt, schedule, enabled, ...(notion == null ? {} : { mcp: notion ? ['notion'] : [] }) },
      { by: req.user.username },
    );
    // Moving a morning routine or switching it back on in the evening must not
    // fire this morning's slot right now.
    if (schedule || enabled === true) skipMissedSlot(task);
    res.json({ ok: true, rutina: routineView(task) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'rutina nešla upravit' });
  }
});

router.delete('/rutiny/:name', async (req, res) => {
  try {
    const current = routineOf(req);
    await removeTask(current.name, { by: req.user.username });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'rutina nešla smazat' });
  }
});

/** Through the queue: something else may be running, and the tick waits for it. */
router.post('/rutiny/:name/spustit', (req, res) => {
  try {
    const current = routineOf(req);
    enqueueInternal({ job: current.name, event: 'rucne', context: {} });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'rutina nešla spustit' });
  }
});

/* ---- the phone widget's key ---- */

router.get('/widget', (req, res) => {
  const row = widgetKeysDb.getForUser(req.user.id);
  res.json({ klic: Boolean(row), vytvoren: row?.created_at || null, pouzit: row?.last_used_at || null });
});

/** Shown once, only its hash is kept. A new key replaces the old one. */
router.post('/widget/klic', (req, res) => {
  res.json({ ok: true, klic: widgetKeysDb.issue(req.user.id) });
});

router.delete('/widget/klic', (req, res) => {
  widgetKeysDb.revoke(req.user.id);
  res.json({ ok: true });
});

/* ---- apps this person let into the tasks over MCP ---- */

router.get('/aplikace', (req, res) => {
  res.json({ url: `${mcpBase()}/mcp`, apps: mcpOauthDb.listForUser(req.user.id) });
});

router.delete('/aplikace/:clientId', (req, res) => {
  mcpOauthDb.disconnect(req.user.id, req.params.clientId);
  res.json({ ok: true });
});

/* ---- co hlídat: what a person decides about a client's signals ---- */

/** The client from the index, or a 404. Also what keeps the slug out of paths it should not reach. */
async function clientOf(req, res) {
  const { index, calls } = await load();
  const client = index.clients.find((c) => c.slug === req.params.slug);
  if (!client) res.status(404).json({ ok: false, error: 'Klient nenalezen' });
  return client ? { client, calls } : null;
}

router.post('/client/:slug/signal/:type', async (req, res) => {
  try {
    const found = await clientOf(req, res);
    if (!found) return;
    const { hidden, signals } = signalsForClient(found.client, { upcomingCalls: found.calls.calls });
    const signal = [...signals, ...hidden].find((s) => s.type === req.params.type);
    if (!signal) return res.status(404).json({ ok: false, error: 'Tahle položka už na seznamu není' });
    hlidani.decideSignal(found.client.slug, signal.type, {
      action: req.body?.action,
      stopa: signal.stopa,
      by: req.user?.username,
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'nešlo uložit' });
  }
});

/** Etapy z Notionu zvlášť, ať na ně nečeká zbytek klienta. */
router.get('/client/:slug/etapy', async (req, res) => {
  try {
    const found = await clientOf(req, res);
    if (!found) return;
    res.json({ etapy: await getEtapy(found.client.slug) });
  } catch (err) {
    console.error('[velin] /etapy failed', err);
    res.status(500).json({ error: err?.message || 'etapy selhaly' });
  }
});

router.post('/client/:slug/etapa', async (req, res) => {
  try {
    const found = await clientOf(req, res);
    if (!found) return;
    await setEtapa(found.client.slug, req.body?.etapa || null, { by: req.user?.username });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'etapa nešla uložit' });
  }
});

router.post('/client/:slug/slib', async (req, res) => {
  try {
    const found = await clientOf(req, res);
    if (!found) return;
    const { text, akce = 'hotovo' } = req.body || {};
    if (!text || !['hotovo', 'vyradit', 'vratit'].includes(akce)) throw new Error('neznámá akce');
    const by = req.user?.username;
    if (akce === 'vratit') await reopenPromise(found.client.slug, text, { by });
    else await closePromise(found.client.slug, text, { dropped: akce === 'vyradit', by });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'slib nešel odškrtnout' });
  }
});

router.post('/client/:slug/vlajka', async (req, res) => {
  try {
    const found = await clientOf(req, res);
    if (!found) return;
    const { title, action } = req.body || {};
    if (action !== 'uzavrit' && action !== 'trva') throw new Error('neznámá akce');
    await moveFlag(found.client.slug, title, action, { today: todayFor(req), by: req.user?.username });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'vlajka nešla změnit' });
  }
});

/** Take back something the brain ticked off by itself. */
router.post('/client/:slug/odskrtnuto/:id/vratit', async (req, res) => {
  try {
    const found = await clientOf(req, res);
    if (!found) return;
    const entry = hlidani.getTicked(req.params.id);
    if (!entry || entry.slug !== found.client.slug) throw new Error('položka neexistuje');
    if (entry.kind === 'ukol') await ukoly.updateTask(entry.ref, { state: 'none', note: entry.puvodni || null }, { by: req.user?.username });
    else await reopenPromise(found.client.slug, entry.ref, { by: req.user?.username });
    hlidani.markTakenBack(entry.id, req.user?.username);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'nešlo vrátit' });
  }
});

/* ---- custom tasks and schedules --------------------------------- */

router.post('/agent/tasks', async (req, res) => {
  try {
    const task = await createTask({ ...req.body, createdBy: req.user?.username || 'velin' });
    res.json({ ok: true, task });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'nešlo založit' });
  }
});

router.patch('/agent/tasks/:name', async (req, res) => {
  try {
    const task = await updateTask(req.params.name, req.body || {}, { by: req.user?.username || 'velin' });
    res.json({ ok: true, task });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'nešlo upravit' });
  }
});

router.delete('/agent/tasks/:name', async (req, res) => {
  try {
    await removeTask(req.params.name, { by: req.user?.username || 'velin' });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'nešlo zrušit' });
  }
});

/** Override (or reset with null) the schedule of a built-in job. */
router.patch('/agent/schedule/:job', async (req, res) => {
  try {
    const schedule = await setScheduleOverride(req.params.job, req.body?.schedule ?? null, { by: req.user?.username || 'velin' });
    res.json({ ok: true, job: req.params.job, schedule });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'nešlo změnit' });
  }
});

/* ---- proposals to change the brain's rules ----------------------- */

router.get('/agent/mozek', (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : 'pending';
  res.json({ items: mozek.listProposals({ status }) });
});

router.post('/agent/mozek/:id/schvalit', async (req, res) => {
  try {
    const r = await mozek.approve(Number(req.params.id), req.user?.username || 'velin');
    console.log(`[velin] ${req.user?.username} schválil návrh do mozku #${req.params.id}`);
    res.json(r);
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'nešlo schválit' });
  }
});

router.post('/agent/mozek/:id/zahodit', (req, res) => {
  try {
    res.json(mozek.reject(Number(req.params.id), req.user?.username || 'velin'));
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'nešlo zahodit' });
  }
});

/** Run one job now. Answers immediately; the run shows up in the log. */
router.post('/agent/run/:job', async (req, res) => {
  try {
    const name = req.params.job;
    console.log(`[velin] ${req.user?.username} spustil ručně ${name}`);
    res.json({ ok: true, started: name });
    runJob(name, { triggerKind: 'manual', triggerDetail: req.user?.username || null }).catch(
      (err) => console.error('[velin] ruční běh selhal', err?.message || err),
    );
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'nešlo spustit' });
  }
});

/** Turn a single job on or off. */
router.post('/agent/job/:job', (req, res) => {
  const enabled = Boolean(req.body?.enabled);
  setJobEnabled(req.params.job, enabled);
  console.log(`[velin] ${req.user?.username} ${enabled ? 'zapnul' : 'vypnul'} ${req.params.job}`);
  res.json({ ok: true, job: req.params.job, enabled });
});

/** The kill switch for everything at once. */
router.post('/agent/pause', (req, res) => {
  const paused = setPaused(Boolean(req.body?.paused));
  console.log(`[velin] ${req.user?.username} ${paused ? 'pozastavil' : 'pustil'} agenta`);
  res.json({ ok: true, paused });
});

/* ---- settings from the app, not from the box ---------------------- */

router.get('/nastaveni', (_req, res) => {
  res.json({ items: describeSettings() });
});

router.put('/nastaveni', async (req, res) => {
  try {
    const values = req.body?.values || {};
    // A calendar address is tried before it is kept: a wrong link is told
    // to the person now, not to the log every five minutes.
    for (const [k, v] of Object.entries(values)) {
      if (/^BEYOND_ICS_/.test(k) && String(v || '').trim()) await testIcsUrl(v);
    }
    const changed = saveSettings(req.body?.values || {}, { by: req.user?.username || 'velin' });
    invalidateWahaConfig();
    invalidatePeopleCache();
    invalidateCalendars();
    invalidateCallsCache();
    invalidateGoogle();
    if (changed.includes('BEYOND_TG_POLLING') && process.env.BEYOND_TG_POLLING === '1') {
      startTelegramBot().catch((err) => console.error('[tg-bot] start po uložení selhal', err?.message || err));
    }
    console.log(`[velin] ${req.user?.username} uložil nastavení: ${changed.join(', ')}`);
    res.json({ ok: true, changed, items: describeSettings() });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'uložení selhalo' });
  }
});

/* ---- the Google account that plans meetings ------------------------ */

router.get('/google', (_req, res) => {
  res.json(googleStatus());
});

router.post('/google/povolit', (req, res) => {
  try {
    console.log(`[velin] ${req.user?.username} připojuje Google účet`);
    res.json({ ok: true, url: beginAuthorization() });
  } catch (err) {
    res.status(400).json({ ok: false, error: err?.message || 'nešlo začít' });
  }
});

router.post('/google/odpojit', (req, res) => {
  disconnectGoogle();
  console.log(`[velin] ${req.user?.username} odpojil Google účet`);
  res.json({ ok: true });
});

/** Whether the calendar is wired up at all, for the settings surface. */
router.get('/status', (_req, res) => {
  res.json({ calcom: callsConfigured(), calendars: calendarStatus() });
});

export default router;
