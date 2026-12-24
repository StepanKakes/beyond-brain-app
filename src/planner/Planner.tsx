import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type DragEvent,
  type ReactNode,
} from 'react';

import PixelField, { Px } from '../components/beyond/bits/PixelField';
import { Icon } from '../mobile/icons';

import GlideSelect from '../components/beyond/bits/GlideSelect';
import { InstagramPublikace, NovyReel, dotyk } from './Instagram';
import {
  FAZE,
  IG_PATH,
  NEEDS_DATE,
  PLANNER_PATH,
  SLOUPCE,
  STAV_TONE,
  casLabel,
  dalsiFaze,
  denLabel,
  fazeKarty,
  isUrl,
  kdyLabel,
  kdyPopis,
  monthGrid,
  monthLabel,
  platformLabel,
  sloupecKarty,
  sortCards,
  stavProFazi,
  todayIso,
  zmenaPlatformy,
  zmenaProSloupec,
  type IgPost,
  type PlannerCard,
  type PlannerOptions,
  type PlannerResponse,
  type Request,
  type Sloupec,
} from './model';
import './planner.css';
import BusyLabel from '../components/beyond/motion/BusyLabel';
import TabSlide from '../components/beyond/motion/TabSlide';

/**
 * Content planner. Jedna komponenta pro web i mobil, ať se obojí chová stejně:
 * stejné pohledy, stejná karta, stejná slova. Liší se jen to, co musí: na webu
 * jde karty tahat myší a detail je panel, na telefonu je detail spodní list
 * a board se srovná pod sebe.
 */

const ScriptEditor = lazy(() => import('./ScriptEditor'));

export type PanelProps = {
  title?: string;
  onClose: () => void;
  /** Panel jde roztáhnout na celou obrazovku (na telefonu se to ignoruje). */
  expandable?: boolean;
  children: ReactNode;
};

type View = 'board' | 'kalendar' | 'navrhy';
type Draft = { stav?: string; datum?: string; platforma?: string };
type IgMap = Record<string, IgPost>;

const CACHE_KEY = 'bb.planner';
const WEEKDAYS = ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'];
/** Vydaných přibývá pořád, na boardu stačí posledních pár. */
const VYDANO_NA_BOARDU = 6;

function readCached(): PlannerResponse | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? (JSON.parse(raw) as PlannerResponse) : null;
  } catch {
    return null;
  }
}

function writeCached(value: PlannerResponse): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(value));
  } catch {
    /* cache je jen zrychlení */
  }
}

/** Než dorazí karty: skutečné sloupce s názvy, místo karet čtverečky. */
function PlannerWaiting() {
  return (
    <PixelField className="pl-board" label="Načítám planner">
      {SLOUPCE.map((sloupec, column) => (
        <section key={sloupec.key} className="pl-col">
          <header className="pl-col-head">
            <Dot tone={sloupec.tone} />
            <span className="pl-col-name">{sloupec.label}</span>
          </header>
          <div className="pl-col-cards">
            {Array.from({ length: [3, 2, 3, 1, 2, 1, 3][column % 7] }, (_, i) => (
              <div key={i} className="pl-card pl-card-wait">
                <Px w="88%" />
                <Px w={`${[52, 70, 38][(i + column) % 3]}%`} />
                <Px w={47} h={5} />
              </div>
            ))}
          </div>
        </section>
      ))}
    </PixelField>
  );
}

function Dot({ tone }: { tone: string }) {
  return <span className={`pl-dot pl-tone-${tone}`} aria-hidden="true" />;
}

const toneKarty = (stav: string) => STAV_TONE[stav] || 'gray';

function Who({ names }: { names: string[] }) {
  if (!names.length) return null;
  return (
    <span className="pl-who" title={names.join(', ')}>
      {names.map((name) => (
        <span key={name} className="pl-who-face">
          {name[0]}
        </span>
      ))}
    </span>
  );
}

/** Jedna řádka o Instagramu na kartě: kdy vyjde, nebo že vyšlo či ne. */
function IgRadek({ post }: { post: IgPost | undefined }) {
  if (!post || post.stav === 'zruseno') return null;
  if (post.stav === 'publikovano') {
    return (
      <span className="pl-ig-line is-done">
        <Icon name="check" size={13} />
        Vyšlo na IG
      </span>
    );
  }
  if (post.stav === 'chyba') {
    return (
      <span className="pl-ig-line is-bad">
        <Icon name="alert" size={13} />
        Nevyšlo na IG
      </span>
    );
  }
  return (
    <span className="pl-ig-line is-wait">
      <Icon name="clock" size={13} />
      IG {kdyLabel(post.naplanovano_na)} {casLabel(post.naplanovano_na)} CZ
    </span>
  );
}

