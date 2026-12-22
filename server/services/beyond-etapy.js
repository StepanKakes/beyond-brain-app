/**
 * Beyond Brain — etapy programu.
 *
 * Dvě různé věci:
 *   - kde klient právě je: `clients/aktivni/<slug>/etapa.json`, přepíná se
 *     v appce. Bez souboru se etapa neřeší a sloupec zůstane prázdný.
 *   - co v etapách je: databáze "Etapy" na klientově řádku v soukromém
 *     "Plán clients 1:1" v Notionu (zakládá ji system/scripts/etapy.mjs).
 *     Odsud se jen čte, upravuje se v Notionu.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import { resolveBrainPath } from '../utils/brain-path.js';
import { commitBrainLater } from './beyond-git.js';
import { blockChildren, notion, plain, queryAll, readRegistry } from './beyond-raw.js';
import { invalidateBrainIndex } from './brain-index.js';

const PLAN_DB = process.env.BEYOND_NOTION_PLAN_DB || 'b66742c90825497f8020aeb227b71a13';
const NAZEV_DB = 'Etapy';
const TTL_MS = 60_000;
const ETAPY = ['start', '1', '2', '3', '4'];

/** Přepne etapu klienta, prázdná hodnota ji zruší. */
export async function setEtapa(slug, etapa, { by = 'app' } = {}) {
  if (etapa && !ETAPY.includes(etapa)) throw new Error('neznámá etapa');
  const rel = path.join('clients', 'aktivni', slug, 'etapa.json');
  await fs.writeFile(path.join(resolveBrainPath(), rel), `${JSON.stringify({ etapa: etapa || null }, null, 2)}\n`, 'utf8');
  invalidateBrainIndex();
  void commitBrainLater(`Etapa ${slug}: ${etapa || 'žádná'} (${by})`, { paths: [rel] });
}

const dbIds = new Map();
const cache = new Map();

async function findDb(slug) {
  if (dbIds.has(slug)) return dbIds.get(slug);
  const klient = (await readRegistry()).find((k) => k.slug === slug);
  if (!klient?.dashboardId) return null;
  const rows = await queryAll(PLAN_DB, { filter: { property: 'Dashboard', relation: { contains: klient.dashboardId } } });
  for (const row of rows) {
    // Hloubka 2 = jen první úroveň, databáze leží přímo na stránce.
    const db = (await blockChildren(row.id, 2)).find((b) => b.type === 'child_database' && b.child_database.title === NAZEV_DB);
    if (db) {
      const found = { id: db.id, url: row.url };
      dbIds.set(slug, found);
      return found;
    }
  }
  return null;
}

/** Nástěnka etap z Notionu, nebo null, když ji klient nemá. */
export async function getEtapy(slug) {
  const hit = cache.get(slug);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data;
  const db = await findDb(slug);
  if (!db) return null;
  let schema;
  let rows;
  try {
    [schema, rows] = await Promise.all([
      notion('GET', `/databases/${db.id}`),
      queryAll(db.id, { sorts: [{ property: 'Pořadí', direction: 'ascending' }] }),
    ]);
  } catch (err) {
    dbIds.delete(slug); // databázi mohl někdo postavit znovu
    throw err;
  }
  const karty = rows.map((p) => {
    const pr = p.properties || {};
    return {
      id: p.id,
      url: p.url,
      nazev: plain(pr['Název']) || 'Bez názvu',
      etapa: pr.Etapa?.select?.name || null,
      typ: pr.Typ?.select || null,
      stav: pr.Stav?.select || null,
      poznamka: plain(pr['Poznámka']) || null,
      obal: p.cover?.external?.url || p.cover?.file?.url || null,
    };
  });
  const barva = (s) => (s ? { nazev: s.name, barva: s.color } : null);
  const data = {
    url: db.url,
    sloupce: (schema.properties?.Etapa?.select?.options || []).map((o) => ({
      nazev: o.name,
      barva: o.color,
      cislo: /^Etapa (\d+)/.exec(o.name)?.[1] || null,
      karty: karty.filter((k) => k.etapa === o.name).map((k) => ({ ...k, typ: barva(k.typ), stav: barva(k.stav) })),
    })),
  };
  cache.set(slug, { at: Date.now(), data });
  return data;
}
