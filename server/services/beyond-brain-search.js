/**
 * Beyond Brain — looking things up in the brain's documents.
 *
 * Plain word search over the markdown a person would look through: clients,
 * call transcripts, what we teach, our content, and what was written for
 * them. No model and no index to keep in step: the folded text of each file is
 * held in memory and re-read when the file changes.
 *
 * Contracts and invoices are left out, and so are `system/` and the raw pulls:
 * this is what an app outside the brain can reach.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import { resolveBrainPath } from '../utils/brain-path.js';

export const AREAS = {
  klienti: ['clients/aktivni', 'clients/archiv', 'workspace/zapisy', 'workspace/zaklady'],
  cally: ['second-brain/_raw/cally', 'second-brain/cally', 'workspace/zapisy'],
  znalosti: ['knowledge', 'second-brain/metodika', 'second-brain/prednasky', 'second-brain/byznys', 'second-brain/core', 'system/beyond-hlas.md'],
  obsah: ['second-brain/_raw/reely', 'second-brain/_raw/stories', 'second-brain/_raw/videa', 'second-brain/_raw/emaily', 'second-brain/reely', 'second-brain/stories', 'second-brain/videa', 'second-brain/obsah'],
  vystupy: ['workspace/briefy', 'workspace/reporty', 'workspace/drafty', 'workspace/obsah'],
};
const ROOTS = [...new Set(Object.values(AREAS).flat())];
const HIDDEN = new Set(['smlouva', 'smlouvy', 'faktury', 'raw', 'node_modules']);
const RESCAN_MS = 10_000;
const MAX_FILE = 2 * 1024 * 1024;

const under = (rel, root) => rel === root || rel.startsWith(`${root}/`);
const isOpen = (rel) =>
  rel.endsWith('.md') &&
  ROOTS.some((r) => under(rel, r)) &&
  !rel.split('/').some((p) => p.startsWith('.') || HIDDEN.has(p.toLowerCase()));

/** Lower case without accents, one character for one, so positions hold. */
function foldKeep(text) {
  return text.normalize('NFC').toLowerCase().replace(/[^\x00-\x7f]/g, (c) => c.normalize('NFD')[0]);
}

let cache = { brain: '', at: 0, files: new Map() };
let scanning = null;

async function scan() {
  const brain = resolveBrainPath();
  const old = cache.brain === brain ? cache.files : new Map();
  const files = new Map();
  const walk = async (rel) => {
    const abs = path.join(brain, rel);
    const st = await fs.lstat(abs).catch(() => null);
    if (!st) return;
    if (st.isDirectory()) {
      const names = await fs.readdir(abs).catch(() => []);
      await Promise.all(names.filter((n) => !n.startsWith('.') && !HIDDEN.has(n.toLowerCase())).map((n) => walk(`${rel}/${n}`)));
      return;
    }
    // A symlink could lead out of the brain, so only plain files count.
    if (!st.isFile() || !isOpen(rel) || st.size > MAX_FILE) return;
    const had = old.get(rel);
    files.set(rel, had && had.mtimeMs === st.mtimeMs && had.size === st.size
      ? had
      : { mtimeMs: st.mtimeMs, size: st.size, folded: foldKeep(await fs.readFile(abs, 'utf8').catch(() => '')) });
  };
  for (const root of ROOTS) await walk(root);
  cache = { brain, at: Date.now(), files };
  return files;
}

async function filesNow() {
  if (cache.brain === resolveBrainPath() && Date.now() - cache.at < RESCAN_MS) return cache.files;
  scanning ||= scan().finally(() => { scanning = null; });
  return scanning;
}

/** Czech words change their endings, so a longer word is matched by its stem. */
const stem = (w) => (w.length >= 7 ? w.slice(0, -2) : w.length >= 5 ? w.slice(0, -1) : w);

function wordsOf(query) {
  const words = foldKeep(query).match(/[\p{L}\p{N}]+/gu) || [];
  const useful = words.filter((w) => w.length > 2 || /\d/.test(w));
  return [...new Set((useful.length ? useful : words).map(stem))].slice(0, 12);
}

