// Klienti, společné pro mobil a počítač: etapy programu, slovo pro stav,
// počítání dnů a odklikávání dluhů. Vzhled si drží každý klient sám.
import { useState } from 'react';

import type { BoardClient, DroppedPromise, PromiseSide, Promise_ } from './components/beyond/velin/api';

/** Etapy programu, ve kterých klient může být. Klíče zná i server (beyond-etapy.js). */
export const ETAPY = [
  { key: 'start', label: 'Čeká na start' },
  { key: '1', label: '1. Profil a cílovka' },
  { key: '2', label: '2. Nabídka' },
  { key: '3', label: '3. Marketing' },
  { key: '4', label: '4. Prodej' },
];

export const etapaLabel = (key: string | null | undefined) => ETAPY.find((e) => e.key === key)?.label ?? null;

/** Pozornost první, uvnitř stavu podle toho, jak moc to hoří. */
export const byStav = (a: Pick<BoardClient, 'name' | 'stavKlienta'>, b: Pick<BoardClient, 'name' | 'stavKlienta'>) =>
  (b.stavKlienta?.vaha ?? -1) - (a.stavKlienta?.vaha ?? -1) || a.name.localeCompare(b.name, 'cs');

/** Kolik klientů je aktivních a kolik z nich čeká na nás. */
export function souhrnKlientu(clients: Pick<BoardClient, 'isActive' | 'stavKlienta'>[]): string {
  const active = clients.filter((c) => c.isActive);
  const waiting = active.filter((c) => c.stavKlienta?.key === 'pozornost').length;
  const verb = waiting >= 2 && waiting <= 4 ? 'potřebují' : 'potřebuje';
  return `${active.length} aktivních${waiting ? `, ${waiting} ${verb} pozornost` : ''}`;
}

/** Datum z API: samotný den se bere v poledne, ať ho pásmo neposune. */
export const denZ = (iso: string) => new Date(iso.length <= 10 ? `${iso}T12:00:00` : iso);

/** "před 7 dny". Dny se počítají podle kalendáře, ne po 24 hodinách. */
export function predDny(iso: string): string {
  const noon = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTime();
  const n = Math.round((noon(new Date()) - noon(denZ(iso))) / 86_400_000);
  return n <= 0 ? 'dnes' : n === 1 ? 'včera' : `před ${n} dny`;
}

export type DluhAkce = 'hotovo' | 'vyradit' | 'vratit';
type Polozka = Pick<Promise_, 'text' | 'short'>;
export type VyrizenyDluh = Polozka & { akce: 'hotovo' | 'vyradit' };
export type Sliby = { ours: Promise_[]; theirs: Promise_[]; ongoing?: Promise_[]; dropped?: DroppedPromise[] };

/**
 * Otevřené věci jedné strany k odklikání: hotovo, nebo nesmysl. Co se odklikne,
 * zůstane v `done` a jde vrátit, dokud je seznam otevřený.
 */
export function useDluhy(
  sliby: Sliby,
  side: PromiseSide,
  save: (text: string, akce: DluhAkce) => Promise<unknown>,
) {
  const [done, setDone] = useState<VyrizenyDluh[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isOpen = (p: Polozka) => !done.some((d) => d.text === p.text);

  const move = async (item: Polozka, akce: DluhAkce) => {
    setBusy(true);
    setError(null);
    try {
      await save(item.text, akce);
      setDone((list) => {
        const others = list.filter((d) => d.text !== item.text);
        return akce === 'vratit' ? others : [...others, { text: item.text, short: item.short, akce }];
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nepovedlo se uložit');
    } finally {
      setBusy(false);
    }
  };

  return {
    items: sliby[side].filter(isOpen),
    /** Návyky a podmíněné věci, do dluhů se nepočítají. */
    ongoing: (sliby.ongoing ?? []).filter((p) => p.side === side && isOpen(p)),
    dropped: (sliby.dropped ?? []).filter((p) => p.side === side && isOpen(p)),
    done,
    busy,
    error,
    move,
  };
}
