import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';

import { authenticatedFetch } from '../../utils/api';
import { useTheme } from '../../contexts/ThemeContext';
import { CLAUDE_MODELS } from '../../../shared/modelConstants';
import { useAuth } from '../auth';

import {
  ArrowLeft, Bot, CalendarDays, Check, ChevronRight, Clock, FileText, Key, Layers, Link2, LogOut, MessageCircle,
  MessageSquare, Plain, Plug, SlidersHorizontal, Sparkles, Sun, Users, Zap, type IconComponent,
} from './icons';
import BeyondConnectedApps from './BeyondConnectedApps';
import BeyondConnectors from './BeyondConnectors';
import { czechNote, sortModels } from '../../modely';
import { fetchBeyondModels, fallbackModelOptions, type BeyondModelOption } from './beyondModels';
import Calendars from './settings/Calendars';
import EnvForm, { type SettingItem } from './settings/EnvForm';
import { Group, Row } from './settings/parts';
import { RowsWaiting } from './settings/RowsWaiting';
import { Tabs } from './ui';
import { useMe } from './useMe';
import TeamSection from './velin/TeamSection';

/**
 * Beyond Brain — nastavení přes celou obrazovku.
 *
 * Vlevo oblasti ve čtyřech skupinách, vpravo vždycky jedna z nich. Všechno,
 * co se v appce nastavuje, je tady: vzhled, chat, konektory, služby, agent
 * a tým. Každá oblast má vlastní blok a ukládá jen sama sebe.
 *
 * Otevírá se událostí `beyond:open-settings` (detail.section vybere oblast).
 * Na úzké obrazovce je nejdřív seznam oblastí a teprve z něj se jde dovnitř.
 */

const MODEL_STORAGE_KEY = 'beyond.model';

type ThemeMode = 'auto' | 'light' | 'dark';
type Section = {
  id: string;
  label: string;
  icon: IconComponent;
  text?: string;
  /** Skupiny hodnot ze serveru, které sem patří. */
  env?: string[];
};

const NAV: { title: string; items: Section[] }[] = [
  {
    title: 'Obecné',
    items: [
      { id: 'vzhled', label: 'Vzhled', icon: Sun },
      { id: 'chat', label: 'Chat', icon: MessageSquare, text: 'Kterým modelem chat odpovídá a kolik si toho pamatuje najednou', env: ['Chat'] },
      { id: 'cas', label: 'Čas a úkoly', icon: Clock, text: 'Podle čeho se počítá dnešek a komu připadne úkol bez vlastníka', env: ['Kde jste'] },
    ],
  },
  {
    title: 'Propojení',
    items: [
      { id: 'konektory', label: 'Konektory', icon: Plug, text: 'Služby, na které si chat může sáhnout. Změna platí v novém chatu, nebo ji zapneš i v tom otevřeném' },
      { id: 'aplikace', label: 'Claude a ChatGPT', icon: Sparkles, text: 'Opačný směr: brain jako konektor v jiné aplikaci' },
      { id: 'kalendare', label: 'Kalendáře', icon: CalendarDays, text: 'Odkud se berou hovory a přes co brain plánuje schůzky', env: ['Kalendář'] },
      { id: 'notion', label: 'Notion', icon: FileText, env: ['Notion'] },
      { id: 'whatsapp', label: 'WhatsApp', icon: MessageCircle, env: ['WhatsApp'] },
      { id: 'telegram', label: 'Telegram', icon: Plain, env: ['Telegram'] },
      { id: 'beo', label: 'Beo', icon: Zap, env: ['Beo'] },
    ],
  },
  {
    title: 'Agent',
    items: [
      { id: 'modely', label: 'Modely úloh', icon: Layers, text: 'Čím jedou úlohy na pozadí. Chat má svůj model v oblasti Chat', env: ['Modely'] },
      { id: 'beh', label: 'Běh úloh', icon: Bot, env: ['Agent'] },
      { id: 'udalosti', label: 'Příchozí události', icon: Link2, text: 'Podpisy, podle kterých brain pozná, že zpráva opravdu přišla od dané služby', env: ['Události'] },
    ],
  },
  {
    title: 'Účet',
    items: [
      { id: 'tym', label: 'Tým', icon: Users, text: 'Každý má vlastní přihlášení, aby bylo vidět, čí je úkol a čí hovor' },
      { id: 'prihlaseni', label: 'Přihlášení', icon: Key },
    ],
  },
];
const KNOWN_ENV = new Set(NAV.flatMap((g) => g.items.flatMap((i) => i.env || [])));

function currentThemeMode(): ThemeMode {
  const saved = localStorage.getItem('theme');
  return saved === 'light' || saved === 'dark' ? saved : 'auto';
}

