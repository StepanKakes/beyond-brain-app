import { useCallback, useState } from 'react';

import { fetchBoard, type BoardClient } from './api';
import { Empty, formatDay, usePolled } from './bits';

/**
 * Beyond Brain — klienti.
 *
 * Jeden řádek na klienta a v něm jen to, podle čeho se rozhoduje, komu se
 * věnovat: kde je v programu, kdy jsme spolu naposledy mluvili a psali si, kdo
 * komu co dluží a z toho jeden stav. Stav počítá server
 * (`server/services/beyond-stav-klienta.js`), pozornost je vždycky nahoře.
 */

const STAV = { pozornost: 'Pozornost', pracuje: 'Pracuje', skvely: 'Skvělý' } as const;

const byStav = (a: BoardClient, b: BoardClient) =>
  (b.stavKlienta?.vaha ?? -1) - (a.stavKlienta?.vaha ?? -1) || a.name.localeCompare(b.name, 'cs');

export default function ClientBoard({ onOpenClient }: { onOpenClient: (slug: string) => void }) {
  const load = useCallback(() => fetchBoard(), []);
  const { data, error, loading } = usePolled(load, 180_000);
  const [showFinished, setShowFinished] = useState(false);

  if (!data) {
    return (
      <div className="bb-vel">
        <div className="bb-vel__in">
          <h1 className="bb-vel__title">Klienti</h1>
          {loading ? <p className="bb-vel__sub">Načítám…</p> : <Empty>Nepovedlo se načíst: {error}</Empty>}
        </div>
      </div>
    );
  }

  const clients = data.clients.filter((c) => c.isActive).sort(byStav);
  const finished = data.clients.filter((c) => !c.isActive).sort((a, b) => a.name.localeCompare(b.name, 'cs'));
  const waiting = clients.filter((c) => c.stavKlienta?.key === 'pozornost').length;

  return (
    <div className="bb-vel">
      <div className="bb-vel__in">
        <header className="bb-vel__head">
          <div>
            <h1 className="bb-vel__title">Klienti</h1>
            <p className="bb-vel__sub">
              {clients.length} aktivních{waiting > 0 && `, ${waiting} ${waiting === 1 ? 'potřebuje' : waiting < 5 ? 'potřebují' : 'potřebuje'} pozornost`}
            </p>
          </div>
        </header>

        {data.waOdKdy && (
          <p className="bb-kl__warn" role="status">
            WhatsApp se nestahuje{data.waOdKdy === 'nikdy' ? '' : ` od ${formatDay(data.waOdKdy.slice(0, 10))}`}, ticho v chatu se proto teď do stavu nepočítá.
          </p>
        )}

        <div className="bb-tblwrap">
          <table className="bb-tbl bb-kl">
            <thead>
              <tr>
                <th scope="col">Klient</th>
                <th scope="col">Týden</th>
                <th scope="col">Poslední call</th>
                <th scope="col">Poslední zpráva</th>
                <th scope="col" className="num">Dlužíme</th>
                <th scope="col" className="num">Dluží</th>
                <th scope="col">Stav</th>
              </tr>
            </thead>
            <tbody>
              {clients.map((c) => (
                <ClientRow key={c.slug} client={c} chatStale={Boolean(data.waOdKdy)} onOpen={() => onOpenClient(c.slug)} />
              ))}
            </tbody>
          </table>
        </div>

        {finished.length > 0 && (
          <div>
            <button type="button" className="bb-pill" aria-expanded={showFinished} onClick={() => setShowFinished(!showFinished)}>
              {showFinished ? 'Skrýt vypnuté' : `Vypnutí (${finished.length})`}
            </button>
            {showFinished && (
              <div className="bb-kl__done">
                {finished.map((c) => (
                  <button key={c.slug} type="button" className="bb-pill" onClick={() => onOpenClient(c.slug)}>
                    {c.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function ClientRow({ client: c, chatStale, onOpen }: { client: BoardClient; chatStale: boolean; onOpen: () => void }) {
  const stav = c.stavKlienta;
  return (
    <tr
      tabIndex={0}
      role="link"
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <td className="who">{c.name}</td>
      <td>
        {c.beforeStart ? (
          <span className="dim">před startem</span>
        ) : (
          <>
            {c.programWeek ?? '?'}
            {c.totalWeeks ? <span className="dim"> z {c.totalWeeks}</span> : null}
          </>
        )}
      </td>
      <td><When iso={c.lastCallIso} none="zatím žádný" /></td>
      <td>
        <When iso={c.lastMessageIso} none="nevíme" />
        {!c.waNapojeny ? <small>chat není napojený</small> : chatStale ? <small>novější nevíme</small> : null}
      </td>
      <td className={`num${c.openOurs > 0 ? ' neg' : ''}`}>{c.openOurs}</td>
      <td className="num">{c.openTheirs}</td>
      <td>
        {stav && (
          <>
            <span className="bb-kl__stav" data-stav={stav.key}>{STAV[stav.key]}</span>
            <small>{[stav.duvod, stav.dalsi].filter(Boolean).join(', ')}</small>
          </>
        )}
      </td>
    </tr>
  );
}

/** "před 7 dny" a pod tím datum. Dny se počítají podle kalendáře, ne po 24 hodinách. */
function When({ iso, none }: { iso: string | null; none: string }) {
  if (!iso) return <span className="dim">{none}</span>;
  const day = new Date(iso.length <= 10 ? `${iso}T12:00:00` : iso);
  const noon = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTime();
  const n = Math.round((noon(new Date()) - noon(day)) / 86_400_000);
  return (
    <>
      {n <= 0 ? 'dnes' : n === 1 ? 'včera' : `před ${n} dny`}
      <small>{day.toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric' })}</small>
    </>
  );
}
