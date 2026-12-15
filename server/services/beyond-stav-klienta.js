/**
 * Beyond Brain — v jakém stavu je klient, třemi slovy.
 *
 * Pravidla určil Tim 15. 12. 2026:
 *   pozornost  něco mu dlužíme, nebo je call starší než 7 dní, nebo je chat
 *              déle než 5 dní bez zprávy
 *   skvely     čerstvě po callu (první dva dny), nic nedlužíme, míč je u něj
 *   pracuje    všechno ostatní: má zadáno a blíží se další call nebo termín
 *
 * Každý stav nese důvod. Co nevíme (WhatsApp se nestahuje, klient nemá
 * napojený chat), to nikoho do pozornosti neposílá a řekne se to zvlášť.
 */

const CALL_MAX_DAYS = 7;
const CHAT_MAX_DAYS = 5;
const FRESH_CALL_DAYS = 2;

const pragueDay = (date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague' }).format(date);

/** Kalendářní den v Praze, i z času v UTC. */
function dayOf(iso) {
  if (!iso) return null;
  if (iso.length <= 10) return iso;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : pragueDay(date);
}

function daysBetween(fromIso, toIso) {
  const from = dayOf(fromIso);
  const to = dayOf(toIso);
  if (!from || !to) return null;
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

const label = (iso) => {
  const [, m, d] = dayOf(iso).split('-').map(Number);
  return `${d}. ${m}.`;
};

/** Poslední proběhlý call podle zápisů. Budoucí datum v zápisu se nepočítá. */
export function lastCall(client, now = Date.now()) {
  const today = pragueDay(new Date(now));
  const dates = [...(client.calls || []), ...(client.fathom || [])].map((c) => c.dateIso).filter((d) => d && d <= today);
  return dates.sort().at(-1) || null;
}

/** Poslední zpráva v chatu, od kohokoli. Výcuc v brainu pomůže, kde pull chybí. */
export function lastMessage(client) {
  const raw = client.whatsappRaw?.lastMessageIso || null;
  const written = client.whatsappSummaries?.[0]?.dateIso || null;
  if (!raw) return written;
  if (!written) return raw;
  return dayOf(written) > dayOf(raw) ? written : raw;
}

export function stavKlienta(client, { now = Date.now(), nextCall = null, chatKnown = true } = {}) {
  if (client.isActive === false) return null;
  const today = new Date(now).toISOString();
  const callIso = lastCall(client, now);
  const callDays = callIso ? daysBetween(callIso, today) : null;
  const ours = client.promises?.ours?.length || 0;
  const next = nextCall ? `další call ${label(nextCall.startIso)}` : null;

  const duvody = [];
  if (ours) duvody.push(`dlužíme ${ours} ${ours === 1 ? 'věc' : ours < 5 ? 'věci' : 'věcí'}`);
  if (callDays != null && callDays > CALL_MAX_DAYS) duvody.push(`${callDays} dní bez callu`);
  if (callDays == null && client.startIso && daysBetween(client.startIso, today) > CALL_MAX_DAYS) duvody.push('ještě neměl call');
  // Chat se hodnotí jen tam, kde opravdu víme, co v něm je.
  const chatDays = chatKnown && client.whatsappRaw && !client.whatsappRaw.syncedButEmpty ? daysBetween(lastMessage(client), today) : null;
  if (chatDays != null && chatDays > CHAT_MAX_DAYS) duvody.push(`${chatDays} dní ticho v chatu`);

  if (duvody.length) {
    return { key: 'pozornost', duvod: duvody.join(', '), dalsi: next, vaha: duvody.length * 100 + Math.min(99, callDays ?? 0) };
  }
  if (callDays != null && callDays <= FRESH_CALL_DAYS) {
    return { key: 'skvely', duvod: callDays === 0 ? 'dnes po callu, vše zadáno' : 'čerstvě po callu, vše zadáno', dalsi: next, vaha: 0 };
  }
  const due = (client.promises?.theirs || []).map((p) => p.dueIso).filter((d) => d && d >= dayOf(today)).sort()[0];
  return { key: 'pracuje', duvod: next || (due ? `termín ${label(due)}` : 'další call není domluvený'), dalsi: null, vaha: 50 };
}
