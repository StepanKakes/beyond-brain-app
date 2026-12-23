import { useLayoutEffect, useRef, useState } from 'react';

import type { EtapyNotion } from '../components/beyond/velin/api';
import { ETAPY, etapaLabel } from '../klienti';

import { Icon } from './icons';
import { useResource } from './store';
import { LinkRow, Picker, Section, Skeleton } from './ui';

/** Ve které etapě programu klient je. Klepnutí otevře výběr. */
export function EtapaRow({ value, onPick }: { value: string | null; onPick: (etapa: string | null) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Section>
        <LinkRow title="Etapa" value={etapaLabel(value) ?? 'Bez etapy'} onClick={() => setOpen(true)} />
      </Section>
      {open ? (
        <Picker
          title="Etapa programu"
          options={[...ETAPY.map((e) => ({ value: e.key, label: e.label })), { value: '', label: 'Bez etapy' }]}
          value={value ?? ''}
          onPick={(next) => {
            if (next !== (value ?? '')) onPick(next || null);
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/**
 * Nástěnka Etapy z Notionu. Na webu leží sloupce vedle sebe, tady je vidět
 * jedna etapa a přepíná se nahoře. Karta otevře svou stránku v Notionu.
 */
export function EtapyBoard({ slug, current }: { slug: string; current: string }) {
  const { data, error } = useResource<{ etapy: EtapyNotion | null }>(
    `etapy.${slug}`,
    `/api/beyond/velin/client/${encodeURIComponent(slug)}/etapy`,
  );
  const [picked, setPicked] = useState<string | null>(null);
  const chips = useRef<HTMLDivElement>(null);
  const columns = data?.etapy?.sloupce ?? [];
  const shown = columns.find((s) => s.nazev === picked) ?? columns.find((s) => s.cislo === current) ?? columns[0];
  const shownName = shown?.nazev;

  // Vybraná etapa může ležet za okrajem řady.
  useLayoutEffect(() => {
    const row = chips.current;
    const chip = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (row && chip) row.scrollLeft = chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2;
  }, [shownName]);

  if (!data) {
    if (!error) return <Skeleton rows={2} />;
    return (
      <Section title="Co je v etapách">
        <div className="m-row m-debt-none">Etapy se nepovedlo načíst</div>
      </Section>
    );
  }
  if (!data.etapy || !shown) {
    return (
      <Section title="Co je v etapách">
        <div className="m-row m-debt-none">Klient v Notionu databázi Etapy nemá</div>
      </Section>
    );
  }

  return (
    <div className="m-etapy">
      <h2>Co je v etapách</h2>
      <div className="m-etapy-chips" ref={chips} role="group" aria-label="Etapa na nástěnce">
        {columns.map((s) => (
          <button
            key={s.nazev}
            type="button"
            className={`m-pill${s === shown ? ' is-solid' : ''}`}
            aria-pressed={s === shown}
            onClick={() => setPicked(s.nazev)}
          >
            <span className="m-etapy-dot" data-barva={s.barva} aria-hidden="true" />
            {s.nazev}
            {s.cislo === current ? <span className="m-etapy-now">teď</span> : null}
          </button>
        ))}
      </div>
      <Section>
        {!shown.karty.length ? <div className="m-row m-debt-none">V téhle etapě zatím nic není</div> : null}
        {shown.karty.map((k) => (
          <a key={k.id} className="m-row m-etapa" href={k.url} target="_blank" rel="noreferrer">
            <span className="m-link-text">
              <span className="m-debt-title">{k.nazev}</span>
              {k.poznamka ? <span className="m-timeline-excerpt">{k.poznamka}</span> : null}
              {k.typ || k.stav ? (
                <span className="m-etapa-tags">
                  {k.typ ? <span data-barva={k.typ.barva}>{k.typ.nazev}</span> : null}
                  {k.stav ? <span data-barva={k.stav.barva}>{k.stav.nazev}</span> : null}
                </span>
              ) : null}
            </span>
            <Icon name="right" size={16} />
          </a>
        ))}
      </Section>
      <a className="m-disclosure m-etapy-open" href={data.etapy.url} target="_blank" rel="noreferrer">
        Otevřít v Notionu
      </a>
    </div>
  );
}