function CardTile({
  card,
  ig,
  draggable,
  onOpen,
  onDragStart,
}: {
  card: PlannerCard;
  ig?: IgPost;
  draggable: boolean;
  onOpen: () => void;
  onDragStart: (event: DragEvent) => void;
}) {
  const youtube = card.platforma === 'Youtube';
  return (
    <button type="button" className="pl-card" draggable={draggable} onDragStart={onDragStart} onClick={onOpen}>
      {card.stav === 'Opravit' ? <span className="pl-flag">Opravit</span> : null}
      <span className="pl-card-title">{card.nazev}</span>
      <IgRadek post={ig} />
      <span className="pl-card-meta">
        <span className="pl-card-tags">
          {card.platforma ? (
            <span className={`pl-tag${youtube ? ' is-yt' : ''}`}>
              <Icon name={youtube ? 'film' : 'video'} size={12} />
              {platformLabel(card.platforma)}
            </span>
          ) : null}
          {card.datum && !ig ? (
            <span className={`pl-tag${card.datum < todayIso() && card.stav !== 'Vydáno' ? ' is-late' : ''}`}>
              <Icon name="calendar" size={12} />
              {kdyLabel(card.datum)}
            </span>
          ) : null}
        </span>
        <Who names={card.kdo} />
      </span>
    </button>
  );
}

function SelectField({
  label,
  value,
  options,
  format = (option: string) => option,
  onChange,
}: {
  label: string;
  value: string | null;
  options: string[];
  format?: (option: string) => string;
  onChange: (value: string | null) => void;
}) {
  // Na dotyku je systémové kolečko pohodlnější, na počítači má výběr vzhled appky.
  if (!dotyk()) {
    return (
      <div className="pl-field">
        <span className="pl-field-label">{label}</span>
        <GlideSelect
          className="bb-gs pl-gs"
          ariaLabel={label}
          menuWidth={200}
          value={value || ''}
          options={[{ value: '', label: 'Nevybráno' }, ...options.map((option) => ({ value: option, label: format(option) }))]}
          onChange={(next) => onChange(next || null)}
        />
      </div>
    );
  }
  return (
    <label className="pl-field">
      <span className="pl-field-label">{label}</span>
      <span className="pl-select">
        <select className={`pl-field-input${value ? '' : ' is-empty'}`} value={value || ''} onChange={(event) => onChange(event.target.value || null)}>
          <option value="">Nevybráno</option>
          {options.map((option) => (
            <option key={option} value={option}>
              {format(option)}
            </option>
          ))}
        </select>
        <Icon name="down" size={14} />
      </span>
    </label>
  );
}

/** Textové pole, které ukládá po odchodu, ať se server neptá při každém písmenu. */
function TextField({
  label,
  value,
  placeholder,
  onSave,
}: {
  label: string;
  value: string | null;
  placeholder: string;
  onSave: (value: string | null) => void;
}) {
  const [draft, setDraft] = useState(value || '');
  useEffect(() => setDraft(value || ''), [value]);
  return (
    <label className="pl-field">
      <span className="pl-field-label">{label}</span>
      <span className="pl-field-with-link">
        <input
          className="pl-field-input"
          value={draft}
          placeholder={placeholder}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            if (draft.trim() !== (value || '')) onSave(draft.trim() || null);
          }}
        />
        {isUrl(value) ? (
          <a className="pl-link" href={value as string} target="_blank" rel="noreferrer">
            Otevřít
          </a>
        ) : null}
      </span>
    </label>
  );
}

/**
 * Datum s českým popiskem. Prohlížeč by v poli ukázal svůj formát (často
 * americký), takže se nativní výběr schová pod čitelný text a otevře se klikem.
 */
function DateField({ label, value, onChange }: { label: string; value: string | null; onChange: (value: string | null) => void }) {
  return (
    <div className="pl-field">
      <span className="pl-field-label">{label}</span>
      <span className="pl-date">
        <span className={`pl-date-text${value ? '' : ' is-empty'}`}>
          <Icon name="calendar" size={15} />
          {value ? denLabel(value) : 'Bez data'}
        </span>
        <input type="date" aria-label={label} value={value || ''} onChange={(event) => onChange(event.target.value || null)} />
        {value ? (
          <button type="button" className="pl-textbtn" onClick={() => onChange(null)}>
            Zrušit datum
          </button>
        ) : null}
      </span>
    </div>
  );
}

