import { useState } from 'react';

import type { PromiseSide } from '../components/beyond/velin/api';
import { denZ, useDluhy, type DluhAkce, type Sliby } from '../klienti';

import { Section } from './ui';
import TaskCheck from '../components/beyond/motion/TaskCheck';

type Polozka = { text: string; short: string; dueIso?: string | null; originIso?: string | null };

const den = (iso: string) => denZ(iso).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric' });

function Kdy({ item }: { item: Polozka }) {
  if (item.dueIso) {
    const late = denZ(item.dueIso).setHours(23, 59) < Date.now();
    return <span className={`m-row-sub${late ? ' is-over' : ''}`}>{`do ${den(item.dueIso)}`}</span>;
  }
  return item.originIso ? <span className="m-row-sub">{`z ${den(item.originIso)}`}</span> : null;
}

/**
 * Dluhy jedné strany: kroužek je hotovo, Blbost věc vyřadí. Co se odklikne,
 * zůstane přeškrtnuté a jde vrátit, dokud je seznam otevřený.
 */
export function DebtList({
  title,
  sliby,
  side,
  save,
}: {
  title?: string;
  sliby: Sliby;
  side: PromiseSide;
  save: (text: string, akce: DluhAkce) => Promise<unknown>;
}) {
  const [showRest, setShowRest] = useState(false);
  const { items, ongoing, dropped, done, busy, error, move } = useDluhy(sliby, side, save);
  const rest = ongoing.length + dropped.length;

  const openRow = (item: Polozka) => (
    <div className="m-row m-task" key={item.text}>
      <button
        type="button"
        className="m-check p4"
        role="checkbox"
        aria-checked={false}
        aria-label={`Hotovo: ${item.short}`}
        disabled={busy}
        onClick={() => void move(item, 'hotovo')}
      />
      <span className="m-row-main m-debt-text">
        <span className="m-debt-title">{item.short}</span>
        <Kdy item={item} />
      </span>
      <button type="button" className="m-pill m-debt-act" disabled={busy} onClick={() => void move(item, 'vyradit')}>
        Blbost
      </button>
    </div>
  );

  const backRow = (item: Polozka, label: string, checked = false) => (
    <div className="m-row m-task is-done" key={item.text}>
      <span className={`m-check p4${checked ? ' is-checked' : ''}`} aria-hidden="true"><TaskCheck state={checked ? 'done' : 'none'} size={25} arriving /></span>
      <span className="m-row-main m-debt-text">
        <span className="m-debt-title">{item.short}</span>
        <span className="m-row-sub">{label}</span>
      </span>
      <button type="button" className="m-pill m-debt-act" disabled={busy} onClick={() => void move(item, 'vratit')}>
        Vrátit
      </button>
    </div>
  );

  return (
    <>
      <Section title={title}>
        {error ? (
          <p className="m-row m-debt-error" role="alert">
            {error}
          </p>
        ) : null}
        {!items.length && !done.length ? <div className="m-row m-debt-none">Nic otevřeného</div> : null}
        {items.map(openRow)}
        {done.map((d) => backRow(d, d.akce === 'hotovo' ? 'Hotovo' : 'Blbost', d.akce === 'hotovo'))}
      </Section>
      {rest ? (
        <button type="button" className="m-disclosure" aria-expanded={showRest} onClick={() => setShowRest((v) => !v)}>
          {showRest ? 'Skrýt nepočítané' : `Nepočítá se (${rest})`}
        </button>
      ) : null}
      {showRest && rest ? (
        <Section>
          {ongoing.map(openRow)}
          {dropped.map((d) => backRow(d, d.reason || 'Blbost'))}
        </Section>
      ) : null}
    </>
  );
}
