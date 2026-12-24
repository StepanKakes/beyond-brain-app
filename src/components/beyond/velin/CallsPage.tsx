import { useCallback, useMemo, useState } from 'react';

import { zaJakDlouho } from '../../../hovory';

import { fetchCalls, type Call, type CallsPage as CallsData } from './api';
import PixelField, { Px } from '../bits/PixelField';
import { Tabs } from '../ui';
import { Empty, LiveCall, SectionHead, formatTime, usePolled } from './bits';
import TabSlide from '../motion/TabSlide';
import { CountLine } from '../bits/PixelNumber';

/**
 * Beyond Brain — booked calls.
 *
 * Grouped by day, because that is how anyone reads a calendar, and filterable
 * by whose call it is, because two people run these and each mostly cares about
 * their own. A call whose attendee does not match any client is called out
 * rather than hidden: an unmatched booking usually means the e-mail in
 * `profil.md` is wrong, which is worth fixing.
 */

const DAY_FMT: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' };

const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const dayName = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('cs-CZ', DAY_FMT);

export default function CallsPage({ onOpenClient }: { onOpenClient: (slug: string) => void }) {
  const load = useCallback(() => fetchCalls(21), []);
  const { data, error, loading } = usePolled<CallsData>(load, 90_000);
  const [who, setWho] = useState<string | 'all'>('all');

  const filtered = useMemo(() => {
    if (!data) return [];
    if (who === 'all') return data.days;
    return data.days
      .map((d) => ({ ...d, calls: d.calls.filter((c) => c.host?.key === who) }))
      .filter((d) => d.calls.length > 0);
  }, [data, who]);

  if (loading && !data) {
    return (
      <div className="bb-vel">
        <div className="bb-vel__in">
          <div>
            <h1 className="bb-vel__title">Hovory</h1>
            <p className="bb-vel__sub">&nbsp;</p>
          </div>
          <PixelField className="bb-stack" label="Čtu kalendář">
            <div className="bb-today">
              <Px w={53} h={17} />
              {[137, 101].map((name) => (
                <div key={name} className="bb-today__row">
                  <Px w={53} h={17} />
                  <div className="bb-today__main bb-uk__wait">
                    <Px w={name} />
                    <Px w={83} h={5} />
                  </div>
                </div>
              ))}
            </div>
            <div className="bb-band">
              {[149, 113, 167, 125].map((name) => (
                <div key={name} className="bb-band__row">
                  <Px w={35} className="bb-band__n" />
                  <span className="bb-band__t"><Px w={name} /></span>
                  <Px w={77} h={5} />
                </div>
              ))}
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
          <h1 className="bb-vel__title">Hovory</h1>
          <Empty>Nepovedlo se načíst: {error}</Empty>
        </div>
      </div>
    );
  }
  if (!data) return null;

  if (!data.configured) {
    return (
      <div className="bb-vel">
        <div className="bb-vel__in">
          <h1 className="bb-vel__title">Hovory</h1>
          <Empty>
            Kalendář není napojený. Vygeneruj API klíč v Cal.com a nastav ho serveru jako{' '}
            <code>BEYOND_CALCOM_API_KEY</code>. Do té doby tu nebude nic, což je lepší než tvrdit, že
            žádné hovory nejsou.
          </Empty>
        </div>
      </div>
    );
  }

  const total = data.days.reduce((n, d) => n + d.calls.length, 0);
  const now = new Date();
  const today = dayKey(now);
  const tomorrow = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const todays = filtered.find((d) => d.day === today)?.calls ?? [];
  const otherDays = filtered.filter((d) => d.day !== today);

  return (
    <div className="bb-vel">
      <div className="bb-vel__in">
        <header className="bb-vel__head">
          <div>
            <h1 className="bb-vel__title">Hovory</h1>
            <p className="bb-vel__sub bb-vel__left">
              <CountLine text={`${total} naplánovaných na 21 dní${data.unmatched > 0 ? ` · ${data.unmatched} bez napojení na klienta` : ''}`} height={20} />
            </p>
          </div>
          <Tabs
            items={[{ key: 'all', label: 'Všichni' }, ...data.people.map((p) => ({ key: p.key, label: p.displayName }))]}
            value={who}
            onChange={setWho}
          />
        </header>

        <TabSlide at={who} place={data.people.findIndex((p) => p.key === who)} className="bb-stack">
        {data.error && <Empty>Cal.com hlásí: {data.error}</Empty>}

        {data.live.map((c) => (
          <LiveCall key={c.uid} call={c} />
        ))}

        <section className={`bb-today${todays.some((c) => !c.block) ? ' has-calls' : ''}`}>
          <div className="bb-today__head">
            <h2>Dnes</h2>
            <span>{dayName(today)}</span>
          </div>
          {todays.length === 0 ? (
            <p className="bb-today__none">Dnes žádný hovor</p>
          ) : (
            todays.map((c) => <TodayRow key={c.uid} call={c} onOpenClient={onOpenClient} />)
          )}
        </section>

        {filtered.length === 0 ? (
          <Empty nap>
            {who === 'all' ? 'Žádné naplánované hovory' : 'Na tuhle osobu nic naplánovaného není'}
          </Empty>
        ) : (
          otherDays.map((day) => (
            <section key={day.day}>
              <SectionHead
                title={day.day === tomorrow ? `Zítra, ${dayName(day.day)}` : dayName(day.day)}
                count={day.calls.length}
              />
              <div className="bb-band">
                {day.calls.map((c) => (
                  <CallRow key={c.uid} call={c} onOpenClient={onOpenClient} />
                ))}
              </div>
            </section>
          ))
        )}
        </TabSlide>
      </div>
    </div>
  );
}

