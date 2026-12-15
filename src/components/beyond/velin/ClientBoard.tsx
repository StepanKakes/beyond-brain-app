import { Fragment, useCallback, useState, type MouseEvent } from 'react';

import { fetchBoard, movePromise, type BoardClient, type PromiseSide } from './api';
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
  const { data, error, loading, reload } = usePolled(load, 180_000);
  const [showFinished, setShowFinished] = useState(false);
  const [open, setOpen] = useState<{ slug: string; side: PromiseSide } | null>(null);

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
                <th scope="col">Další call</th>
                <th scope="col">Poslední zpráva</th>
                <th scope="col" className="num">Dlužíme</th>
                <th scope="col" className="num">Dluží</th>
                <th scope="col">Stav</th>
              </tr>
            </thead>
            <tbody>
              {clients.map((c) => (
                <Fragment key={c.slug}>
                  <ClientRow
                    client={c}
                    openSide={open?.slug === c.slug ? open.side : null}
                    onOpen={() => onOpenClient(c.slug)}
                    onSide={(side) => setOpen(open?.slug === c.slug && open.side === side ? null : { slug: c.slug, side })}
                  />
                  {open?.slug === c.slug && (
                    <tr className="bb-kl__open">
                      <td colSpan={8}>
                        <Debts key={open.side} client={c} side={open.side} onChanged={reload} />
                      </td>
                    </tr>
                  )}
                </Fragment>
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

function ClientRow({ client: c, openSide, onOpen, onSide }: {
  client: BoardClient;
  openSide: PromiseSide | null;
  onOpen: () => void;
  onSide: (side: PromiseSide) => void;
}) {
  const stav = c.stavKlienta;
  const count = (side: PromiseSide, n: number, label: string) => (
    <button
      type="button"
      className={`bb-kl__n${side === 'ours' && n > 0 ? ' neg' : ''}`}
      aria-expanded={openSide === side}
      aria-label={`${label}: ${n}, ${c.name}`}
      onClick={(e: MouseEvent) => {
        e.stopPropagation();
        onSide(side);
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {n}
    </button>
  );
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
      <td><NextCall iso={c.nextCall?.startIso ?? null} /></td>
      <td><When iso={c.lastMessageIso} none="nenapojeno" /></td>
      <td className="num">{count('ours', c.openOurs, 'Dlužíme')}</td>
      <td className="num">{count('theirs', c.openTheirs, 'Dluží')}</td>
      <td>{stav && <span className="bb-kl__stav" data-stav={stav.key}>{STAV[stav.key]}</span>}</td>
    </tr>
  );
}

type Done = { text: string; short: string; akce: 'hotovo' | 'vyradit' };

/**
 * Otevřené věci jednoho klienta k odklikání: hotovo, nebo nesmysl. Co se
 * odklikne, zůstane tu přeškrtnuté a jde vrátit, dokud je seznam otevřený.
 */
function Debts({ client, side, onChanged }: { client: BoardClient; side: PromiseSide; onChanged: () => void }) {
  const [done, setDone] = useState<Done[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showRest, setShowRest] = useState(false);

  const isDone = (text: string) => done.some((d) => d.text === text);
  const items = client.sliby[side].filter((p) => !isDone(p.text));
  const ongoing = client.sliby.ongoing.filter((p) => p.side === side && !isDone(p.text));
  const dropped = client.sliby.dropped.filter((p) => p.side === side && !isDone(p.text));
  const rest = ongoing.length + dropped.length;

  const move = async (item: { text: string; short: string }, akce: 'hotovo' | 'vyradit' | 'vratit') => {
    setBusy(item.text);
    setError(null);
    try {
      await movePromise(client.slug, item.text, akce);
      setDone((list) => {
        const others = list.filter((d) => d.text !== item.text);
        return akce === 'vratit' ? others : [...others, { text: item.text, short: item.short, akce }];
      });
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nepovedlo se uložit');
    } finally {
      setBusy(null);
    }
  };

  const openRow = (p: { text: string; short: string }) => (
    <li key={p.text}>
      <span title={p.text}>{p.short}</span>
      <button type="button" className="bb-pill" disabled={busy !== null} onClick={() => void move(p, 'hotovo')}>Hotovo</button>
      <button type="button" className="bb-pill" disabled={busy !== null} onClick={() => void move(p, 'vyradit')}>Blbost</button>
    </li>
  );
  const backRow = (p: { text: string; short: string }, label: string) => (
    <li key={p.text} data-done="true">
      <span title={p.text}>{p.short}</span>
      <em>{label}</em>
      <button type="button" className="bb-pill" disabled={busy !== null} onClick={() => void move(p, 'vratit')}>Vrátit</button>
    </li>
  );

  return (
    <div className="bb-kl__debts">
      {error && <p role="alert">{error}</p>}
      {!items.length && !done.length && <p>Nic otevřeného.</p>}
      <ul>
        {items.map(openRow)}
        {done.map((d) => backRow(d, d.akce === 'hotovo' ? 'hotovo' : 'blbost'))}
      </ul>
      {rest > 0 && (
        <button type="button" className="bb-kl__more" aria-expanded={showRest} onClick={() => setShowRest(!showRest)}>
          {showRest ? 'Skrýt nepočítané' : `Nepočítá se (${rest})`}
        </button>
      )}
      {showRest && (
        <ul>
          {ongoing.map(openRow)}
          {dropped.map((d) => backRow(d, d.reason || 'blbost'))}
        </ul>
      )}
    </div>
  );
}

/** Datum a hodina dalšího callu z kalendáře. */
function NextCall({ iso }: { iso: string | null }) {
  if (!iso) return <span className="neg">nedomluveno</span>;
  const d = new Date(iso);
  return (
    <>
      {d.toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric' })}
      <small>{d.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })}</small>
    </>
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
