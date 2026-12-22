import { authenticatedFetch } from '../../../utils/api';

/**
 * Beyond Brain velín — typed reads of `/api/beyond/velin`.
 *
 * Everything here is derived from the brain repo, so a failed fetch means the
 * dashboard cannot say anything true and the callers show that rather than an
 * empty list. An empty list and "we could not look" are different facts.
 */

import type { Rutina, RutinaDetail, RutinaDraft, RutinyList } from '../../../rutiny';

export type Severity = 'critical' | 'watch';

export type Signal = {
  type: string;
  severity: Severity;
  title: string;
  detail: string;
  meaning: string;
  actor?: 'us' | 'agent';
  person?: string | null;
  days?: number;
  count?: number;
  items?: { text: string }[];
  vlajky?: string[];
  schovano?: { stav: 'vyreseno' | 'odlozeno'; until?: string };
  clientSlug?: string;
  clientName?: string;
};

export type SystemicCondition = {
  type: string;
  title: string;
  meaning: string | null;
  count: number;
  total: number;
  severity: Severity;
  clients: { slug: string; name: string; severity: Severity }[];
};

export type Call = {
  id: number;
  uid: string;
  title: string;
  startIso: string;
  endIso: string;
  durationMin: number | null;
  status: string;
  meetingUrl: string | null;
  eventSlug: string | null;
  host: { key: string | null; name: string } | null;
  attendees: { name: string; email: string }[];
  clientSlug: string | null;
  clientName: string | null;
  /** Work time on the shared calendar, not a call. */
  block?: boolean;
  live: boolean;
  startsInMin: number | null;
};

export type Person = { key: string; displayName: string };

export type Velin = {
  builtAt: string;
  brainPath: string;
  exists: boolean;
  me: Person | null;
  people: Person[];
  needsUs: Signal[];
  risks: Signal[];
  agent: Signal[];
  systemic: SystemicCondition[];
  calls: {
    configured: boolean;
    /** Cal.com trouble; the calendars report separately. */
    error: string | null;
    /** A person's Google calendar that could not be read, by person key. */
    calendarErrors: Record<string, string>;
    today: Call[];
    live: Call[];
    next: Call | null;
    /** Which of us has a Google calendar wired, by person key. */
    calendars: Record<string, boolean>;
  };
  totals: { clients: number; finished: number; critical: number; needsUs: number };
};

export type MetricValues = Record<string, number | null>;

export type BoardClient = {
  slug: string;
  name: string;
  initials: string;
  stav: string | null;
  isActive: boolean;
  programWeek: number | null;
  totalWeeks: number | null;
  daysToEnd: number | null;
  endIso: string | null;
  priceCzk: number | null;
  notionUrl: string | null;
  spine: string[];
  latestWeek: { isoWeek: string; range: string | null; values: MetricValues } | null;
  history: { isoWeek: string; values: MetricValues }[];
  openOurs: number;
  openTheirs: number;
  sliby: { ours: Promise_[]; theirs: Promise_[]; ongoing: Promise_[]; dropped: DroppedPromise[] };
  openFlags: number;
  lastInboundIso: string | null;
  waBroken: boolean;
  lastCallIso: string | null;
  /** 'start', '1' až '4', nebo null, když se etapa neřeší. */
  etapa: string | null;
  beforeStart: boolean;
  stavKlienta: { key: 'pozornost' | 'pracuje' | 'skvely'; vaha: number } | null;
  nextCall: Call | null;
  score: number;
  worst: Severity | null;
  counts: { critical: number; watch: number };
  /** Severity excluding conditions that hold across the whole roster. */
  ownCounts: { critical: number; watch: number };
  systemicTypes: string[];
  signals: Signal[];
  missing: string[];
};

type Stitek = { nazev: string; barva: string };
export type EtapyNotion = {
  url: string;
  sloupce: (Stitek & {
    cislo: string | null;
    karty: { id: string; url: string; nazev: string; typ: Stitek | null; stav: Stitek | null; poznamka: string | null; obal: string | null }[];
  })[];
};

export type PromiseSide = 'ours' | 'theirs';
export type DroppedPromise = { side: PromiseSide; text: string; short: string; reason: string | null };

export type Promise_ = {
  side: PromiseSide;
  /** The line as it stands in the file, the key for ticking it off. */
  text: string;
  /** What to do, without the origin and the history. */
  short: string;
  dueIso: string | null;
  originIso: string | null;
  person: string | null;
  section: string;
};

export type Flag = {
  severity: 'critical' | 'watch' | 'ok';
  title: string;
  stav: string | null;
  stavDateIso: string | null;
  open: boolean;
  body: string;
};

export type TimelineItem = {
  kind: 'call' | 'whatsapp' | 'fathom' | 'booked';
  dateIso: string;
  title: string;
  excerpt: string;
  future?: boolean;
};

export type TickedItem = { id: string; at: string; kind: 'ukol' | 'slib'; text: string; zdroj: string; dukaz: string };