/** Today's call: the one thing on this page to prepare for. Finished ones step back. */
function TodayRow({ call, onOpenClient }: { call: Call; onOpenClient: (slug: string) => void }) {
  const over = Date.parse(call.endIso) <= Date.now();
  const when = over ? 'proběhlo' : call.live ? 'právě běží' : zaJakDlouho(call.startIso);
  const slug = call.clientSlug;
  const name = call.clientName || call.title;
  return (
    <div className={`bb-today__row${over ? ' is-over' : ''}${call.block ? ' is-block' : ''}`}>
      <span className="bb-today__time">{formatTime(call.startIso)}</span>
      <div className="bb-today__main">
        {slug ? (
          <button type="button" className="bb-today__name" onClick={() => onOpenClient(slug)}>
            {name}
          </button>
        ) : (
          <span className="bb-today__name">{name}</span>
        )}
        <span className="bb-today__meta">
          {[call.host?.name, call.durationMin ? `${call.durationMin} min` : null].filter(Boolean).join(' · ')}
        </span>
      </div>
      {when && <span className="bb-today__when">{when}</span>}
      {!over && !call.block && call.meetingUrl && (
        <a className="bb-today__join" href={call.meetingUrl} target="_blank" rel="noopener noreferrer">
          Připojit
        </a>
      )}
    </div>
  );
}

function CallRow({ call, onOpenClient }: { call: Call; onOpenClient: (slug: string) => void }) {
  const clickable = Boolean(call.clientSlug);
  return (
    <button
      type="button"
      className="bb-band__row"
      style={{
        background: 'transparent',
        border: 'none',
        borderBottom: '1px solid var(--bb-line2)',
        width: '100%',
        textAlign: 'left',
        cursor: clickable ? 'pointer' : 'default',
      }}
      onClick={() => call.clientSlug && onOpenClient(call.clientSlug)}
    >
      <span className="bb-band__n">{formatTime(call.startIso)}</span>
      <span className="bb-band__t">
        {call.clientName || call.title}
        {!call.clientSlug && (
          <span className="bb-band__m" style={{ display: 'block', marginTop: 2 }}>
            Nenapojeno na klienta · {call.attendees.map((a) => a.email).join(', ') || 'bez účastníka'}
          </span>
        )}
      </span>
      <span className="bb-band__m">
        {call.host?.name || 'neznámý host'}
        {call.durationMin ? ` · ${call.durationMin} min` : ''}
      </span>
    </button>
  );
}
