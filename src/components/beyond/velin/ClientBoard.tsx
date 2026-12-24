import { Fragment, useCallback, useState, type MouseEvent } from 'react';

import { byStav, denZ, etapaLabel, predDny, souhrnKlientu, useDluhy } from '../../../klienti';

import PixelField, { Px } from '../bits/PixelField';

import { fetchBoard, movePromise, type BoardClient, type PromiseSide } from './api';
import { Empty, formatDay, usePolled } from './bits';
import { takeOff } from '../motion/flight';
import { PixelState, ProgramBar, stavKind } from '../bits/PixelMarks';
import { CountLine } from '../bits/PixelNumber';

/**
 * Beyond Brain — klienti.
 *
 * Jeden řádek na klienta a v něm jen to, podle čeho se rozhoduje, komu se
 * věnovat: kde je v programu a v jaké etapě, kdy jsme spolu mluvili, kdo
 * komu co dluží a z toho jeden stav. Stav počítá server
 * (`server/services/beyond-stav-klienta.js`), pozornost je vždycky nahoře.
 */

const STAV = { pozornost: 'Pozornost', pracuje: 'Pracuje', skvely: 'Skvělý' } as const;

const HEAD = (
  <thead>
    <tr>
      <th scope="col">Klient</th>
      <th scope="col">Etapa</th>
      <th scope="col">Poslední call</th>
      <th scope="col">Další call</th>
      <th scope="col" className="num">Dlužíme</th>
      <th scope="col" className="num">Dluží</th>
      <th scope="col">Stav</th>
    </tr>
  </thead>
);

export default function ClientBoard({ onOpenClient }: { onOpenClient: (slug: string) => void }) {
  const load = useCallback(() => fetchBoard(), []);
  const { data, error, loading, reload } = usePolled(load, 180_000);
  const [showFinished, setShowFinished] = useState(false);
  const [open, setOpen] = useState<{ slug: string; side: PromiseSide } | null>(null);

  if (!data) {
    return (
      <div className="bb-vel">
        <div className="bb-vel__in">
          <div>
            <h1 className="bb-vel__title">Klienti</h1>
            <p className="bb-vel__sub">&nbsp;</p>
          </div>
          {loading ? <ClientsWaiting /> : <Empty>Nepovedlo se načíst: {error}</Empty>}
        </div>
      </div>
    );
  }

  const clients = data.clients.filter((c) => c.isActive).sort(byStav);
  const finished = data.clients.filter((c) => !c.isActive).sort((a, b) => a.name.localeCompare(b.name, 'cs'));

  return (
    <div className="bb-vel">
      <div className="bb-vel__in">
        <header className="bb-vel__head">
          <div>
            <h1 className="bb-vel__title">Klienti</h1>
            <p className="bb-vel__sub bb-vel__left"><CountLine text={souhrnKlientu(data.clients)} height={20} /></p>
          </div>
        </header>

        {data.waOdKdy && (
          <p className="bb-kl__warn" role="status">
            WhatsApp se nestahuje{data.waOdKdy === 'nikdy' ? '' : ` od ${formatDay(data.waOdKdy.slice(0, 10))}`}, ticho v chatu se proto teď do stavu nepočítá
          </p>
        )}

        <div className="bb-tblwrap">
          <table className="bb-tbl bb-kl">
            {HEAD}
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
                      <td colSpan={7}>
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

/** Než dorazí klienti: skutečná tabulka s hlavičkou, v buňkách čtverečky. */
function ClientsWaiting() {
  return (
    <PixelField className="bb-tblwrap" label="Načítám klienty">
      <table className="bb-tbl bb-kl">
        {HEAD}
        <tbody>
          {[112, 88, 130, 96, 120, 76, 104].map((name) => (
            <tr key={name}>
              <td className="who"><Px w={name} /></td>
              <td><div className="bb-uk__wait"><Px w={95} /><Px w={71} h={5} /></div></td>
              <td><Px w={59} /></td>
              <td><Px w={83} /></td>
              <td className="num"><Px w={11} className="bb-kl__wnum" /></td>
              <td className="num"><Px w={11} className="bb-kl__wnum" /></td>
              <td><Px w={65} h={17} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </PixelField>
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
      onClick={(e) => { takeOff(c.slug, c.name, e.currentTarget); onOpen(); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          takeOff(c.slug, c.name, e.currentTarget);
          onOpen();
        }
      }}
    >
      <td className="who" title={c.name}><span data-fly="name">{c.name}</span></td>
      <td>
        {etapaLabel(c.etapa) || <span className="dim">Bez etapy</span>}
        <small>{c.beforeStart ? 'před startem' : c.programWeek == null ? 'týden neznámý' : `týden ${c.programWeek}${c.totalWeeks ? ` z ${c.totalWeeks}` : ''}`}</small>
        {!c.beforeStart && <ProgramBar week={c.programWeek} total={c.totalWeeks} />}
      </td>
      <td><When iso={c.lastCallIso} none="zatím žádný" /></td>
      <td><NextCall iso={c.nextCall?.startIso ?? null} /></td>
      <td className="num">{count('ours', c.openOurs, 'Dlužíme')}</td>
      <td className="num">{count('theirs', c.openTheirs, 'Dluží')}</td>
      <td>{stav && <span className="bb-kl__stav" data-stav={stav.key}><PixelState kind={stavKind(stav.key)} />{STAV[stav.key]}</span>}</td>
    </tr>
  );
}

/**
 * Otevřené věci jednoho klienta k odklikání: hotovo, nebo nesmysl. Co se
 * odklikne, zůstane tu přeškrtnuté a jde vrátit, dokud je seznam otevřený.
 */
function Debts({ client, side, onChanged }: { client: BoardClient; side: PromiseSide; onChanged: () => void }) {
  const [showRest, setShowRest] = useState(false);
  const { items, ongoing, dropped, done, busy, error, move } = useDluhy(client.sliby, side, async (text, akce) => {
    await movePromise(client.slug, text, akce);
    onChanged();
  });
  const rest = ongoing.length + dropped.length;

  const openRow = (p: { text: string; short: string }) => (
    <li key={p.text}>
      <span title={p.text}>{p.short}</span>
      <button type="button" className="bb-pill" disabled={busy} onClick={() => void move(p, 'hotovo')}>Hotovo</button>
      <button type="button" className="bb-pill" disabled={busy} onClick={() => void move(p, 'vyradit')}>Blbost</button>
    </li>
  );
  const backRow = (p: { text: string; short: string }, label: string) => (
    <li key={p.text} data-done="true">
      <span title={p.text}>{p.short}</span>
      <em>{label}</em>
      <button type="button" className="bb-pill" disabled={busy} onClick={() => void move(p, 'vratit')}>Vrátit</button>
    </li>
  );

  return (
    <div className="bb-kl__debts">
      {error && <p role="alert">{error}</p>}
      {!items.length && !done.length && <p>Nic otevřeného</p>}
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

/** "před 7 dny" a pod tím datum. */
function When({ iso, none }: { iso: string | null; none: string }) {
  if (!iso) return <span className="dim">{none}</span>;
  return (
    <>
      {predDny(iso)}
      <small>{denZ(iso).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric' })}</small>
    </>
  );
}