export type ClientDetail = {
  client: BoardClient & {
    programWeekStated: string | null;
    programWeekStale: boolean;
    hladina: string | null;
    measurements: { isoWeek: string; range: string | null; values: MetricValues }[];
    promises: { ours: Promise_[]; theirs: Promise_[]; ongoing: Promise_[]; signals: string[]; syncedAt: string | null };
    flags: Flag[];
    has: Record<string, boolean>;
    whatsappRaw: { syncedAt: string | null; count: number; syncedButEmpty: boolean; lastInboundIso: string | null } | null;
    notionTasks: { total: number; byStatus: Record<string, number> } | null;
    daysSinceLastCall: number | null;
  };
  signals: Signal[];
  hidden?: Signal[];
  ticked?: TickedItem[];
  score: number;
  timeline: TimelineItem[];
  calls: Call[];
};

export type CallsPage = {
  configured: boolean;
  error: string | null;
  calendarErrors: Record<string, string>;
  fetchedAt: string | null;
  live: Call[];
  days: { day: string; calls: Call[] }[];
  people: Person[];
  unmatched: number;
};

export type PrepAction = { label: string; action: string; primary?: boolean; path?: string };
export type Prep = {
  kind: 'zprava' | 'navrh' | 'podklad' | 'obsah';
  title: string;
  body: string;
  ref: number | string;
  canSend?: boolean;
  /** Rendered slides, when the brain already made pictures. */
  images?: string[];
  /** The cut moment, as an authenticated path to fetch, when it is ready. */
  clip?: string | null;
  /** Somewhere to go: the recording at the second, the Story Studio editor. */
  link?: { label: string; url: string } | null;
  actions: PrepAction[];
};