/** Cesta karty. Klik na fázi ji tam pošle, ať jde i zpátky. */
function Stepper({ card, onStav }: { card: PlannerCard; onStav: (stav: string) => void }) {
  const current = fazeKarty(card.stav);
  const at = FAZE.findIndex((f) => f.key === current);
  const next = dalsiFaze(current);
  const opravit = card.stav === 'Opravit';
  return (
    <div className="pl-stepper">
      <ol className="pl-steps">
        {FAZE.map((faze, i) => {
          const state = i < at ? 'is-past' : i === at ? 'is-now' : '';
          return (
            <li key={faze.key} className={`pl-step ${state}${i === at && opravit ? ' is-bad' : ''}`}>
              <button type="button" aria-current={i === at ? 'step' : undefined} onClick={() => {
                  // Klik na fázi, kde karta už je, by nápad bez platformy přehodil do Reels.
                  if (i !== at || opravit) onStav(stavProFazi(faze.key, card));
                }}>
                <span className="pl-step-mark">{i < at ? <Icon name="check" size={12} /> : null}</span>
                <span className="pl-step-label">{i === at && opravit ? 'Opravit' : faze.label}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <div className="pl-stepper-actions">
        {next ? (
          <button type="button" className="pl-btn is-primary" onClick={() => onStav(stavProFazi(next, card))}>
            Posunout na {FAZE.find((f) => f.key === next)?.label}
          </button>
        ) : null}
        {current === 'review' && !opravit ? (
          <button type="button" className="pl-btn" onClick={() => onStav('Opravit')}>
            Vrátit k opravě
          </button>
        ) : null}
        {opravit ? (
          <button type="button" className="pl-btn" onClick={() => onStav('Review')}>
            Opraveno, znovu na review
          </button>
        ) : null}
      </div>
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="pl-section">
      <header className="pl-section-head">
        <h3>{title}</h3>
        {hint ? <p>{hint}</p> : null}
      </header>
      {children}
    </section>
  );
}

function CardDetail({
  card,
  options,
  request,
  ig,
  igError,
  onIg,
  onPatch,
  onDelete,
}: {
  card: PlannerCard;
  options: PlannerOptions;
  request: Request;
  ig: IgPost | null;
  igError: string | null;
  onIg: (post: IgPost | null) => void;
  onPatch: (patch: Partial<PlannerCard>) => void;
  onDelete: () => void;
}) {
  const [title, setTitle] = useState(card.nazev);
  const titleRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = titleRef.current;
    if (!el) return undefined;
    const fit = () => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    // Přepnutí na celou obrazovku změní šířku, a tím i počet řádků.
    let width = el.clientWidth;
    const watch = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [title]);

  const youtube = card.platforma === 'Youtube';

  return (
    <div className="pl-detail">
      <textarea
        ref={titleRef}
        className="pl-detail-title"
        aria-label="Název"
        rows={1}
        value={title}
        onChange={(event) => setTitle(event.target.value.replace(/\n/g, ' '))}
        onBlur={() => {
          const clean = title.trim();
          if (!clean) setTitle(card.nazev);
          else if (clean !== card.nazev) onPatch({ nazev: clean });
        }}
      />

      <Stepper card={card} onStav={(stav) => onPatch({ stav })} />

      <div className="pl-detail-side">
      <Section title="Vydání" hint={youtube ? undefined : 'Hotový střih nahraj sem, Beo ho v daný čas vydá na Instagram'}>
        <div className="pl-fields">
          <DateField label="Den vydání" value={card.datum} onChange={(datum) => onPatch({ datum })} />
          <label className="pl-field">
            <span className="pl-field-label">Platforma</span>
            <span className="pl-seg" role="radiogroup" aria-label="Platforma">
              {options.platforma.map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={card.platforma === value}
                  className={card.platforma === value ? 'is-on' : ''}
                  onClick={() => onPatch(zmenaPlatformy(value, card))}
                >
                  {platformLabel(value)}
                </button>
              ))}
            </span>
          </label>
        </div>
        {!youtube ? <InstagramPublikace card={card} request={request} post={ig} error={igError} onPost={onIg} /> : null}
      </Section>

      <Section title="Zadání">
        <div className="pl-fields">
          <SelectField label="Formát" value={card.format} options={options.format} onChange={(format) => onPatch({ format })} />
          <SelectField label="Cíl" value={card.cil} options={options.cil} onChange={(cil) => onPatch({ cil })} />
          <SelectField label="CTA" value={card.cta} options={options.cta} onChange={(cta) => onPatch({ cta })} />
          <SelectField label="Styl střihu" value={card.styl} options={options.styl} onChange={(styl) => onPatch({ styl })} />
          <div className="pl-field">
            <span className="pl-field-label">Kdo dělá</span>
            <span className="pl-people">
              {options.kdo.map((name) => {
                const on = card.kdo.includes(name);
                return (
                  <button
                    key={name}
                    type="button"
                    className={`pl-chip${on ? ' is-on' : ''}`}
                    aria-pressed={on}
                    onClick={() => onPatch({ kdo: on ? card.kdo.filter((n) => n !== name) : [...card.kdo, name] })}
                  >
                    {name}
                  </button>
                );
              })}
            </span>
          </div>
          <TextField label="Místo" value={card.misto} placeholder="Kde se to točí" onSave={(misto) => onPatch({ misto })} />
        </div>
      </Section>

      <Section title="Podklady">
        <div className="pl-fields">
          <TextField label="Review link" value={card.reviewLink} placeholder="Odkaz na střih ke kontrole" onSave={(reviewLink) => onPatch({ reviewLink })} />
          <TextField label="Surové klipy" value={card.soubor} placeholder="Např. C1577.MP4" onSave={(soubor) => onPatch({ soubor })} />
        </div>
      </Section>

      </div>

      <section className="pl-section pl-detail-script">
        <header className="pl-section-head">
          <h3>Skript a poznámky</h3>
        </header>
        <Suspense fallback={<div className="pl-script-plain">{card.text}</div>}>
          <ScriptEditor text={card.text} placeholder="Stavba, skript, poznámky pro střih" onSave={(text) => onPatch({ text })} />
        </Suspense>
      </section>

      <div className="pl-detail-foot">
        {card.notionUrl ? (
          <a className="pl-link" href={card.notionUrl} target="_blank" rel="noreferrer">
            Původní stránka v Notionu
          </a>
        ) : (
          <span />
        )}
        <button type="button" className="pl-btn is-danger" onClick={onDelete}>
          <Icon name="trash" size={15} />
          Smazat kartu
        </button>
      </div>
    </div>
  );
}

function AddCard({
  draft,
  options,
  onAdd,
  onClose,
}: {
  draft: Draft;
  options: PlannerOptions;
  onAdd: (nazev: string, platforma: string) => Promise<void>;
  onClose: () => void;
}) {
  const [nazev, setNazev] = useState('');
  const [platforma, setPlatforma] = useState(draft.platforma || options.platforma[0] || 'Reels');
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="pl-add"
      onSubmit={(event) => {
        event.preventDefault();
        if (!nazev.trim() || busy) return;
        setBusy(true);
        onAdd(nazev.trim(), platforma).finally(() => setBusy(false));
      }}
    >
      <label className="pl-ig-label">
        <span>O čem to bude</span>
        <input
          className="pl-field-input pl-add-input"
          autoFocus
          placeholder="Pracovní název videa"
          value={nazev}
          onChange={(event) => setNazev(event.target.value)}
        />
      </label>
      <div className="pl-ig-label">
        <span>Kam</span>
        <span className="pl-seg" role="radiogroup" aria-label="Platforma">
          {options.platforma.map((value) => (
            <button key={value} type="button" role="radio" aria-checked={platforma === value} className={platforma === value ? 'is-on' : ''} onClick={() => setPlatforma(value)}>
              {platformLabel(value)}
            </button>
          ))}
        </span>
      </div>
      {draft.datum ? <p className="pl-ig-hint">Den vydání: {denLabel(draft.datum)}</p> : null}
      <div className="pl-add-actions">
        <button type="button" className="pl-btn" onClick={onClose}>
          Zrušit
        </button>
        <button type="submit" className="pl-btn is-primary" disabled={!nazev.trim() || busy}>
          <BusyLabel busy={busy} during="Přidávám">Přidat kartu</BusyLabel>
        </button>
      </div>
    </form>
  );
}