function readModel(): string {
  try {
    return localStorage.getItem(MODEL_STORAGE_KEY) || CLAUDE_MODELS.DEFAULT;
  } catch {
    return CLAUDE_MODELS.DEFAULT;
  }
}

function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 759px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 759px)');
    const onChange = () => setNarrow(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return narrow;
}

export default function BeyondSettings({ section, onClose }: { section?: string; onClose: () => void }) {
  const narrow = useNarrow();
  const [open, setOpen] = useState<string | null>(section || null);
  useEffect(() => { if (section) setOpen(section); }, [section]);

  const [env, setEnv] = useState<SettingItem[] | null>(null);
  const [envError, setEnvError] = useState(false);
  const loadEnv = useCallback(() => {
    authenticatedFetch('/api/beyond/velin/nastaveni')
      .then(async (res) => {
        if (!res.ok) throw new Error();
        setEnv(((await res.json()) as { items: SettingItem[] }).items);
        setEnvError(false);
      })
      .catch(() => setEnvError(true));
  }, []);
  useEffect(() => { loadEnv(); }, [loadEnv]);

  // Skupina, kterou server přidá později a tady zatím nemá místo, se neztratí.
  const nav = useMemo(() => {
    const rest = [...new Set((env || []).map((i) => i.group))].filter((g) => !KNOWN_ENV.has(g));
    if (!rest.length) return NAV;
    return [...NAV, { title: 'Ostatní', items: rest.map((g): Section => ({ id: `env:${g}`, label: g, icon: SlidersHorizontal, env: [g] })) }];
  }, [env]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.bb-dialog')) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const all = nav.flatMap((g) => g.items);
  const current = all.find((i) => i.id === open) || (narrow ? null : all[0]);

  return (
    <motion.div
      className="bb-scope bb-st"
      role="dialog"
      aria-modal="true"
      aria-label="Nastavení"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 6, transition: { duration: 0.14, ease: 'easeOut' } }}
      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
    >
      {(!narrow || !current) && (
        <nav className="bb-st__nav" aria-label="Oblasti nastavení">
          <button type="button" className="bb-row" onClick={onClose}>
            <ArrowLeft size={18} strokeWidth={1.8} className="bb-row__i" />
            <span className="bb-row__label">Zpět do appky</span>
          </button>
          <LayoutGroup id="nastaveni">
            {nav.map((group) => (
              <div key={group.title} className="bb-st__g">
                <p className="bb-side__lbl">{group.title}</p>
                {group.items.map((item) => {
                  const on = current?.id === item.id;
                  return (
                    <button key={item.id} type="button" className="bb-row" aria-current={on ? 'true' : undefined} onClick={() => setOpen(item.id)}>
                      {on && <motion.span layoutId="on" className="bb-row__on" transition={{ type: 'spring', duration: 0.35, bounce: 0 }} aria-hidden />}
                      <item.icon size={18} strokeWidth={1.8} className="bb-row__i" />
                      <span className="bb-row__label">{item.label}</span>
                      {narrow && <ChevronRight size={16} strokeWidth={1.8} className="bb-row__i" />}
                    </button>
                  );
                })}
              </div>
            ))}
          </LayoutGroup>
        </nav>
      )}
      {current && (
        <main className="bb-st__main" key={current.id}>
          <div className="bb-st__in bb-enter">
            {narrow && (
              <button type="button" className="bb-back" onClick={() => setOpen(null)}>
                <ArrowLeft size={16} strokeWidth={1.8} /> Nastavení
              </button>
            )}
            <header className="bb-st__head">
              <h1>{current.label}</h1>
              {current.text && <p>{current.text}</p>}
            </header>
            <Body section={current} env={env} envError={envError} onEnvSaved={loadEnv} />
          </div>
        </main>
      )}
    </motion.div>
  );
}

function Body({ section, env, envError, onEnvSaved }: { section: Section; env: SettingItem[] | null; envError: boolean; onEnvSaved: () => void }) {
  const own: Record<string, ReactNode> = {
    vzhled: <Appearance />,
    chat: <ChatModel />,
    konektory: <BeyondConnectors />,
    aplikace: <BeyondConnectedApps />,
    kalendare: <Calendars onChanged={onEnvSaved} />,
    tym: <TeamSection />,
    prihlaseni: <Account />,
  };
  const groups = section.env || [];
  return (
    <>
      {own[section.id]}
      {groups.map((g) => (
        <EnvForm
          key={g}
          title={section.id === 'chat' ? 'Paměť chatu' : section.id === 'kalendare' ? 'Přístupy' : undefined}
          items={(env || []).filter((i) => i.group === g && i.key !== 'BEYOND_ICS_BEYOND')}
          onSaved={onEnvSaved}
        />
      ))}
      {groups.length > 0 && !env && (
        envError
          ? <p className="bb-sg__err">Hodnoty se nenačetly <button type="button" className="bb-pill bb-pill--sm" onClick={onEnvSaved}>Zkusit znovu</button></p>
          : <div className="bb-sg__card"><RowsWaiting rows={3} control /></div>
      )}
    </>
  );
}

