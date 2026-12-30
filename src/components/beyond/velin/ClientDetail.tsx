import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import MarkdownDoc from '../editor/MarkdownDoc';
import { ArrowLeft, ChevronDown, ExternalLink, MessageSquare } from '../icons';
import PixelField, { Px } from '../bits/PixelField';
import { Tabs } from '../ui';

import {
  closePromise,
  decideSignal,
  fetchClient,
  moveFlag,
  setEtapa,
  takeBackTicked,
  type ClientDetail as Detail,
  type Flag,
  type Promise_,
  type TickedItem,
  type TimelineItem,
} from './api';
import {
  Empty,
  Metric,
  SectionHead,
  SeverityChip,
  ago,
  days,
  formatCzk,
  formatDay,
  usePolled,
} from './bits';
import { EtapaSelect, EtapyBoard } from './Etapy';
import { land, nameOf } from '../motion/flight';
import TabSlide from '../motion/TabSlide';
import { PixelState, ProgramBar, severityKind } from '../bits/PixelMarks';

/**
 * Beyond Brain — one client, in full.
 *
 * The timeline is the reason this screen exists. Calls, WhatsApp summaries,
 * Fathom recordings and booked calls live in four separate files, and only
 * interleaved do they read as the story of the relationship rather than four
 * disconnected logs.
 */

type Tab = 'overview' | 'stages' | 'promises' | 'metrics' | 'flags';

const KIND_LABEL: Record<TimelineItem['kind'], string> = {
  call: 'Call',
  whatsapp: 'WhatsApp',
  fathom: 'Záznam z Fathomu',
  booked: 'Naplánováno',
};