function Board({
  cards,
  ig,
  draggable,
  onOpen,
  onAdd,
  onMove,
}: {
  cards: PlannerCard[];
  ig: IgMap;
  draggable: boolean;
  onOpen: (id: string) => void;
  onAdd: (draft: Draft) => void;
  onMove: (id: string, sloupec: Sloupec) => void;
}) {
  const [over, setOver] = useState<string | null>(null);
  const [vsechnyVydane, setVsechnyVydane] = useState(false);
  return (
    <div className="pl-board">
      {SLOUPCE.map((sloupec) => {
        const all = cards.filter((card) => sloupecKarty(card.stav) === sloupec.key);
        const sorted = sortCards(all, sloupec.key === 'vydano' ? 'Vydáno' : sloupec.key);
        // Opravit patří nahoru, to je práce, která čeká.
        if (sloupec.key === 'review') sorted.sort((a, b) => Number(b.stav === 'Opravit') - Number(a.stav === 'Opravit'));
        const list = sloupec.key === 'vydano' && !vsechnyVydane ? sorted.slice(0, VYDANO_NA_BOARDU) : sorted;
        return (
          <section
            key={sloupec.key}
            className={`pl-col${over === sloupec.key ? ' is-over' : ''}`}
            aria-label={sloupec.label}
            onDragOver={(event) => {
              event.preventDefault();
              setOver(sloupec.key);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node)) setOver(null);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setOver(null);
              const id = event.dataTransfer.getData('text/plain');
              if (id) onMove(id, sloupec);
            }}
          >
            <header className="pl-col-head">
              <Dot tone={sloupec.tone} />
              <span className="pl-col-name">{sloupec.label}</span>
              <span className="pl-col-count">{all.length}</span>
              {sloupec.platforma ? (
                <button type="button" className="pl-icon" aria-label={`Přidat ${sloupec.label}`} onClick={() => onAdd({ platforma: sloupec.platforma })}>
                  <Icon name="plus" size={16} />
                </button>
              ) : null}
            </header>
            <div className="pl-col-cards">
              {list.map((card) => (
                <CardTile
                  key={card.id}
                  card={card}
                  ig={ig[card.id]}
                  draggable={draggable}
                  onOpen={() => onOpen(card.id)}
                  onDragStart={(event) => event.dataTransfer.setData('text/plain', card.id)}
                />
              ))}
              {!all.length ? <p className="pl-col-empty">{draggable ? 'Přetáhni sem kartu' : 'Nic tu není'}</p> : null}
              {sloupec.key === 'vydano' && sorted.length > VYDANO_NA_BOARDU ? (
                <button type="button" className="pl-textbtn pl-col-more" onClick={() => setVsechnyVydane(!vsechnyVydane)}>
                  {vsechnyVydane ? 'Ukázat jen poslední' : `Ukázat všech ${sorted.length}`}
                </button>
              ) : null}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function CalendarView({
  cards,
  ig,
  draggable,
  onOpen,
  onAdd,
  onSchedule,
}: {
  cards: PlannerCard[];
  ig: IgMap;
  draggable: boolean;
  onOpen: (id: string) => void;
  onAdd: (draft: Draft) => void;
  onSchedule: (id: string, datum: string) => void;
}) {
  const today = todayIso();
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [selected, setSelected] = useState(today);
  const [over, setOver] = useState<string | null>(null);

  const byDay = useMemo(() => {
    const map = new Map<string, PlannerCard[]>();
    for (const card of cards) {
      if (!card.datum) continue;
      map.set(card.datum, [...(map.get(card.datum) || []), card]);
    }
    // Co má čas na Instagramu, jde podle času.
    for (const list of map.values()) {
      list.sort((a, b) => (ig[a.id]?.naplanovano_na || '~').localeCompare(ig[b.id]?.naplanovano_na || '~'));
    }
    return map;
  }, [cards, ig]);

  const shift = (by: number) => {
    const date = new Date(cursor.year, cursor.month + by, 1);
    setCursor({ year: date.getFullYear(), month: date.getMonth() });
  };
  const waiting = cards.filter((card) => !card.datum && NEEDS_DATE.includes(card.stav));
  const dayCards = byDay.get(selected) || [];
  const cas = (card: PlannerCard) => {
    const post = ig[card.id];
    return post && post.stav !== 'zruseno' && post.stav !== 'chyba' ? casLabel(post.naplanovano_na) : null;
  };

  return (
    <div className="pl-cal">
      <div className="pl-cal-main">
        <div className="pl-cal-nav">
          <h2>{monthLabel(cursor.year, cursor.month)}</h2>
          <div className="pl-cal-buttons">
            <button type="button" className="pl-icon" aria-label="Předchozí měsíc" onClick={() => shift(-1)}>
              <Icon name="back" size={16} />
            </button>
            <button
              type="button"
              className="pl-btn"
              onClick={() => {
                const now = new Date();
                setCursor({ year: now.getFullYear(), month: now.getMonth() });
                setSelected(today);
              }}
            >
              Dnes
            </button>
            <button type="button" className="pl-icon" aria-label="Další měsíc" onClick={() => shift(1)}>
              <Icon name="right" size={16} />
            </button>
          </div>
        </div>
        <div className="pl-cal-grid" role="grid">
          {WEEKDAYS.map((day) => (
            <div key={day} className="pl-cal-weekday">
              {day}
            </div>
          ))}
          {monthGrid(cursor.year, cursor.month).map((cell) => {
            const list = byDay.get(cell.iso) || [];
            const classes = [
              'pl-cal-cell',
              cell.inMonth ? '' : 'is-out',
              cell.iso === today ? 'is-today' : '',
              cell.iso === selected ? 'is-selected' : '',
              cell.iso < today ? 'is-past' : '',
              over === cell.iso ? 'is-over' : '',
            ];
            return (
              <div
                key={cell.iso}
                role="gridcell"
                aria-selected={cell.iso === selected}
                className={classes.filter(Boolean).join(' ')}
                onClick={() => setSelected(cell.iso)}
                onDragOver={(event) => {
                  event.preventDefault();
                  setOver(cell.iso);
                }}
                onDragLeave={() => setOver(null)}
                onDrop={(event) => {
                  event.preventDefault();
                  setOver(null);
                  const id = event.dataTransfer.getData('text/plain');
                  if (id) onSchedule(id, cell.iso);
                }}
              >
                <span className="pl-cal-day">{cell.day}</span>
                <div className="pl-cal-items">
                  {list.slice(0, 3).map((card) => (
                    <button
                      key={card.id}
                      type="button"
                      className="pl-cal-item"
                      title={card.nazev}
                      draggable={draggable}
                      onDragStart={(event) => event.dataTransfer.setData('text/plain', card.id)}
                      onClick={(event) => {
                        event.stopPropagation();
                        setSelected(cell.iso);
                        if (draggable) onOpen(card.id);
                      }}
                    >
                      <Dot tone={toneKarty(card.stav)} />
                      {cas(card) ? <span className="pl-cal-time">{cas(card)}</span> : null}
                      <span className="pl-cal-name">{card.nazev}</span>
                    </button>
                  ))}
                  {list.length > 3 ? <span className="pl-cal-more">a další {list.length - 3}</span> : null}
                </div>
              </div>
            );
          })}
        </div>
        <ul className="pl-legend" aria-label="Barvy fází">
          {SLOUPCE.map((sloupec) => (
            <li key={sloupec.key}>
              <Dot tone={sloupec.tone} />
              {sloupec.label}
            </li>
          ))}
        </ul>
      </div>

      <aside className="pl-cal-side">
        <div className="pl-side-group">
          <header className="pl-side-head">
            <h3>{selected === today ? 'Dnes' : denLabel(selected)}</h3>
            <button type="button" className="pl-btn" onClick={() => onAdd({ datum: selected })}>
              <Icon name="plus" size={14} />
              Přidat
            </button>
          </header>
          {dayCards.length ? (
            dayCards.map((card) => (
              <CardTile key={card.id} card={card} ig={ig[card.id]} draggable={draggable} onOpen={() => onOpen(card.id)} onDragStart={(event) => event.dataTransfer.setData('text/plain', card.id)} />
            ))
          ) : (
            <p className="pl-none">Na tenhle den nic nevychází</p>
          )}
        </div>
        {waiting.length ? (
          <div className="pl-side-group">
            <header className="pl-side-head">
              <h3>Čeká na datum</h3>
              <span className="pl-col-count">{waiting.length}</span>
            </header>
            <p className="pl-side-hint">{draggable ? 'Rozpracované bez dne vydání, přetáhni je do kalendáře' : 'Rozpracované bez dne vydání, den nastavíš v kartě'}</p>
            {waiting.map((card) => (
              <CardTile key={card.id} card={card} ig={ig[card.id]} draggable={draggable} onOpen={() => onOpen(card.id)} onDragStart={(event) => event.dataTransfer.setData('text/plain', card.id)} />
            ))}
          </div>
        ) : null}
      </aside>
    </div>
  );
}

/** Jak planner funguje, jednou větou na každou věc. */
function Navod() {
  const radky: { title: string; text: string }[] = [
    {
      title: 'Karta je jedno video',
      text: 'Začíná jako Reels nápad nebo YouTube nápad a projde fázemi Natočeno, Střih, Review, Naplánováno a Vydáno. Fázi měníš v kartě nahoře, na počítači i přetažením na boardu. Review, které je potřeba předělat, vrátíš tlačítkem Vrátit k opravě.',
    },
    {
      title: 'Kalendář je podle dne vydání',
      text: 'Den nastavíš v kartě, na počítači i přetažením do kalendáře. Rozpracované karty bez dne čekají v Čeká na datum, ať nic nevypadne.',
    },
    {
      title: 'Instagram vydává Beo',
      text: 'Hotový reel dáš přes Naplánovat reel nahoře, nebo v kartě v části Vydání. Nahraješ video, napíšeš popisek a zvolíš čas. Soubor se uloží v Beovi a ten ho v ten čas sám vydá na Instagram. Karta čeká v Naplánováno, po vydání ukáže Vyšlo s odkazem a přesune se do Vydáno. Do té doby jde v kartě změnit čas, upravit popisek nebo příspěvek zrušit. Přetažení karty na jiný den v kalendáři posune i reel, ve stejnou hodinu.',
    },
    {
      title: 'Trial reels',
      text: 'U reelu zvolíš, komu ho Instagram ukáže. Trial jde nejdřív jen lidem, kteří tě nesledují. Sledujícím ho pak pustíš sám v Instagramu, nebo to necháš na Instagramu podle toho, jak se mu daří.',
    },
    {
      title: 'Plánování z Clauda',
      text: 'Konektor Bea umí reely naplánovat i z jiné konverzace, třeba napiš naplánuj tyhle 3 reely na další 3 dny v 18:00. Karty se tady objeví samy v Naplánováno.',
    },
    {
      title: 'Návrhy brainu',
      text: 'Náměty, které brain vytáhl z hovorů. Schválený návrh se stane kartou v Reels nápadech.',
    },
    {
      title: 'Notion',
      text: 'Načíst z Notionu přidá jen karty, které tu ještě nejsou. Nic nepřepisuje a do Notionu se nezapisuje.',
    },
  ];
  return (
    <dl className="pl-navod">
      {radky.map((r) => (
        <div key={r.title}>
          <dt>{r.title}</dt>
          <dd>{r.text}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Planner({
  request,
  draggable,
  Panel,
  proposals,
  proposalCount,
  active = true,
  cardId,
  onCard,
  onCardTitle,
}: {
  request: Request;
  /** Tahání karet jen tam, kde je myš. Na telefonu by se pralo se scrollem. */
  draggable: boolean;
  /** Obal pro detail a přidání: panel na webu, spodní list na telefonu. */
  Panel: ComponentType<PanelProps>;
  proposals: ReactNode;
  proposalCount?: number;
  /** Na pozadí (v neaktivní kartě appky) se nic nenačítá. */
  active?: boolean;
  /** Na webu drží otevřenou kartu adresa. Bez toho si ji Planner pamatuje sám. */
  cardId?: string | null;
  onCard?: (id: string | null) => void;
  onCardTitle?: (title: string | null) => void;
}) {
  const [data, setData] = useState<PlannerResponse | null>(readCached);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>('board');
  const [platform, setPlatform] = useState<string | null>(null);
  const [person, setPerson] = useState<string | null>(null);
  const [localId, setLocalId] = useState<string | null>(null);
  const openId = onCard ? (cardId ?? null) : localId;
  const setOpenId = onCard ?? setLocalId;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [navod, setNavod] = useState(false);
  const [notice, setNotice] = useState<{ text: string; undo?: () => void } | null>(null);
  const [importing, setImporting] = useState(false);
  const [ig, setIg] = useState<IgMap>({});
  const [igError, setIgError] = useState<string | null>(null);
  const [novyReel, setNovyReel] = useState(false);
  const saving = useRef(0);

  const load = useCallback(async () => {
    try {
      const fresh = await request<PlannerResponse>(PLANNER_PATH);
      setError(null);
      // Odpověď ze chvíle před uložením by přepsala to, co člověk právě změnil.
      if (saving.current > 0) return;
      setData(fresh);
      writeCached(fresh);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Planner se nenačetl');
    }
  }, [request]);

  // Instagram se ptá za všechny karty mimo YouTube jedním dotazem.
  const igIds = useMemo(
    () => (data?.karty || []).filter((card) => card.platforma !== 'Youtube').map((card) => card.id).join(','),
    [data],
  );
  const loadIg = useCallback(async () => {
    if (!igIds) return;
    try {
      const res = await request<{ ok?: boolean; posty: IgMap; error?: string; pribylo?: number }>(`${IG_PATH}?ids=${encodeURIComponent(igIds)}`);
      if (res.ok === false) {
        setIgError(res.error || 'Beo neodpovědělo');
        return;
      }
      setIg(res.posty || {});
      setIgError(null);
      // Reel naplánovaný přes konektor Bea si na serveru založil kartu.
      if (res.pribylo) void load();
    } catch (err) {
      setIgError(err instanceof Error ? err.message : 'Beo neodpovědělo');
    }
  }, [igIds, request, load]);

  useEffect(() => {
    if (!active) return undefined;
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 30000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load, active]);

  // Dokud něco čeká na vydání, stav se obnovuje častěji.
  const igBezi = Object.values(ig).some((p) => p.stav === 'ceka' || p.stav === 'zpracovava');
  useEffect(() => {
    if (!active) return undefined;
    void loadIg();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void loadIg();
    }, igBezi ? 30000 : 120000);
    return () => clearInterval(timer);
  }, [loadIg, igBezi, active]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.undo ? 6000 : 3200);
    return () => clearTimeout(timer);
  }, [notice]);

  const setCards = (change: (cards: PlannerCard[]) => PlannerCard[]) =>
    setData((current) => (current ? { ...current, karty: change(current.karty) } : current));

  const send = async (path: string, options: { method: string; body?: unknown }) => {
    saving.current += 1;
    try {
      return await request<{ ok: boolean; card?: PlannerCard }>(path, options);
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : 'Uložení se nepovedlo' });
      saving.current -= 1;
      await load();
      saving.current += 1;
      throw err;
    } finally {
      saving.current -= 1;
    }
  };

  const patch = (id: string, change: Partial<PlannerCard>) => {
    setCards((cards) => cards.map((card) => (card.id === id ? { ...card, ...change } : card)));
    void send(`${PLANNER_PATH}/${encodeURIComponent(id)}`, { method: 'PATCH', body: change })
      .then((res) => {
        // Nový den karty posunul i reel, který čekal v Beovi.
        const posun = (res as { posunutoIg?: (IgPost & { chyba?: string }) | { chyba: string } | null }).posunutoIg;
        if (!posun) return;
        if ('id' in posun) {
          setIg((cur) => ({ ...cur, [id]: posun as IgPost }));
          setNotice({ text: `Reel se posunul na ${kdyPopis(posun.naplanovano_na)}` });
        } else {
          setNotice({ text: `Karta se posunula, ale reel v Beovi ne: ${posun.chyba}` });
        }
      })
      .catch(() => undefined);
  };

  const remove = (card: PlannerCard) => {
    setOpenId(null);
    setCards((cards) => cards.filter((c) => c.id !== card.id));
    void send(`${PLANNER_PATH}/${encodeURIComponent(card.id)}`, { method: 'DELETE' })
      .then((res) =>
        setNotice({
          text: (res as { zrusenoIg?: boolean }).zrusenoIg ? 'Karta je smazaná a reel v Beovi zrušený' : 'Karta je smazaná',
          undo: () => {
            setCards((cards) => [card, ...cards]);
            void send(`${PLANNER_PATH}/${encodeURIComponent(card.id)}`, { method: 'PATCH', body: { smazano: false } }).catch(() => undefined);
          },
        }),
      )
      .catch(() => undefined);
  };

  const add = async (nazev: string, platforma: string) => {
    const body = {
      nazev,
      platforma,
      stav: stavProFazi('napad', { platforma }),
      ...(person ? { kdo: [person] } : {}),
      ...(draft?.datum ? { datum: draft.datum } : {}),
    };
    const res = await send(PLANNER_PATH, { method: 'POST', body }).catch(() => null);
    if (!res?.card) return;
    const card = res.card;
    setCards((cards) => [card, ...cards]);
    setDraft(null);
    setOpenId(card.id);
  };

  const pullFromNotion = async () => {
    setImporting(true);
    try {
      const res = await request<{ added: number }>(`${PLANNER_PATH}/z-notionu`, { method: 'POST' });
      setNotice({ text: res.added ? `Přibylo karet z Notionu: ${res.added}` : 'V Notionu není nic nového' });
      await load();
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : 'Import z Notionu selhal' });
    } finally {
      setImporting(false);
    }
  };

  const setIgPost = (id: string, post: IgPost | null) => {
    setIg((cur) => {
      const next = { ...cur };
      if (post) next[id] = post;
      else delete next[id];
      return next;
    });
    if (post) setNotice({ text: `Naplánováno na ${kdyPopis(post.naplanovano_na)}` });
    // Den karty se na serveru srovnal s časem reelu.
    if (post) void load();
  };

  const cards = useMemo(
    () =>
      (data?.karty || []).filter(
        (card) => (!platform || card.platforma === platform) && (!person || card.kdo.includes(person)),
      ),
    [data, platform, person],
  );
  const open = data?.karty.find((card) => card.id === openId) || null;
  const openTitle = open?.nazev ?? null;
  useEffect(() => onCardTitle?.(openTitle), [openTitle, onCardTitle]);
  const options = data?.options;

  const tabs: { key: View; label: string; count?: number }[] = [
    { key: 'board', label: 'Fáze' },
    { key: 'kalendar', label: 'Kalendář' },
    { key: 'navrhy', label: 'Návrhy brainu', count: proposalCount },
  ];

  const filtered = Boolean(platform || person);

  return (
    <div className="pl-root">
      <div className="pl-toolbar">
        <div className="pl-tabs" role="tablist">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={view === tab.key}
              className={`pl-tab${view === tab.key ? ' is-on' : ''}`}
              onClick={() => setView(tab.key)}
            >
              {tab.label}
              {tab.count ? <span className="pl-tab-count">{tab.count}</span> : null}
            </button>
          ))}
        </div>
        <div className="pl-toolbar-end">
          <button type="button" className="pl-btn is-ghost" onClick={() => setNavod(true)}>
            Jak to funguje
          </button>
          {view !== 'navrhy' && options ? (
            <>
              <button type="button" className="pl-btn pl-add-btn" onClick={() => setDraft({})}>
                <Icon name="plus" size={15} />
                Nový nápad
              </button>
              <button type="button" className="pl-btn is-primary pl-add-btn" onClick={() => setNovyReel(true)}>
                <Icon name="video" size={15} />
                Naplánovat reel
              </button>
            </>
          ) : null}
        </div>
      </div>

      {view !== 'navrhy' && options ? (
        <div className="pl-filters">
          <span className="pl-seg is-small" role="radiogroup" aria-label="Platforma">
            <button type="button" role="radio" aria-checked={!platform} className={!platform ? 'is-on' : ''} onClick={() => setPlatform(null)}>
              Vše
            </button>
            {options.platforma.map((value) => (
              <button key={value} type="button" role="radio" aria-checked={platform === value} className={platform === value ? 'is-on' : ''} onClick={() => setPlatform(value)}>
                {platformLabel(value)}
              </button>
            ))}
          </span>
          <span className="pl-filter-people" role="group" aria-label="Kdo dělá">
            {options.kdo.map((value) => (
              <button
                key={value}
                type="button"
                className={`pl-chip${person === value ? ' is-on' : ''}`}
                aria-pressed={person === value}
                onClick={() => setPerson(person === value ? null : value)}
              >
                {value}
              </button>
            ))}
          </span>
          {filtered ? (
            <button
              type="button"
              className="pl-textbtn"
              onClick={() => {
                setPlatform(null);
                setPerson(null);
              }}
            >
              Zrušit filtr
            </button>
          ) : null}
          <button type="button" className="pl-textbtn pl-notion" disabled={importing} onClick={() => void pullFromNotion()}>
            {importing ? 'Načítám z Notionu' : 'Načíst z Notionu'}
          </button>
        </div>
      ) : null}

      <TabSlide at={view} place={tabs.findIndex((tab) => tab.key === view)}>
      {view === 'navrhy' ? (
        <div className="pl-proposals">{proposals}</div>
      ) : !data ? (
        error ? (
          <p className="pl-state">Planner se nenačetl: {error}</p>
        ) : (
          <PlannerWaiting />
        )
      ) : !data.karty.length ? (
        <div className="pl-state">
          {data.notionImport?.error ? (
            <>
              <strong>Karty z Notionu se nenačetly</strong>
              <p>{data.notionImport.error}</p>
            </>
          ) : (
            <>
              <strong>Planner je zatím prázdný</strong>
              <p>Přidej první nápad nebo načti karty z Notionu</p>
            </>
          )}
          <button type="button" className="pl-btn" disabled={importing} onClick={() => void pullFromNotion()}>
            <BusyLabel busy={importing} during="Načítám, chvíli to trvá">Načíst z Notionu</BusyLabel>
          </button>
        </div>
      ) : view === 'board' ? (
        <Board
          cards={cards}
          ig={ig}
          draggable={draggable}
          onOpen={setOpenId}
          onAdd={setDraft}
          onMove={(id, sloupec) => {
            const card = data.karty.find((c) => c.id === id);
            if (card && sloupecKarty(card.stav) !== sloupec.key) patch(id, zmenaProSloupec(sloupec, card));
          }}
        />
      ) : (
        <CalendarView cards={cards} ig={ig} draggable={draggable} onOpen={setOpenId} onAdd={setDraft} onSchedule={(id, datum) => patch(id, { datum })} />
      )}
      </TabSlide>

      {open && options ? (
        <Panel expandable title={platformLabel(open.platforma) || 'Karta'} onClose={() => setOpenId(null)}>
          <CardDetail
            key={open.id}
            card={open}
            options={options}
            request={request}
            ig={ig[open.id] || null}
            igError={igError}
            onIg={(post) => setIgPost(open.id, post)}
            onPatch={(change) => patch(open.id, change)}
            onDelete={() => remove(open)}
          />
        </Panel>
      ) : null}

      {draft && options ? (
        <Panel title={draft.datum ? `Nový nápad na ${denLabel(draft.datum)}` : 'Nový nápad'} onClose={() => setDraft(null)}>
          <AddCard draft={draft} options={options} onAdd={add} onClose={() => setDraft(null)} />
        </Panel>
      ) : null}

      {novyReel ? (
        <Panel title="Naplánovat reel" onClose={() => setNovyReel(false)}>
          <NovyReel
            request={request}
            datum={null}
            error={igError}
            onHotovo={(card, post) => {
              setCards((list) => (list.some((c) => c.id === card.id) ? list : [card, ...list]));
              setIgPost(card.id, post);
              setNovyReel(false);
              setOpenId(card.id);
            }}
          />
        </Panel>
      ) : null}

      {navod ? (
        <Panel title="Jak to funguje" onClose={() => setNavod(false)}>
          <Navod />
        </Panel>
      ) : null}

      {notice ? (
        <div className="pl-notice" role="status">
          <span>{notice.text}</span>
          {notice.undo ? (
            <button
              type="button"
              onClick={() => {
                notice.undo?.();
                setNotice(null);
              }}
            >
              Vrátit
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
