import { useCallback } from 'react';

import { ETAPY } from '../../../klienti';
import GlideSelect from '../bits/GlideSelect';
import { ExternalLink } from '../icons';

import { fetchEtapy } from './api';
import { Empty, usePolled } from './bits';

/** Přepínač, ve které etapě klient právě je. */
export function EtapaSelect({ value, onChange }: { value: string | null; onChange: (etapa: string | null) => void }) {
  return (
    <GlideSelect
      className="bb-gs"
      ariaLabel="Etapa programu"
      menuWidth={200}
      align="right"
      value={value ?? ''}
      options={[{ value: '', label: 'Bez etapy' }, ...ETAPY.map((e) => ({ value: e.key, label: e.label }))]}
      onChange={(next) => onChange(next || null)}
    />
  );
}

/** Databáze Etapy z Notionu jako nástěnka. Karta otevře svou stránku v Notionu. */
export function EtapyBoard({ slug, current }: { slug: string; current: string | null }) {
  const load = useCallback(() => fetchEtapy(slug), [slug]);
  const { data, error, loading } = usePolled(load, 180_000);

  return (
    <section>
      <div className="bb-sec">
        <span className="bb-sec__h">Etapy</span>
        {data?.etapy && (
          <a className="bb-et__open" href={data.etapy.url} target="_blank" rel="noopener noreferrer">
            Otevřít v Notionu <ExternalLink size={12} strokeWidth={1.8} />
          </a>
        )}
      </div>
      {!data && (loading ? <Empty>Načítám z Notionu</Empty> : <Empty>Etapy se nepovedlo načíst: {error}</Empty>)}
      {data && !data.etapy && <Empty>Klient v Notionu databázi Etapy nemá</Empty>}
      {data?.etapy && (
        <div className="bb-et">
          {data.etapy.sloupce.map((s) => {
            const on = current != null && s.cislo === current;
            return (
              <div key={s.nazev} className="bb-et__col" data-barva={s.barva} data-on={on ? 'true' : undefined}>
                <div className="bb-et__head">
                  <span className="bb-et__tag" data-barva={s.barva}>{s.nazev}</span>
                  <span className="bb-et__n">{s.karty.length}</span>
                  {on && <span className="bb-et__now">Teď</span>}
                </div>
                {s.karty.map((k) => (
                  <a key={k.id} className="bb-et__card" href={k.url} target="_blank" rel="noopener noreferrer">
                    {k.obal && <img src={k.obal} alt="" loading="lazy" />}
                    <span className="bb-et__t">{k.nazev}</span>
                    {k.typ && <span className="bb-et__tag" data-barva={k.typ.barva}>{k.typ.nazev}</span>}
                    {k.poznamka && <span className="bb-et__p">{k.poznamka}</span>}
                    {k.stav && <span className="bb-et__tag" data-barva={k.stav.barva}>{k.stav.nazev}</span>}
                  </a>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