function Appearance() {
  const { setTheme } = useTheme() as { setTheme: (m: ThemeMode) => void };
  const [mode, setMode] = useState<ThemeMode>(currentThemeMode);
  return (
    <Group>
      <Row title="Barevný režim" sub="Automaticky se řídí systémem">
        <Tabs
          label="Barevný režim"
          value={mode}
          onChange={(k) => { setMode(k as ThemeMode); setTheme(k as ThemeMode); }}
          items={[{ key: 'auto', label: 'Automaticky' }, { key: 'light', label: 'Světlý' }, { key: 'dark', label: 'Tmavý' }]}
        />
      </Row>
    </Group>
  );
}

function ChatModel() {
  const [value, setValue] = useState(readModel);
  const [options, setOptions] = useState<BeyondModelOption[]>(() => fallbackModelOptions());
  useEffect(() => {
    let alive = true;
    void fetchBeyondModels().then((opts) => { if (alive && opts.length) setOptions(opts); });
    return () => { alive = false; };
  }, []);
  const pick = (next: string) => {
    setValue(next);
    try { localStorage.setItem(MODEL_STORAGE_KEY, next); } catch { /* volba vydrží do obnovení */ }
    // Přepínač u psaní drží stejnou hodnotu.
    window.dispatchEvent(new CustomEvent('beyond:set-model', { detail: { value: next } }));
  };
  const { now, older, chosen } = sortModels(options, value);
  // Jméno modelu, které si člověk napsal sám, v seznamu není.
  const own = !chosen && value !== CLAUDE_MODELS.DEFAULT ? value : '';
  const [more, setMore] = useState(false);
  const [typed, setTyped] = useState('');
  const open = more || Boolean(own) || Boolean(chosen && older.includes(chosen));
  const row = (m: BeyondModelOption) => (
    <button key={m.value} type="button" role="radio" aria-checked={m === (chosen || (own ? undefined : now[0]))} className="bb-sr bb-sr--act" onClick={() => pick(m.value)}>
      <span className="bb-sr__l">
        <span className="bb-sr__t">{m.short || m.value}</span>
        {czechNote(m.description) && <span className="bb-sr__s">{czechNote(m.description)}</span>}
      </span>
      <Check size={18} className="bb-sr__check" aria-hidden />
    </button>
  );
  return (
    <>
      <Group title="Model">
        <div role="radiogroup" aria-label="Model chatu">{now.map(row)}</div>
      </Group>
      {open ? (
        <Group title="Starší modely" text="Vlastní jméno se hodí, když model v seznamu ještě není. Neplatné jméno ohlásí chat jako chybu">
          {older.length > 0 && <div role="radiogroup" aria-label="Starší modely">{older.map(row)}</div>}
          <Row title="Vlastní jméno" sub={own ? `Teď platí ${own}` : undefined}>
            <form
              className="bb-sr__f"
              onSubmit={(e) => {
                e.preventDefault();
                if (!typed.trim()) return;
                pick(typed.trim());
                setTyped('');
              }}
            >
              <input className="bb-inp" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="claude-sonnet-5" aria-label="Vlastní jméno modelu" />
              <button type="submit" className="bb-pill" disabled={!typed.trim()}>Použít</button>
            </form>
          </Row>
        </Group>
      ) : (
        <button type="button" className="bb-pill" style={{ alignSelf: 'flex-start' }} onClick={() => setMore(true)}>Starší modely</button>
      )}
    </>
  );
}

function Account() {
  const { logout } = useAuth();
  const { name, username } = useMe();
  return (
    <>
      <Group title="Claude" text="Přihlášení stroje, na kterém brain běží. Jednou za čas vyprší a chat pak hlásí OAuth session expired">
        <Row title="Účet Claude" sub="Přihlas znovu, když chat hlásí vypršelé přihlášení">
          <button type="button" className="bb-pill" onClick={() => window.dispatchEvent(new CustomEvent('beyond:open-claude-login'))}>Přihlásit znovu</button>
        </Row>
      </Group>
      <Group title="Beyond Brain">
        <Row title={name} sub={username ? `Přihlašovací jméno ${username}` : undefined}>
          <button type="button" className="bb-pill" onClick={logout}><LogOut size={16} /> Odhlásit se</button>
        </Row>
      </Group>
    </>
  );
}

/** Obal pro BeyondApp: plynulé otevření i zavření. */
export function SettingsLayer({ section, open, onClose }: { section?: string; open: boolean; onClose: () => void }) {
  return <AnimatePresence>{open && <BeyondSettings section={section} onClose={onClose} />}</AnimatePresence>;
}
