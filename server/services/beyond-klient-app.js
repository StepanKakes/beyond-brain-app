/**
 * Beyond Brain — what the client app knows about the clients.
 *
 * The client app (repo beyond-klient) is where clients tick off tasks, comment
 * and book calls. The brain asks it who has been there, what waits for us and
 * can hand a client new tasks. Same shared key as the way back
 * (`routes/beyond-klient.js`); without it this whole file answers "nothing".
 *
 * Reading is stale-while-revalidate: signals are computed synchronously in a
 * dozen places, and none of them should wait for another server.
 */
const FRESH_MS = 2 * 60_000;
/** Older than this we know nothing; a stale "waits for us" would nag for no reason. */
const KEEP_MS = 60 * 60_000;

const key = () => process.env.BEYOND_KLIENT_KEY?.trim() || '';
const url = () => new URL('/api/brain', process.env.BEYOND_KLIENT_URL?.trim() || 'https://klient.growbeyond.cz');

let cache = { at: 0, bySlug: new Map() };
let running = null;
let triedAt = 0;

async function ask(body) {
  let res;
  try {
    res = await fetch(url(), {
      method: body ? 'POST' : 'GET',
      headers: { 'x-beyond-klient': key(), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error('klientská appka neodpovídá');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw new Error(data?.chyba || `klientská appka vrátila ${res.status}`);
  return data;
}

export const isWired = () => Boolean(key());

/** Loads the state of every client. One request at a time, however many ask. */
export function refreshClientApp() {
  if (!key()) return Promise.resolve();
  triedAt = Date.now();
  running ||= ask()
    .then((data) => {
      cache = { at: Date.now(), bySlug: new Map((data.klienti || []).map((k) => [k.slug, k])) };
    })
    .finally(() => { running = null; });
  return running;
}

/** The last known state of one client, or null: no access to the app, or we do not know. */
export function clientAppState(slug, now = Date.now()) {
  if (!key()) return null;
  if (now - cache.at > FRESH_MS && now - triedAt > 30_000) {
    refreshClientApp().catch((err) => console.warn('[klient-app]', err.message));
  }
  return now - cache.at < KEEP_MS ? cache.bySlug.get(slug) || null : null;
}

/** Gives a client tasks in their app. They see them at once and get a notification. */
export async function addClientTasks({ slug, by, tasks }) {
  if (!key()) throw new Error('klientská appka není zapojená, chybí její klíč v Nastavení → Přístupy');
  const data = await ask({
    slug,
    kdo: by,
    ukoly: tasks.map((t) => ({ nazev: t.title, popis: t.description, tyden: t.week, termin: t.due, druh: t.lesson ? 'lekce' : 'ukol' })),
  });
  cache.at = 0;
  triedAt = 0;
  return { created: data.zalozeno, already_there: data.uzByly };
}
