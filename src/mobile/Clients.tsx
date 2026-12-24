import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button, SearchField, SegmentedControl } from 'glisse';

import type { PromiseSide } from '../components/beyond/velin/api';
import { byStav, denZ, etapaLabel, predDny, souhrnKlientu, type DluhAkce } from '../klienti';

import { api } from './api';
import { DebtList } from './Debts';
import { EtapaRow, EtapyBoard } from './Etapy';
import { Icon } from './icons';
import { navigate } from './router';
import { refresh, useResource } from './store';
import { TASKS_KEY, TASKS_PATH, TaskRow } from './Today';
import type { BoardClient, BoardResponse, ClientFlag, ClientResponse, Signal, TasksResponse, TickedItem, TimelineItem } from './types';
import { Empty, Initials, Markdown, PeriodStepper, PushedBar, Section, Sheet, Skeleton, TabScreen, plural, timeOf, toast } from './ui';
import { land, nameOf, takeOff } from '../components/beyond/motion/flight';
import TabSlide from '../components/beyond/motion/TabSlide';
import { PixelState, ProgramBar, severityKind } from '../components/beyond/bits/PixelMarks';
import { CountLine } from '../components/beyond/bits/PixelNumber';

const BOARD_KEY = 'klienti';
const BOARD_PATH = '/api/beyond/velin/board';

const clientPath = (slug: string) => `/api/beyond/velin/client/${encodeURIComponent(slug)}`;

function reload(slug: string): void {
  void refresh(`klient.${slug}`, clientPath(slug));
  void refresh(BOARD_KEY, BOARD_PATH);
  void refresh(TASKS_KEY, TASKS_PATH);
}

/** Odkliknutí dluhu. Chybu ukáže seznam sám. */
const saveDebt = (slug: string) => async (text: string, akce: DluhAkce) => {
  await api(`${clientPath(slug)}/slib`, { method: 'POST', body: { text, akce } });
  reload(slug);
};

function weekLine(client: Pick<BoardClient, 'programWeek' | 'totalWeeks' | 'stav'>, beforeStart?: boolean): string | null {
  if (beforeStart) return 'Před startem';
  if (client.programWeek === null) return client.stav;
  return client.totalWeeks ? `Týden ${client.programWeek} z ${client.totalWeeks}` : `Týden ${client.programWeek}`;
}

function ClientRow({ client, onDebts }: { client: BoardClient; onDebts?: () => void }) {
  const next = client.nextCall?.startIso;
  const hasDebts = client.openOurs + client.openTheirs > 0;
  return (
    <div className="m-row m-client">
      <button type="button" className="m-client-main" onClick={(event) => {
          takeOff(client.slug, client.name, event.currentTarget);
          navigate(`/m/klient/${encodeURIComponent(client.slug)}`);
        }}>
        <Initials name={client.name} data-fly="face" />
        <span className="m-link-text">
          <span className="m-row-title" title={client.name}>
            <span data-fly="name">{client.name}</span>
          </span>
          <span className="m-row-sub">
            {[weekLine(client, client.beforeStart), etapaLabel(client.etapa)].filter(Boolean).join(' · ')}
          </span>
          {client.beforeStart ? null : <ProgramBar week={client.programWeek} total={client.totalWeeks} />}
          {client.isActive ? (
            <>
              <span className="m-row-sub">
                {client.lastCallIso ? `Poslední call ${predDny(client.lastCallIso)}` : 'Zatím žádný call'}
              </span>
              <span className={`m-row-sub${next ? '' : ' is-over'}`}>
                {next
                  ? `Další ${new Date(next).toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric' })} v ${timeOf(next)}`
                  : 'Další call nedomluveno'}
              </span>
            </>
          ) : null}
        </span>
      </button>
      {onDebts && hasDebts ? (
        <button
          type="button"
          className="m-debts"
          aria-label={`Dluhy, ${client.name}: dlužíme ${client.openOurs}, dluží ${client.openTheirs}`}
          onClick={onDebts}
        >
          <span className={client.openOurs ? 'is-over' : undefined}>
            Dlužíme <b>{client.openOurs}</b>
          </span>
          <span>
            Dluží <b>{client.openTheirs}</b>
          </span>
        </button>
      ) : null}
    </div>
  );
}

