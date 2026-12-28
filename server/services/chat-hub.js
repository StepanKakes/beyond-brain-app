/**
 * Beyond chat: the shared state of one conversation, independent of any window.
 *
 * The answer belongs to the chat, not to the browser that asked. A hub keeps
 * the events of the current run (from a prompt sent into a quiet chat until
 * everything it started is over) and passes them to every window that has the
 * chat open. Each event has a number, so a window that slept, lost its socket
 * or was opened later can tell what it is missing and gets the whole run again.
 *
 * Nothing here knows the SDK. `claude-sdk.js` calls `send`, sockets `attach`.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { writeFileAtomic } from '../utils/atomic-write.js';

const OPEN = 1;
const TEXT_LIMIT = 2000;
// A run past this size is no longer kept whole; a window then reads the
// transcript from disk and gets only the message being written.
const MAX_EVENTS = 4000;
const MAX_CHARS = 3_000_000;

const hubs = new Map();
const hubsByRunId = new Map();

const short = (value) => (typeof value === 'string' && value.length > TEXT_LIMIT ? `${value.slice(0, TEXT_LIMIT)}…` : value);

/** Whole file reads and tool dumps have no place in a replay, the chat shows only their start. */
function slim(msg) {
  if (msg.kind === 'tool_result') return { ...msg, content: short(msg.content), toolUseResult: undefined };
  if (msg.kind === 'tool_use' && msg.toolInput && typeof msg.toolInput === 'object') {
    return {
      ...msg,
      toolInput: Object.fromEntries(Object.entries(msg.toolInput).map(([key, value]) => [
        key,
        value && typeof value === 'object' ? short(JSON.stringify(value)) : short(value),
      ])),
    };
  }
  return msg;
}

/** Events a late window cannot use: approvals are sent apart, as they stand now. */
const isPassing = (msg) => msg.kind === 'permission_request' || msg.kind === 'permission_cancelled'
  || msg.kind === 'session_created' || msg.kind === 'status' || msg.kind === 'thinking';

class ChatHub {
  constructor() {
    this.isChatHub = true;
    this.sessionId = null;
    this.userId = null;
    this.username = null;
    this.viewers = new Set();
    this.touchedAt = Date.now();
    this.run = null;
  }

  attach(viewer, { userId, username } = {}) {
    if (!viewer || typeof viewer.send !== 'function') return;
    this.viewers.add(viewer);
    if (userId !== undefined) this.userId = userId;
    if (username !== undefined) this.username = username;
    this.touchedAt = Date.now();
  }

  detach(viewer) {
    this.viewers.delete(viewer);
  }

  get watched() {
    for (const viewer of this.viewers) {
      if (viewer.ws && viewer.ws.readyState !== OPEN) this.viewers.delete(viewer);
    }
    return this.viewers.size > 0;
  }

  /** A prompt entered the chat. `fresh` when the chat was quiet and a new run begins. */
  prompt({ mid, text, display, clientRunId, fresh }) {
    if (fresh || !this.run) {
      this.run = { id: randomUUID(), startedAt: Date.now(), seq: 0, events: [], chars: 0, whole: true };
    }
    this.send({ kind: 'user_turn', mid: mid || randomUUID(), text, display: display || text, clientRunId, sessionId: this.sessionId });
  }

  send(msg) {
    this.touchedAt = Date.now();
    let out = msg;
    if (this.run) {
      this.run.seq += 1;
      out = { ...msg, run: this.run.id, seq: this.run.seq };
      this.#keep(out);
    }
    for (const viewer of this.viewers) {
      if (viewer.ws && viewer.ws.readyState !== OPEN) {
        this.viewers.delete(viewer);
        continue;
      }
      try {
        viewer.send(out);
      } catch (err) {
        // One broken window must not take the answer from the others.
        this.viewers.delete(viewer);
        console.warn('[chat-hub] viewer dropped:', err?.message || err);
      }
    }
  }