export type ObsahItem = {
  id: string;
  kind: 'reel' | 'story';
  state: 'navrh' | 'schvaleno' | 'natoceno' | 'zverejneno' | 'zahozeno';
  title: string | null;
  hook: string | null;
  why: string | null;
  caption: string | null;
  client: string | null;
  zdroj?: string | null;
  zdrojSoubory?: string[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  note: string | null;
  source?: { kind: string; date: string | null; recordingId: string | null; fathom: string | null; transcript: string | null };
  startSec?: number | null;
  endSec?: number | null;
  quote?: string | null;
  speaker?: string | null;
  broll?: string | null;
  format?: string | null;
  slides?: string[];
  text?: string | null;
  studio?: { sequenceId: string | null; url: string | null; renders: string[] } | null;
  clip?: { status: 'cutting' | 'ready' | 'error'; at?: string; durationSec?: number; error?: string } | null;
  publishedAt?: string | null;
};

export type Task = {
  id: string;
  text: string;
  priority: 1 | 2 | 3 | 4;
  state: 'none' | 'work' | 'done';
  client: { slug: string; name: string } | null;
  owner: string;
  createdBy: string;
  due: string | null;
  dueLabel: string | null;
  dueKind: '' | 'today' | 'over';
  note: string | null;
  prep: Prep | null;
  createdAt: string;
  doneAt: string | null;
  virtual: boolean;
};

export type Ukoly = {
  me: string;
  people: { key: string; displayName: string; avatar: string }[];
  clients: { slug: string; name: string }[];
  tasks: Task[];
};

export type QuickToken = { i: number; word: string; kind: 'priority' | 'due' | 'owner' | 'client' };
export type QuickParse = { priority: number; due: string | null; client: string | null; clientName: string | null; owner: string; text: string; tokens: QuickToken[] };

async function get<T>(pathname: string): Promise<T> {
  const res = await authenticatedFetch(`/api/beyond/velin${pathname}`);
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body?.error) message = body.error;
    } catch {
      /* keep the status */
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export const fetchVelin = () => get<Velin>('/');
export const fetchBoard = () => get<{ builtAt: string; waOdKdy: string | null; clients: BoardClient[] }>('/board');
export const fetchClient = (slug: string) => get<ClientDetail>(`/client/${encodeURIComponent(slug)}`);
const clientPath = (slug: string) => `/client/${encodeURIComponent(slug)}`;
export const decideSignal = (slug: string, type: string, action: 'vyreseno' | 'odlozit' | 'vratit') =>
  send(`${clientPath(slug)}/signal/${encodeURIComponent(type)}`, 'POST', { action });
export const closePromise = (slug: string, text: string) => send(`${clientPath(slug)}/slib`, 'POST', { text });
export const movePromise = (slug: string, text: string, akce: 'hotovo' | 'vyradit' | 'vratit') =>
  send(`${clientPath(slug)}/slib`, 'POST', { text, akce });
export const moveFlag = (slug: string, title: string, action: 'uzavrit' | 'trva') =>
  send(`${clientPath(slug)}/vlajka`, 'POST', { title, action });
export const fetchEtapy = (slug: string) => get<{ etapy: EtapyNotion | null }>(`${clientPath(slug)}/etapy`);
export const setEtapa = (slug: string, etapa: string | null) => send(`${clientPath(slug)}/etapa`, 'POST', { etapa });
export const takeBackTicked = (slug: string, id: string) =>
  send(`${clientPath(slug)}/odskrtnuto/${encodeURIComponent(id)}/vratit`, 'POST', {});
export const fetchCalls = (days = 14) => get<CallsPage>(`/calls?days=${days}`);

export const fetchUkoly = () => get<Ukoly>('/ukoly');

/* KPI (Q4) */

export type KpiArea = 'akvizice' | 'cally' | 'trzby' | 'reklama' | 'obsah';
export type KpiMetric = {
  key: string;
  area: KpiArea;
  label: string;
  unit: 'count' | 'czk' | 'pct';
  /** max: more is better; min: less is better. */
  dir: 'max' | 'min';
  agg: 'sum' | 'ratio' | null;
};
export type KpiValues = Record<string, number | null>;
export type KpiWeek = {
  week: string;
  from: string;
  to: string;
  month: string;
  status: 'past' | 'current' | 'future';
  hasFile: boolean;
  final: boolean;
  updatedAt: string | null;
  errors: string[];
  values: KpiValues;
  targets: KpiValues;
  leadsBySource: { source: string; count: number }[] | null;
};
export type KpiMonth = { month: string; weeksIn: number; values: KpiValues; targets: KpiValues };
export type Kpi = {
  configured: boolean;
  fetchedAt: string;
  period: { from: string; to: string; weeks: number };
  currentWeek: string;
  hasWeekFiles: boolean;
  calcom: { configured: boolean; error: string | null; events: string[] };
  metrics: KpiMetric[];
  weeks: KpiWeek[];
  months: KpiMonth[];
  errors: string[];
};

export const fetchKpi = (force = false) => get<Kpi>(`/kpi${force ? '?force=1' : ''}`);

export const fetchRutiny = () => get<RutinyList>('/rutiny');
export const fetchRutina = (name: string) => get<RutinaDetail>(`/rutiny/${encodeURIComponent(name)}`);

async function send<T>(pathname: string, method: string, body?: unknown): Promise<T> {
  const res = await authenticatedFetch(`/api/beyond/velin${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { ok?: boolean; error?: string };
  // An action that failed for a reason the person can act on answers 200 with
  // ok:false and that reason; only a broken request answers with a status.
  if (!res.ok || data?.ok === false) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

export const parseQuick = (quick: string, owner?: string) => send<QuickParse>('/ukoly/parse', 'POST', { quick, owner });
export const createQuick = (quick: string, owner?: string) => send<{ ok: boolean; task: Task }>('/ukoly', 'POST', { quick, owner });
export const patchTask = (id: string, patch: Partial<Pick<Task, 'state' | 'priority' | 'text' | 'owner' | 'due'>> & { client?: string | null }) =>
  send<{ ok: boolean }>(`/ukoly/${encodeURIComponent(id)}`, 'PATCH', patch);
export const deleteTask = (id: string) => send<{ ok: boolean }>(`/ukoly/${encodeURIComponent(id)}`, 'DELETE');
export const createRutina = (draft: RutinaDraft) => send<{ ok: boolean; rutina: Rutina }>('/rutiny', 'POST', draft);
export const patchRutina = (name: string, patch: Partial<RutinaDraft> & { enabled?: boolean }) =>
  send<{ ok: boolean; rutina: Rutina }>(`/rutiny/${encodeURIComponent(name)}`, 'PATCH', patch);
export const deleteRutina = (name: string) => send<{ ok: boolean }>(`/rutiny/${encodeURIComponent(name)}`, 'DELETE');
export const runRutina = (name: string) => send<{ ok: boolean }>(`/rutiny/${encodeURIComponent(name)}/spustit`, 'POST');
export const prepAct = (path: string, body?: unknown) => send<{ ok: boolean; error?: string }>(path, 'POST', body);
export const editProposal = (id: number, body: string) => send<{ ok: boolean }>(`/navrhy/${id}`, 'PATCH', { body });
export const fetchObsah = () => get<{ items: ObsahItem[] }>('/obsah');
export const patchObsah = (id: string, patch: Partial<ObsahItem>) => send<{ ok: boolean; item: ObsahItem }>(`/obsah/${encodeURIComponent(id)}`, 'PATCH', patch);
export const cutObsah = (id: string) => send<{ ok: boolean }>(`/obsah/${encodeURIComponent(id)}/strih`, 'POST');
export const deleteObsah = (id: string) => send<{ ok: boolean }>(`/obsah/${encodeURIComponent(id)}`, 'DELETE');
export const saveSettings = (values: Record<string, string>) => send<{ ok: boolean; changed: string[] }>('/nastaveni', 'PUT', { values });
export type GoogleStatus = { configured: boolean; connected: boolean; account: string | null; redirectUri: string };
export const fetchGoogleStatus = () => get<GoogleStatus>('/google');
export const startGoogle = () => send<{ ok: boolean; url: string }>('/google/povolit', 'POST', {});
export const fetchMozekItem = async (id: number) => {
  const r = await get<{ items: { id: number; before: string | null; after: string }[] }>('/agent/mozek');
  return r.items.find((m) => m.id === id) || null;
};

export async function refreshIndex(): Promise<void> {
  await authenticatedFetch('/api/beyond/velin/refresh', { method: 'POST' });
}