/** Dluhy klienta rovnou ze seznamu, obě strany v jednom listu. */
function DebtsSheet({ client, onClose }: { client: BoardClient; onClose: () => void }) {
  const [side, setSide] = useState<PromiseSide>(client.openOurs ? 'ours' : 'theirs');
  return (
    <Sheet title={client.name} onClose={onClose}>
      <div className="m-debts-sheet">
        <div className="m-scope m-scope-2">
          <SegmentedControl
            aria-label="Kdo dluží"
            value={side}
            onValueChange={(value) => setSide(value as PromiseSide)}
            items={[
              { value: 'ours', label: `Dlužíme (${client.openOurs})` },
              { value: 'theirs', label: `Dluží (${client.openTheirs})` },
            ]}
          />
        </div>
        <DebtList key={side} sliby={client.sliby} side={side} save={saveDebt(client.slug)} />
      </div>
    </Sheet>
  );
}

export function ClientsScreen() {
  const { data, error } = useResource<BoardResponse>(BOARD_KEY, BOARD_PATH);
  const [query, setQuery] = useState('');
  const [showDone, setShowDone] = useState(false);
  const [debts, setDebts] = useState<string | null>(null);

  const groups = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('cs');
    const list = (data?.clients || []).filter((c) => !needle || c.name.toLocaleLowerCase('cs').includes(needle));
    const active = list.filter((c) => c.isActive).sort(byStav);
    const inState = (key: string) => active.filter((c) => (c.stavKlienta?.key ?? 'pracuje') === key);
    return {
      attention: inState('pozornost'),
      working: inState('pracuje'),
      great: inState('skvely'),
      done: list.filter((c) => !c.isActive).sort((a, b) => a.name.localeCompare(b.name, 'cs')),
    };
  }, [data, query]);

  const nothing = data && !groups.attention.length && !groups.working.length && !groups.great.length && !groups.done.length;
  const inDebts = data?.clients.find((c) => c.slug === debts);
  const section = (title: string, list: BoardClient[]) =>
    list.length ? (
      <Section title={title}>
        {list.map((client) => (
          <ClientRow key={client.slug} client={client} onDebts={client.sliby ? () => setDebts(client.slug) : undefined} />
        ))}
      </Section>
    ) : null;

  return (
    <TabScreen
      title="Klienti"
      subtitle={data?.clients.length ? <span className="m-lead"><CountLine text={souhrnKlientu(data.clients)} height={10} /></span> : undefined}
      onRefresh={() => Promise.all([refresh(BOARD_KEY, BOARD_PATH), refresh(TASKS_KEY, TASKS_PATH)])}
    >
      <div className="m-search">
        <SearchField aria-label="Hledat klienta" placeholder="Hledat" value={query} onValueChange={setQuery} />
      </div>
      {data?.waOdKdy ? (
        <p className="m-warn" role="status">
          {`WhatsApp se nestahuje${
            data.waOdKdy === 'nikdy' ? '' : ` od ${denZ(data.waOdKdy).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric' })}`
          }, ticho v chatu se proto teď do stavu nepočítá`}
        </p>
      ) : null}
      {!data && !error ? <Skeleton kind="clients" rows={6} /> : null}
      {!data && error ? <Empty title="Klienti se nenačetli">{error}</Empty> : null}
      {nothing ? <Empty nap={!query} title="Nikdo nenalezen">{query ? 'Zkus jiné jméno' : 'Zatím tu nejsou žádní klienti'}</Empty> : null}
      {section('Pozornost', groups.attention)}
      {section('Pracují', groups.working)}
      {section('Skvělí', groups.great)}
      {groups.done.length ? (
        <button type="button" className="m-disclosure" onClick={() => setShowDone((v) => !v)}>
          {showDone ? 'Skrýt vypnuté' : `Vypnutí (${groups.done.length})`}
        </button>
      ) : null}
      {showDone && groups.done.length ? (
        <Section>
          {groups.done.map((client) => (
            <ClientRow key={client.slug} client={client} />
          ))}
        </Section>
      ) : null}
      {inDebts ? <DebtsSheet client={inDebts} onClose={() => setDebts(null)} /> : null}
    </TabScreen>
  );
}

const KIND_LABEL: Record<TimelineItem['kind'], string> = {
  call: 'Hovor',
  whatsapp: 'WhatsApp',
  fathom: 'Záznam',
  booked: 'Naplánováno',
};

function SignalRow({ signal, onOpen }: { signal: Signal; onOpen: () => void }) {
  return (
    <button type="button" className="m-row m-signal" onClick={onOpen}>
      <PixelState className="m-sev" kind={severityKind(signal.severity)} />
      <span className="m-link-text">
        <span className="m-row-title">{signal.title}</span>
        {signal.detail ? <span className="m-row-sub">{signal.detail}</span> : null}
      </span>
      <Icon name="right" size={16} />
    </button>
  );
}

/** Co se s klientem dá udělat. Po každé akci se detail i seznam klientů načtou znovu. */
function useClientActions(slug: string) {
  const [busy, setBusy] = useState(false);

  const act = async (suffix: string, body: unknown, done?: string): Promise<boolean> => {
    setBusy(true);
    try {
      await api(`${clientPath(slug)}/${suffix}`, { method: 'POST', body });
      reload(slug);
      if (done) toast(done);
      return true;
    } catch (err) {
      toast((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  return {
    busy,
    decide: (type: string, action: 'vyreseno' | 'odlozit' | 'vratit', done: string) =>
      act(`signal/${encodeURIComponent(type)}`, { action }, done),
    closePromise: (text: string) => act('slib', { text }, 'Odškrtnuto'),
    moveFlag: (title: string, action: 'uzavrit' | 'trva') =>
      act('vlajka', { title, action }, action === 'uzavrit' ? 'Vlajka uzavřená' : 'Potvrzeno, že trvá'),
    setEtapa: (etapa: string | null) => act('etapa', { etapa }, 'Etapa uložená'),
    takeBack: (id: string) => act(`odskrtnuto/${encodeURIComponent(id)}/vratit`, {}, 'Vráceno mezi otevřené'),
  };
}

type Actions = ReturnType<typeof useClientActions>;

function SignalSheet({
  signal,
  slug,
  actions,
  onClose,
}: {
  signal: Signal;
  slug: string;
  actions: Actions;
  onClose: () => void;
}) {
  const { busy } = actions;
  const decide = async (action: 'vyreseno' | 'odlozit' | 'vratit', done: string) => {
    if (await actions.decide(signal.type, action, done)) onClose();
  };
  const startChat = () => {
    onClose();
    navigate(`/m/chat/new?k=${encodeURIComponent(slug)}&t=${encodeURIComponent(signal.akce?.prompt || '')}`);
  };

  return (
    <Sheet title={signal.title} onClose={onClose}>
      <div className="m-signal-sheet">
        {signal.detail ? <p className="m-signal-detail">{signal.detail}</p> : null}
        {signal.meaning ? <p className="m-signal-meaning">{signal.meaning}</p> : null}

        {signal.items?.length ? (
          <ul className="m-signal-items">
            {signal.items.map((item) => (
              <li key={item.text}>
                <span>{item.text}</span>
                <Button disabled={busy} onClick={() => void actions.closePromise(item.text)}>
                  Hotovo
                </Button>
              </li>
            ))}
          </ul>
        ) : null}

        {signal.vlajky?.length ? (
          <ul className="m-signal-items">
            {signal.vlajky.map((title) => (
              <li key={title}>
                <span>{title}</span>
                <span className="m-signal-pair">
                  <Button disabled={busy} onClick={() => void actions.moveFlag(title, 'trva')}>
                    Trvá
                  </Button>
                  <Button disabled={busy} onClick={() => void actions.moveFlag(title, 'uzavrit')}>
                    Uzavřít
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        ) : null}

        {signal.actor === 'agent' ? (
          <p className="m-signal-note">Tohle si brain řeší sám, nemusíš nic dělat</p>
        ) : signal.schovano ? (
          <>
            <p className="m-signal-note">
              {signal.schovano.stav === 'odlozeno' && signal.schovano.until
                ? `Vrátí se ${new Date(signal.schovano.until).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric' })}`
                : 'Označené jako vyřešené. Vrátí se, až se objeví něco nového'}
            </p>
            <div className="m-signal-actions">
              <Button disabled={busy} onClick={() => void decide('vratit', 'Zpátky na seznamu')}>
                Vrátit na seznam
              </Button>
            </div>
          </>
        ) : (
          <div className="m-signal-actions">
            {signal.akce ? (
              <Button variant="filled" disabled={busy} onClick={startChat}>
                {signal.akce.label}
              </Button>
            ) : null}
            <Button disabled={busy} onClick={() => void decide('vyreseno', 'Vyřešeno')}>
              Vyřešeno
            </Button>
            <Button disabled={busy} onClick={() => void decide('odlozit', 'Připomenu za týden')}>
              Připomenout za týden
            </Button>
          </div>
        )}
      </div>
    </Sheet>
  );
}