  #keep(msg) {
    const { run } = this;
    if (!run.whole || isPassing(msg)) return;
    const last = run.events[run.events.length - 1];
    if (msg.kind === 'stream_delta') {
      run.chars += (msg.content || '').length;
      // Words of one message are one event, a replay does not need them apart.
      if (last?.kind === 'stream_delta') last.content += msg.content || '';
      else run.events.push({ kind: 'stream_delta', content: msg.content || '', seq: msg.seq });
    } else {
      // The finished message takes the place of its words.
      if (last?.kind === 'stream_delta' && msg.kind === 'text' && msg.role !== 'user') run.events.pop();
      const event = slim(msg);
      run.chars += JSON.stringify(event).length;
      run.events.push(event);
    }
    if (run.events.length > MAX_EVENTS || run.chars > MAX_CHARS) {
      run.whole = false;
      run.events = [];
    }
  }

  /** The run as a window needs it. `have` is what the window already shows. */
  snapshot(have = {}) {
    const { run } = this;
    if (!run) return { run: null, seq: 0 };
    const base = { run: run.id, seq: run.seq, startedAt: run.startedAt };
    if (have.run === run.id && have.seq === run.seq) return { ...base, inSync: true };
    return run.whole ? { ...base, events: run.events } : base;
  }

  setSessionId(sessionId) {
    if (!sessionId || this.sessionId === sessionId) return;
    this.sessionId = sessionId;
    const older = hubs.get(sessionId);
    if (older && older !== this) older.viewers.forEach((viewer) => this.viewers.add(viewer));
    hubs.set(sessionId, this);
  }

  getSessionId() {
    return this.sessionId;
  }
}

export function hubFor(sessionId, clientRunId = null) {
  let hub = (sessionId && hubs.get(sessionId)) || (clientRunId && hubsByRunId.get(clientRunId)) || null;
  if (!hub) {
    hub = new ChatHub();
    hub.setSessionId(sessionId);
  }
  if (clientRunId) {
    hubsByRunId.set(clientRunId, hub);
    if (hubsByRunId.size > 300) hubsByRunId.delete(hubsByRunId.keys().next().value);
  }
  return hub;
}

export const findHub = (sessionId) => hubs.get(sessionId) || null;
export const findHubByRunId = (clientRunId) => hubsByRunId.get(clientRunId) || null;

export function detachEverywhere(viewer) {
  for (const hub of hubs.values()) hub.detach(viewer);
  for (const hub of hubsByRunId.values()) hub.detach(viewer);
}

/** Forget chats nobody has open and nothing runs in. */
export function pruneHubs(isBusy, maxAgeMs = 60 * 60 * 1000) {
  for (const [sessionId, hub] of hubs) {
    if (hub.watched || isBusy(sessionId) || Date.now() - hub.touchedAt < maxAgeMs) continue;
    hubs.delete(sessionId);
  }
}

/* ------------------------------------------------------------------ */
/* each message exactly once                                           */
/* ------------------------------------------------------------------ */

const seenMessages = new Set();

/** A window repeats a message until it is confirmed. True only the first time. */
export function firstTimeSeen(mid) {
  if (seenMessages.has(mid)) return false;
  seenMessages.add(mid);
  if (seenMessages.size > 2000) seenMessages.delete(seenMessages.values().next().value);
  return true;
}

/* ------------------------------------------------------------------ */
/* runs cut off by a restart of the machine or the service             */
/* ------------------------------------------------------------------ */

const JOURNAL = path.join(os.homedir(), '.cloudcli', 'beyond-running-chats.json');
const running = new Map();
const interrupted = new Set();
let journalWrite = Promise.resolve();

function writeJournal() {
  journalWrite = journalWrite
    .then(() => writeFileAtomic(JOURNAL, JSON.stringify([...running.keys()])))
    .catch((err) => console.warn('[chat-hub] journal write failed:', err?.message || err));
  return journalWrite;
}

/** Once, when the server starts: whatever is still written down never finished. */
export function loadInterruptedRuns() {
  try {
    for (const id of JSON.parse(fs.readFileSync(JOURNAL, 'utf8'))) interrupted.add(id);
    fs.rmSync(JOURNAL, { force: true });
  } catch {
    /* nothing was running when the server stopped */
  }
}

export function markRunning(sessionId) {
  if (!sessionId) return;
  interrupted.delete(sessionId);
  if (running.has(sessionId)) return;
  running.set(sessionId, true);
  void writeJournal();
}

export function markIdle(sessionId) {
  if (sessionId && running.delete(sessionId)) void writeJournal();
}

export const wasInterrupted = (sessionId) => interrupted.has(sessionId);