const dateIn = (rel) => /(\d{4}-\d{2}-\d{2})/.exec(rel)?.[1] || null;

function excerpt(text, at, size = 280) {
  const from = Math.max(0, at - size / 3);
  const to = Math.min(text.length, from + size);
  const cut = text.slice(from, to).replace(/\s+/g, ' ').trim();
  return `${from > 0 ? '…' : ''}${cut}${to < text.length ? '…' : ''}`;
}

/**
 * Files holding all the words, or when there are none, the ones holding most
 * of them (`partial`). A word starts where the document's word starts.
 */
export async function searchBrain(query, { area = null, client = null, limit = 8 } = {}) {
  const words = wordsOf(query);
  if (!words.length) throw new Error('napiš aspoň jedno slovo, které mám hledat');
  const files = await filesNow();
  const roots = area ? AREAS[area] : ROOTS;
  const patterns = words.map((w) => new RegExp(`(?<![\\p{L}\\p{N}])${w}`, 'gu'));

  const hits = [];
  for (const [rel, file] of files) {
    if (!roots.some((r) => under(rel, r))) continue;
    if (client && !rel.split(/[/.]/).some((p) => p.includes(client))) continue;
    const name = foldKeep(rel.replace(/[-_/.]/g, ' '));
    let found = 0;
    let score = 0;
    const places = [];
    for (const re of patterns) {
      re.lastIndex = 0;
      const inName = re.test(name);
      re.lastIndex = 0;
      let n = 0;
      for (let m = re.exec(file.folded); m && n < 20; m = re.exec(file.folded)) {
        places.push(m.index);
        n += 1;
      }
      if (n || inName) found += 1;
      score += Math.log2(1 + n) + (inName ? 3 : 0);
    }
    if (!found) continue;
    // A long transcript repeats everything, so length counts against it a bit.
    hits.push({ rel, found, places, score: score / Math.log10(10 + file.size / 1000), date: dateIn(rel) });
  }

  const best = Math.max(0, ...hits.map((h) => h.found));
  const top = hits
    .filter((h) => h.found === best)
    .sort((a, b) => b.score - a.score || (b.date || '').localeCompare(a.date || ''));

  const results = [];
  for (const h of top.slice(0, limit)) {
    const text = (await fs.readFile(path.join(resolveBrainPath(), h.rel), 'utf8').catch(() => '')).normalize('NFC');
    // The spot with the most hits close together says the most about the match.
    h.places.sort((a, b) => a - b);
    let at = h.places[0] ?? 0;
    let most = 0;
    for (let i = 0, j = 0; i < h.places.length; i += 1) {
      while (h.places[i] - h.places[j] > 220) j += 1;
      if (i - j + 1 > most) [most, at] = [i - j + 1, h.places[j]];
    }
    results.push({ path: h.rel, ...(h.date ? { date: h.date } : {}), offset: Math.max(0, at - 400), excerpt: excerpt(text, at) });
  }
  return { total: top.length, partial: best < words.length, results };
}

/** One document, a page at a time. */
export async function readBrainFile(input, { offset = 0, max = 12_000 } = {}) {
  const rel = path.posix.normalize(String(input || '').replace(/\\/g, '/')).replace(/^\/+/, '');
  if (!isOpen(rel)) throw new Error('tenhle soubor se odsud číst nedá, cestu vezmi z search_brain');
  const brain = await fs.realpath(resolveBrainPath());
  const real = await fs.realpath(path.join(brain, rel)).catch(() => null);
  if (!real) throw new Error(`soubor ${rel} neexistuje`);
  if (path.relative(brain, real).split(path.sep).join('/') !== rel) throw new Error('tenhle soubor se odsud číst nedá');
  const text = (await fs.readFile(real, 'utf8')).normalize('NFC');
  const end = Math.min(text.length, offset + max);
  return { path: rel, length: text.length, text: text.slice(offset, end), ...(end < text.length ? { next_offset: end } : {}) };
}