const KEY_LABEL: Record<string, string> = { sledujici: 'Sledující', trzby: 'Tržby', cally: 'Cally', poptavky: 'Poptávky' };

const humanKey = (key: string): string =>
  KEY_LABEL[key] ?? key.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toLocaleUpperCase('cs'));

type Tab = 'prehled' | 'etapy' | 'sliby' | 'mereni' | 'vlajky';
/** Náhled vlajky na jeden řádek: bez stavu, ten je v detailu, a bez značek markdownu. */
const glance = (body: string) => body.replace(/^\*\*Stav:\*\*.*$/m, '').replace(/^\s*[-#>]+\s+/gm, '').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();

const TABS: Tab[] = ['prehled', 'etapy', 'sliby', 'mereni', 'vlajky'];

export function ClientDetailScreen({ slug }: { slug: string }) {
  const { data, error } = useResource<ClientResponse>(`klient.${slug}`, clientPath(slug));
  const board = useResource<BoardResponse>(BOARD_KEY, BOARD_PATH);
  const tasks = useResource<TasksResponse>(TASKS_KEY, TASKS_PATH);
  const [tab, setTab] = useState<Tab>('prehled');
  const actions = useClientActions(slug);
  const [openSignal, setOpenSignal] = useState<string | null>(null);
  const [weekOffset, setWeekOffset] = useState(0);
  const [openFlag, setOpenFlag] = useState<ClientFlag | null>(null);
  const [openItem, setOpenItem] = useState<TimelineItem | null>(null);
  const [openTicked, setOpenTicked] = useState<TickedItem | null>(null);
  const [showHidden, setShowHidden] = useState(false);

  const client = data?.client;
  const fallbackName = tasks.data?.clients.find((c) => c.slug === slug)?.name;
  const [clickedName] = useState(() => nameOf(slug));
  const title = client?.name || fallbackName || clickedName || 'Klient';
  const head = useRef<HTMLElement>(null);
  useLayoutEffect(() => land(slug, head.current), [slug]);
  const open = (tasks.data?.tasks || []).filter((t) => t.client?.slug === slug && t.state !== 'done');
  const flags = client?.flags.filter((f) => f.open) || [];
  const measurements = client?.measurements || [];
  // Server je řadí od nejnovějšího.
  const week = measurements[weekOffset];
  const metrics = client?.spine.length ? client.spine : Object.keys(week?.values || {});
  const card = board.data?.clients.find((c) => c.slug === slug);
  const nextCall = card?.nextCall ?? data?.calls[0] ?? null;
  const sliby = client?.promises;
  const headLine = client
    ? [
        weekLine(client, card?.beforeStart),
        client.daysToEnd === null
          ? null
          : `${client.daysToEnd < 0 ? 'po termínu' : 'zbývá'} ${Math.abs(client.daysToEnd)} ${plural(Math.abs(client.daysToEnd), 'den', 'dny', 'dní')}`,
        client.priceCzk ? `${client.priceCzk.toLocaleString('cs-CZ')} Kč` : null,
        client.hladina,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';
  const signals = data?.signals || [];
  const hidden = data?.hidden || [];
  const forPeople = signals.filter((signal) => signal.actor !== 'agent');
  const forBrain = signals.filter((signal) => signal.actor === 'agent');
  // Otevřená položka se bere z čerstvých dat, odškrtnutý slib z ní hned zmizí.
  const shownSignal = [...signals, ...hidden].find((signal) => signal.type === openSignal) || null;

  return (
    <>
      <PushedBar title={title} />
      <div className="m-scroll m-client-detail">
        <header className="m-client-head" ref={head}>
          <Initials name={title} size={72} data-land="face" />
          <h1 title={title}><span data-land="name">{title}</span></h1>
          {headLine ? <p>{headLine}</p> : null}
          {client && !card?.beforeStart ? (
            <ProgramBar week={client.programWeek} total={client.totalWeeks} per={(client.totalWeeks || 0) > 14 ? 1 : 3} />
          ) : null}
          <div className="m-client-actions">
            <button
              type="button"
              className="m-action"
              onClick={() => navigate(`/m/chat/new?k=${encodeURIComponent(slug)}`)}
            >
              <Icon name="chat" size={22} />
              <span>Chat</span>
            </button>
            {nextCall?.meetingUrl ? (
              <a className="m-action" href={nextCall.meetingUrl} target="_blank" rel="noreferrer">
                <Icon name="video" size={22} />
                <span>Hovor</span>
              </a>
            ) : null}
            {client?.notionUrl ? (
              <a className="m-action" href={client.notionUrl} target="_blank" rel="noreferrer">
                <Icon name="link" size={22} />
                <span>Notion</span>
              </a>
            ) : null}
          </div>
        </header>

        {!data && !error ? <Skeleton /> : null}
        {!data && error ? <Empty title="Klient se nenačetl">{error}</Empty> : null}

        {data ? (
          <>
            <div className="m-scope m-scope-5">
              <SegmentedControl
                aria-label="Část detailu"
                value={tab}
                onValueChange={(value) => setTab(value as Tab)}
                items={[
                  { value: 'prehled', label: 'Přehled' },
                  { value: 'etapy', label: 'Etapy' },
                  { value: 'sliby', label: 'Sliby' },
                  { value: 'mereni', label: 'Měření' },
                  { value: 'vlajky', label: 'Vlajky' },
                ]}
              />
            </div>

            <TabSlide at={tab} place={TABS.indexOf(tab)}>
            {tab === 'prehled' ? (
              <>
                {forPeople.length ? (
                  <Section title="Co hlídat">
                    {forPeople.map((signal) => (
                      <SignalRow key={signal.type} signal={signal} onOpen={() => setOpenSignal(signal.type)} />
                    ))}
                  </Section>
                ) : null}

                {data?.ticked?.length ? (
                  <Section title="Brain odškrtl">
                    {data.ticked.map((item) => (
                      <button type="button" className="m-row m-row-main" key={item.id} onClick={() => setOpenTicked(item)}>
                        <span className="m-row-title">{item.text}</span>
                        <span className="m-row-sub">{item.zdroj}</span>
                      </button>
                    ))}
                  </Section>
                ) : null}

                {nextCall ? (
                  <Section title="Další hovor">
                    <div className="m-row m-row-main">
                      <span className="m-row-title">{nextCall.title}</span>
                      <span className="m-row-sub">
                        {new Date(nextCall.startIso).toLocaleDateString('cs-CZ', { weekday: 'long', day: 'numeric', month: 'long' })}
                        {`, ${timeOf(nextCall.startIso)}`}
                      </span>
                    </div>
                  </Section>
                ) : null}

                {open.length ? (
                  <Section title="Otevřené úkoly">
                    {open.map((task) => (
                      <TaskRow key={task.id} task={task} />
                    ))}
                  </Section>
                ) : null}

                {data.timeline.length ? (
                  <Section title="Historie">
                    {data.timeline.map((item) => (
                      <button
                        type="button"
                        className="m-row m-row-main"
                        key={`${item.kind}-${item.dateIso}-${item.title}`}
                        onClick={() => (item.body ? setOpenItem(item) : undefined)}
                      >
                        <span className="m-row-sub">
                          {KIND_LABEL[item.kind]},{' '}
                          {new Date(item.dateIso).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' })}
                        </span>
                        <span className="m-row-title">{item.title}</span>
                        {item.excerpt ? <span className="m-timeline-excerpt">{item.excerpt}</span> : null}
                      </button>
                    ))}
                  </Section>
                ) : (
                  <Empty nap title="Zatím nic">Hovory a zprávy se objeví tady</Empty>
                )}

                {forBrain.length ? (
                  <Section title="Řeší brain">
                    {forBrain.map((signal) => (
                      <SignalRow key={signal.type} signal={signal} onOpen={() => setOpenSignal(signal.type)} />
                    ))}
                  </Section>
                ) : null}

                {hidden.length ? (
                  <button type="button" className="m-disclosure" onClick={() => setShowHidden((v) => !v)}>
                    {showHidden ? 'Skrýt schované' : `Schované (${hidden.length})`}
                  </button>
                ) : null}
                {showHidden && hidden.length ? (
                  <Section>
                    {hidden.map((signal) => (
                      <SignalRow key={signal.type} signal={signal} onOpen={() => setOpenSignal(signal.type)} />
                    ))}
                  </Section>
                ) : null}
              </>
            ) : null}

            {tab === 'etapy' && client ? (
              <>
                <EtapaRow value={client.etapa ?? null} onPick={(etapa) => void actions.setEtapa(etapa)} />
                {client.etapa ? <EtapyBoard key={client.etapa} slug={slug} current={client.etapa} /> : null}
              </>
            ) : null}

            {tab === 'sliby' && sliby ? (
              client?.has.actionItems ? (
                <>
                  <DebtList title="Dlužíme" sliby={sliby} side="ours" save={saveDebt(slug)} />
                  <DebtList title="Dluží" sliby={sliby} side="theirs" save={saveDebt(slug)} />
                </>
              ) : (
                <Empty title="O slibech nevíme nic">Klient zatím nemá soubor s úkoly z hovorů</Empty>
              )
            ) : null}

            {tab === 'mereni' ? (
              week ? (
                <>
                  <PeriodStepper
                    label={week.range ? `${week.isoWeek}, ${week.range}` : week.isoWeek}
                    offset={weekOffset}
                    count={measurements.length}
                    onChange={setWeekOffset}
                  />
                  <Section>
                    {metrics.map((key) => (
                      <div className="m-row m-row-setting" key={key}>
                        <span className="m-row-title">{humanKey(key)}</span>
                        <span className="m-kpi-value">{week.values[key]?.toLocaleString('cs-CZ') ?? 'Chybí'}</span>
                      </div>
                    ))}
                  </Section>
                </>
              ) : (
                <Empty title="Žádná měření" />
              )
            ) : null}

            {tab === 'vlajky' ? (
              flags.length ? (
                <Section>
                  {flags.map((flag) => (
                    <button type="button" className="m-row m-signal" key={flag.title} onClick={() => setOpenFlag(flag)}>
                      <PixelState className="m-sev" kind={severityKind(flag.severity)} />
                      <span className="m-link-text">
                        <span className="m-row-title">{flag.title}</span>
                        {flag.body ? <span className="m-row-sub">{glance(flag.body)}</span> : null}
                      </span>
                      <Icon name="right" size={16} />
                    </button>
                  ))}
                </Section>
              ) : (
                <Empty nap title="Žádné vlajky" />
              )
            ) : null}
            </TabSlide>
          </>
        ) : null}
      </div>

      {shownSignal ? (
        <SignalSheet signal={shownSignal} slug={slug} actions={actions} onClose={() => setOpenSignal(null)} />
      ) : null}

      {openFlag ? (
        <Sheet title={openFlag.title} onClose={() => setOpenFlag(null)}>
          <div className="m-signal-sheet">
            {openFlag.body ? <Markdown text={openFlag.body} /> : null}
            <div className="m-signal-actions">
              <Button
                variant="filled"
                disabled={actions.busy}
                onClick={() => void actions.moveFlag(openFlag.title, 'uzavrit').then((ok) => ok && setOpenFlag(null))}
              >
                Uzavřít
              </Button>
              <Button
                disabled={actions.busy}
                onClick={() => void actions.moveFlag(openFlag.title, 'trva').then((ok) => ok && setOpenFlag(null))}
              >
                Pořád trvá
              </Button>
            </div>
          </div>
        </Sheet>
      ) : null}

      {openItem?.body ? (
        <Sheet title={openItem.title} onClose={() => setOpenItem(null)}>
          <div className="m-signal-sheet">
            <Markdown text={openItem.body} />
          </div>
        </Sheet>
      ) : null}

      {openTicked ? (
        <Sheet title="Brain odškrtl" onClose={() => setOpenTicked(null)}>
          <div className="m-signal-sheet">
            <p className="m-signal-detail">{openTicked.text}</p>
            <p className="m-signal-meaning">
              {openTicked.zdroj}: {openTicked.dukaz}
            </p>
            <div className="m-signal-actions">
              <Button
                disabled={actions.busy}
                onClick={() => void actions.takeBack(openTicked.id).then((ok) => ok && setOpenTicked(null))}
              >
                Není hotové, vrátit
              </Button>
            </div>
          </div>
        </Sheet>
      ) : null}
    </>
  );
}