export default function ClientDetail({
  slug,
  onBack,
  onOpenChat,
}: {
  slug: string;
  onBack: () => void;
  onOpenChat: (slug: string) => void;
}) {
  const load = useCallback(() => fetchClient(slug), [slug]);
  const { data, error, loading, reload } = usePolled<Detail>(load, 180_000);
  const [actionError, setActionError] = useState<string | null>(null);
  const run = (work: Promise<unknown>) => {
    setActionError(null);
    void work.then(reload).catch((err: Error) => setActionError(err.message));
  };
  const [tab, setTab] = useState<Tab>('overview');
  const [showHidden, setShowHidden] = useState(false);
  // Jméno je známé už z kliknutí, na data čekat nemusí.
  const [clickedName] = useState(() => nameOf(slug));
  const page = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => land(slug, page.current), [slug]);

  if (loading && !data) {
    return (
      <div className="bb-vel" ref={page}>
        <div className="bb-vel__in">
          <BackLink onBack={onBack} />
          {clickedName && <h1 className="bb-vel__title bb-cl__early"><span data-land="name">{clickedName}</span></h1>}
          <PixelField className="bb-stack" label="Čtu klienta">
            <div className="bb-vel__head">
              <div className="bb-uk__wait">
                {clickedName ? <span className="bb-cl__gap" /> : <Px w={197} h={23} />}
                <Px w={263} />
              </div>
              <Px w={155} h={29} />
            </div>
            <div className="bb-cl__wtabs">{[59, 47, 53, 53, 53].map((w, i) => <Px key={i} w={w} />)}</div>
            <div className="bb-sig">
              {[[46, 78], [58, 64], [39, 83]].map(([title, detail]) => (
                <div key={title} className="bb-sig__row">
                  <Px w={11} />
                  <div className="bb-uk__wait">
                    <Px w={`${title}%`} />
                    <Px w={`${detail}%`} h={5} />
                  </div>
                </div>
              ))}
            </div>
            <div className="bb-uk__wait">
              <Px w={83} h={17} />
              {[72, 54, 66, 48].map((w) => <Px key={w} w={`${w}%`} />)}
            </div>
          </PixelField>
        </div>
      </div>
    );
  }
  if (error && !data) {
    return (
      <div className="bb-vel">
        <div className="bb-vel__in">
          <BackLink onBack={onBack} />
          <Empty>Nepovedlo se načíst: {error}</Empty>
        </div>
      </div>
    );
  }
  if (!data) return null;

  const c = data.client;
  const forPeople = data.signals.filter((s) => s.actor !== 'agent');
  const forBrain = data.signals.filter((s) => s.actor === 'agent');
  const hidden = data.hidden || [];
  const ticked = data.ticked || [];
  const openFlags = c.flags.filter((f) => f.open).length;
  const withCount = (label: string, n: number) => (n ? <>{label} <span className="bb-tabn">{n}</span></> : label);
  const tabs = [
    { key: 'overview', label: 'Přehled' },
    { key: 'stages', label: 'Etapy' },
    { key: 'promises', label: withCount('Sliby', c.promises.ours.length + c.promises.theirs.length) },
    { key: 'metrics', label: 'Měření' },
    { key: 'flags', label: withCount('Vlajky', openFlags) },
  ];

  return (
    <div className="bb-vel" ref={page}>
      <div className="bb-vel__in">
        <BackLink onBack={onBack} />

        <header className="bb-vel__head">
          <div>
            <h1 className="bb-vel__title"><span data-land="name">{c.name}</span></h1>
            <p className="bb-vel__sub">
              {c.programWeek != null ? `Týden ${c.programWeek}` : 'Týden neznámý'}
              {c.totalWeeks ? ` z ${c.totalWeeks}` : ''}
              {c.daysToEnd != null &&
                (c.daysToEnd < 0
                  ? ` · po termínu ${days(-c.daysToEnd)}`
                  : ` · zbývá ${days(c.daysToEnd)}`)}
              {c.priceCzk != null && ` · ${formatCzk(c.priceCzk)} Kč`}
              {c.hladina && ` · ${c.hladina}`}
            </p>
            <ProgramBar week={c.programWeek} total={c.totalWeeks} per={(c.totalWeeks || 0) > 14 ? 1 : 3} />
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <EtapaSelect value={c.etapa} onChange={(etapa) => run(setEtapa(c.slug, etapa))} />
            <button type="button" className="bb-pill" onClick={() => onOpenChat(c.slug)}>
              <MessageSquare size={13} strokeWidth={1.8} /> Chat
            </button>
            {c.appUrl && (
              <a href={c.appUrl} target="_blank" rel="noopener noreferrer" className="bb-pill" style={{ textDecoration: 'none' }}>
                Klientská appka <ExternalLink size={13} strokeWidth={1.8} />
              </a>
            )}
            {c.notionUrl && (
              <a
                href={c.notionUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="bb-pill"
                style={{ textDecoration: 'none' }}
              >
                Notion <ExternalLink size={13} strokeWidth={1.8} />
              </a>
            )}
          </div>
        </header>

        {actionError && <p className="bb-rut__error">{actionError}</p>}

        <Tabs label="Části klienta" items={tabs} value={tab} onChange={(k) => setTab(k as Tab)} />

        <TabSlide at={tab} place={tabs.findIndex((t) => t.key === tab)} className="bb-stack">
          {tab === 'overview' && (
            <>
            {forPeople.length > 0 && (
              <section>
                <SectionHead title="Co hlídat" count={forPeople.length} />
                <div className="bb-sig">
                  {forPeople.map((s) => (
                    <div key={s.type} className="bb-sig__row" style={{ cursor: 'default' }}>
                      <SeverityChip severity={s.severity} />
                      <span className="bb-sig__t">{s.title}</span>
                      <span className="bb-sig__d">{s.detail}</span>
                      <span className="bb-sig__m">{s.meaning}</span>
                      {s.items?.map((item) => (
                        <span key={item.text} className="bb-sig__item">
                          <span>{item.text}</span>
                          <button type="button" className="bb-pill" onClick={() => run(closePromise(c.slug, item.text))}>
                            Hotovo
                          </button>
                        </span>
                      ))}
                      {s.vlajky?.map((title) => (
                        <span key={title} className="bb-sig__item">
                          <span>{title}</span>
                          <button type="button" className="bb-pill" onClick={() => run(moveFlag(c.slug, title, 'trva'))}>
                            Trvá
                          </button>
                          <button type="button" className="bb-pill" onClick={() => run(moveFlag(c.slug, title, 'uzavrit'))}>
                            Uzavřít
                          </button>
                        </span>
                      ))}
                      <span className="bb-sig__acts">
                        <button type="button" className="bb-pill" onClick={() => run(decideSignal(c.slug, s.type, 'vyreseno'))}>
                          Vyřešeno
                        </button>
                        <button type="button" className="bb-pill" onClick={() => run(decideSignal(c.slug, s.type, 'odlozit'))}>
                          Připomenout za týden
                        </button>
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}
            {ticked.length > 0 && (
              <section>
                <SectionHead title="Brain odškrtl" count={ticked.length} />
                <div className="bb-sig">
                  {ticked.map((t: TickedItem) => (
                    <div key={t.id} className="bb-sig__row" style={{ cursor: 'default' }}>
                      <span className="bb-sig__t">{t.text}</span>
                      <span className="bb-sig__m">
                        {t.zdroj}: {t.dukaz}
                      </span>
                      <span className="bb-sig__acts">
                        <button type="button" className="bb-pill" onClick={() => run(takeBackTicked(c.slug, t.id))}>
                          Není hotové, vrátit
                        </button>
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}
              <section>
                <SectionHead title="Historie" />
                <Timeline items={data.timeline} />
              </section>
            {forBrain.length > 0 && (
              <section>
                <SectionHead title="Řeší brain" count={forBrain.length} />
                <div className="bb-sig">
                  {forBrain.map((s) => (
                    <div key={s.type} className="bb-sig__row" style={{ cursor: 'default' }}>
                      <span className="bb-sig__t">{s.title}</span>
                      <span className="bb-sig__m">{s.detail}</span>
                    </div>
                  ))}
                </div>
              </section>
            )}
            {hidden.length > 0 && (
              <section>
                <button type="button" className="bb-more-b" aria-expanded={showHidden} onClick={() => setShowHidden((v) => !v)}>
                  <ChevronDown size={14} /> Schované ({hidden.length})
                </button>
                <div className="bb-fold" data-open={showHidden}><div>
                <div className="bb-sig" style={{ marginTop: 8 }}>
                  {hidden.map((s) => (
                    <div key={s.type} className="bb-sig__row" style={{ cursor: 'default' }}>
                      <span className="bb-sig__t">{s.title}</span>
                      <span className="bb-sig__m">{s.detail}</span>
                      <span className="bb-sig__acts">
                        <button type="button" className="bb-pill" onClick={() => run(decideSignal(c.slug, s.type, 'vratit'))}>
                          Vrátit na seznam
                        </button>
                      </span>
                    </div>
                  ))}
                </div>
                </div></div>
              </section>
            )}
            </>
          )}
          {tab === 'stages' && <EtapyBoard slug={c.slug} current={c.etapa} />}
          {tab === 'promises' && <Promises detail={data} />}
          {tab === 'metrics' && <Metrics detail={data} />}
          {tab === 'flags' && <Flags detail={data} />}
        </TabSlide>
      </div>
    </div>
  );
}

function BackLink({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" className="bb-back" onClick={onBack}>
      <ArrowLeft size={16} strokeWidth={1.8} /> Klienti
    </button>
  );
}

function Timeline({ items }: { items: TimelineItem[] }) {
  if (!items.length) {
    return <Empty nap>Zatím žádná historie</Empty>;
  }
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="bb-tl">
      {items.map((it, i) => (
        <div key={`${it.kind}-${it.dateIso}-${i}`} className="bb-tl__i" data-future={it.dateIso > today ? 'true' : undefined}>
          <span className="bb-tl__d">{formatDay(it.dateIso)}</span>
          <span className="bb-tl__k">{KIND_LABEL[it.kind]}</span>
          <span className="bb-tl__t">{it.title}</span>
          {it.excerpt && <span className="bb-tl__x">{it.excerpt}</span>}
        </div>
      ))}
    </div>
  );
}

function Promises({ detail }: { detail: Detail }) {
  const { ours, theirs, ongoing, signals } = detail.client.promises;
  if (!detail.client.has.actionItems) {
    return (
      <Empty>
        Klient nemá soubor <code>_action-items.md</code>, takže o slibech nic nevíme
      </Empty>
    );
  }
  return (
    <div className="bb-stack">
      <section>
        <SectionHead title="Dlužíme my" count={ours.length} />
        {ours.length ? <PromiseList items={ours} /> : <Empty>Nic nedlužíme</Empty>}
      </section>
      <section>
        <SectionHead title="Dluží klient" count={theirs.length} />
        {theirs.length ? <PromiseList items={theirs} /> : <Empty>Nic otevřeného</Empty>}
      </section>
      {ongoing.length > 0 && (
        <section>
          <SectionHead title="Průběžné a podmíněné" count={ongoing.length} />
          <PromiseList items={ongoing} />
        </section>
      )}
      {signals.length > 0 && (
        <section>
          <SectionHead title="Poznámky ze syncu" />
          <div className="bb-none" style={{ lineHeight: 1.6 }}>
            {signals.map((s, i) => (
              <div key={i}>{s}</div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function PromiseList({ items }: { items: Promise_[] }) {
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="bb-prom">
      {items.map((p, i) => {
        const ref = p.dueIso || p.originIso;
        const late = Boolean(p.dueIso && p.dueIso < today);
        return (
          <div key={i} className="bb-prom__i">
            <span className="bb-prom__age" data-late={late ? 'true' : undefined}>
              {ref ? ago(ref) : '—'}
            </span>
            <span>
              {p.short}
              {p.person && <span style={{ color: 'var(--bb-ink3)' }}> · {p.person === 'tim' ? 'Tim' : 'Štěpán'}</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function Metrics({ detail }: { detail: Detail }) {
  const c = detail.client;
  if (!c.has.mereni || !c.measurements.length) {
    return (
      <Empty>
        Klient zatím nemá měření
      </Empty>
    );
  }
  const spine = c.spine.length ? c.spine : Object.keys(c.measurements[0].values);
  return (
    <div className="bb-tblwrap">
      <table className="bb-tbl">
        <thead>
          <tr>
            <th scope="col">Týden</th>
            {spine.map((m) => (
              <th key={m} scope="col" className="num">
                {m}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {c.measurements.map((w) => (
            <tr key={w.isoWeek} style={{ cursor: 'default' }}>
              <td className="who">
                {w.isoWeek}
                {w.range && <span className="dim"> · {w.range}</span>}
              </td>
              {spine.map((m) => (
                <td key={m} className="num">
                  <Metric value={w.values[m]} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Flags({ detail }: { detail: Detail }) {
  const open = detail.client.flags.filter((f) => f.open);
  const closed = detail.client.flags.filter((f) => !f.open);
  if (!open.length && !closed.length) return <Empty nap>Žádné vlajky</Empty>;
  return (
    <>
      <section>
        <SectionHead title="Otevřené" count={open.length} />
        {open.length ? <FlagList flags={open} /> : <Empty>Nic otevřeného</Empty>}
      </section>
      {closed.length > 0 && (
        <section>
          <SectionHead title="Uzavřené" count={closed.length} />
          <FlagList flags={closed} />
        </section>
      )}
    </>
  );
}

function FlagList({ flags }: { flags: Flag[] }) {
  return (
    <div className="bb-sig">
      {flags.map((f, i) => <FlagRow key={`${f.title}-${i}`} flag={f} />)}
    </div>
  );
}

/** Vlajka je nadpis, celý zápis se rozbalí pod ním. Stav už řádek říká, v těle se neopakuje. */
function FlagRow({ flag: f }: { flag: Flag }) {
  const [open, setOpen] = useState(false);
  const body = f.body.replace(/^\*\*Stav:\*\*.*$/m, '').trim();
  const line = [f.stav, f.stavDateIso ? `beze změny ${ago(f.stavDateIso)}` : null].filter(Boolean).join(', ');
  return (
    <div className="bb-flag" data-closed={f.open ? undefined : 'true'}>
      <button type="button" className="bb-flag__b" disabled={!body} aria-expanded={body ? open : undefined} onClick={() => setOpen((v) => !v)}>
        <PixelState kind={f.open ? severityKind(f.severity) : 'quiet'} />
        <span className="bb-sr__l">
          <span className="bb-flag__t">{f.title}</span>
          {line && <span className="bb-sr__s">{line}</span>}
        </span>
        {body && <ChevronDown size={16} className="bb-cn__chev" aria-hidden />}
      </button>
      {body && (
        <div className="bb-fold" data-open={open}>
          <div {...(open ? {} : { inert: '' })}>
            <div className="bb-flag__x"><MarkdownDoc content={body} /></div>
          </div>
        </div>
      )}
    </div>
  );
}
