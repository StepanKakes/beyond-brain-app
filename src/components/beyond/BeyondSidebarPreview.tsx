import { useMemo, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import {
  Search, Plus, Trash2,
  PanelLeftClose, Sun, Moon,
  Gauge, Users, CalendarDays, MessageSquare, Bot, FolderTree, Clapperboard, Images, ChevronDown, TrendingUp, CalendarClock,
} from './icons';
import PixelField, { Px } from './bits/PixelField';
import BeyondBrainMark from './BeyondBrainMark';
import { useBeyondClients } from './useBeyondClients';
import BeyondRepoStatus from './BeyondRepoStatus';
import { useBeyondSessions, type BeyondSession } from './useBeyondSessions';
import { persistSessionIndex, UNIVERSAL_SLUG } from './beyondSessionsApi';
import { useTheme } from '../../contexts/ThemeContext';
import { useMe } from './useMe';
import { useBeyondCounts } from './useBeyondCounts';
import { Tip } from './ui';
import { toast } from './ui/toast';

/**
 * Beyond Brain — v3 Sidebar (Liquid Glass).
 *
 * Head (brand + collapse) · new chat · search · scrolling body (the surfaces,
 * a short list of recent chats) · pinned foot (repo status, who is signed in,
 * theme). The person row opens the settings, connectors included. The chat history shows a handful like ChatGPT does and unfolds
 * on request; the file tree has its own screen (Soubory).
 */


type Props = {
  /** Which surface is open: velin | board | client | calls | chat. */
  section?: string;
  onOpenSettings?: () => void;
  onGoHome?: () => void;
  onOpenBoard?: () => void;
  onOpenCalls?: () => void;
  onOpenAgent?: () => void;
  onOpenFiles?: () => void;
  onOpenObsah?: () => void;
  onOpenStudio?: () => void;
  onOpenKpi?: () => void;
  onOpenRutiny?: () => void;
  onOpenUniversalChat?: () => void;
  /** Back to the chat that is open; the Chat item does not start a new one. */
  onReturnToChat?: () => void;
  onSwitchUniversalSession?: (uuid: string) => void;
  /** The session open right now, or null when another screen is in front. */
  openSessionUuid?: string | null;
  /** Collapse the sidebar (rendered as a button in the head). */
  onCollapse?: () => void;
};

const MORE_KEY = 'beyond:menu-dalsi';
const readMore = () => {
  try {
    return localStorage.getItem(MORE_KEY) === '1';
  } catch {
    return false;
  }
};

export default function BeyondSidebarPreview({
  section,
  onOpenSettings,
  onGoHome,
  onOpenBoard,
  onOpenCalls,
  onOpenAgent,
  onOpenFiles,
  onOpenObsah,
  onOpenStudio,
  onOpenKpi,
  onOpenRutiny,
  onOpenUniversalChat,
  onReturnToChat,
  onSwitchUniversalSession,
  openSessionUuid,
  onCollapse,
}: Props) {
  const { refresh: refreshClients } = useBeyondClients();
  const { isDarkMode, toggleDarkMode } = useTheme();
  const { name: displayName } = useMe();
  const counts = useBeyondCounts();
  const [query, setQuery] = useState('');
  // Obrazovky, které se nepoužívají denně. Volba, jestli je rozbalit, se pamatuje.
  const [moreOpen, setMoreOpen] = useState(readMore);
  const toggleMore = () => {
    setMoreOpen(!moreOpen);
    try {
      localStorage.setItem(MORE_KEY, moreOpen ? '0' : '1');
    } catch {
      /* volba vydrží do obnovení stránky */
    }
  };
  const initial = displayName.charAt(0).toUpperCase();

  const handleSynced = () => {
    window.dispatchEvent(new CustomEvent('beyond:brain-synced'));
    refreshClients?.();
  };



  const openSettings = () => {
    onOpenSettings?.();
    window.dispatchEvent(new CustomEvent('beyond:open-settings'));
  };

  return (
    <div className="flex h-full w-full flex-col">
      <div className="bb-side__head">
        <div className="flex min-w-0 items-center gap-2">
          <BeyondBrainMark size={26} side={0.76} animate="in" title="Beyond Brain" className="shrink-0" />
          <div className="bb-brand">Beyond Brain</div>
        </div>
        {onCollapse && (
          <Tip label="Skrýt panel">
            <button type="button" className="bb-ib" onClick={onCollapse} aria-label="Skrýt panel">
              <PanelLeftClose size={18} strokeWidth={1.8} />
            </button>
          </Tip>
        )}
      </div>

      <div className="bb-side__top">
        {onOpenUniversalChat && (
          <button type="button" className="bb-row" onClick={onOpenUniversalChat}>
            <Plus size={18} strokeWidth={1.8} className="bb-row__i" />
            <span className="bb-row__label">Nový chat</span>
          </button>
        )}
        <label className="bb-search">
          <Search size={18} strokeWidth={1.8} className="flex-none" style={{ color: 'var(--bb-ink2)' }} aria-hidden />
          <input
            id="bb-find-chat"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Hledat v chatech"
            aria-label="Hledat v chatech"
          />
        </label>
      </div>

      <nav className="bb-side__body">
        <LayoutGroup id="menu">
          {onGoHome && <NavRow icon={Gauge} label="Velín" on={section === 'velin'} count={counts?.velin} onClick={onGoHome} />}
          {onOpenBoard && <NavRow icon={Users} label="Klienti" on={section === 'board' || section === 'client'} count={counts?.klienti} onClick={onOpenBoard} />}
          {onOpenCalls && <NavRow icon={CalendarDays} label="Hovory" on={section === 'calls'} onClick={onOpenCalls} />}
          {onOpenObsah && <NavRow icon={Clapperboard} label="Obsah" on={section === 'obsah'} count={counts?.obsah} onClick={onOpenObsah} />}
          {onOpenUniversalChat && <NavRow icon={MessageSquare} label="Chat" on={section === 'chat'} onClick={onReturnToChat || onOpenUniversalChat} />}

          <button type="button" className="bb-row" aria-expanded={moreOpen} onClick={toggleMore}>
            <ChevronDown size={18} strokeWidth={1.8} className="bb-row__i bb-row__chev" />
            <span className="bb-row__label">Další</span>
          </button>
          <AnimatePresence initial={false}>
            {moreOpen && (
              <motion.div
                key="more"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                style={{ overflow: 'hidden', flex: 'none' }}
              >
                <div className="bb-more">
                  {onOpenKpi && <NavRow icon={TrendingUp} label="KPI" on={section === 'kpi'} onClick={onOpenKpi} />}
                  {onOpenRutiny && <NavRow icon={CalendarClock} label="Rutiny" on={section === 'rutiny'} onClick={onOpenRutiny} />}
                  {onOpenStudio && <NavRow icon={Images} label="Stories" on={section === 'studio'} onClick={onOpenStudio} />}
                  {onOpenAgent && <NavRow icon={Bot} label="Agent" on={section === 'agent'} onClick={onOpenAgent} />}
                  {onOpenFiles && <NavRow icon={FolderTree} label="Soubory" on={section === 'files'} onClick={onOpenFiles} />}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </LayoutGroup>

        <p className="bb-side__lbl">Nedávné</p>
        {onOpenUniversalChat && <UniversalSessions onSwitch={onSwitchUniversalSession} query={query} openUuid={openSessionUuid ?? null} />}
      </nav>

      <div className="bb-side__foot">
        <BeyondRepoStatus onSynced={handleSynced} />
        <div className="flex items-center gap-0.5">
          <button type="button" className="bb-me" style={{ flex: 1, minWidth: 0 }} onClick={openSettings}>
            <span className="bb-me__av">{initial}</span>
            <span className="bb-me__t">
              <b>{displayName}</b>
              <small>Nastavení</small>
            </span>
          </button>
          <Tip label={isDarkMode ? 'Světlý režim' : 'Tmavý režim'} side="top">
            <button type="button" className="bb-ib" onClick={toggleDarkMode} aria-label={isDarkMode ? 'Světlý režim' : 'Tmavý režim'}>
              {isDarkMode ? <Sun size={18} strokeWidth={1.8} /> : <Moon size={18} strokeWidth={1.8} />}
            </button>
          </Tip>
        </div>
      </div>
    </div>
  );
}

/** One item of the left panel: an icon, a word, and how many wait behind it. */
function NavRow({
  icon: Icon, label, on, count, onClick,
}: {
  icon: typeof Gauge;
  label: string;
  on: boolean;
  count?: number;
  onClick: () => void;
}) {
  return (
    <button type="button" className="bb-row" aria-current={on ? 'true' : undefined} onClick={onClick}>
      {on && <motion.span layoutId="on" className="bb-row__on" transition={{ type: 'spring', duration: 0.35, bounce: 0 }} aria-hidden />}
      <Icon size={18} strokeWidth={1.8} className="bb-row__i" />
      <span className="bb-row__label">{label}</span>
      {count != null && count > 0 && <span className="bb-row__n">{count}</span>}
    </button>
  );
}

const RECENT_COUNT = 6;

/**
 * Past global ("+ Nový chat") sessions. A handful of the most recent ones,
 * the active one always among them; the rest unfold on request. Typing in
 * the search box searches all of them instead.
 */
function UniversalSessions({ onSwitch, query, openUuid }: { onSwitch?: (uuid: string) => void; query: string; openUuid: string | null }) {
  const { sessions, activeUuid, loading } = useBeyondSessions(UNIVERSAL_SLUG);
  const [all, setAll] = useState(false);
  const q = query.trim().toLowerCase();
  const shown = useMemo(() => {
    if (q) return sessions.filter((s) => s.title.toLowerCase().includes(q));
    if (all || sessions.length <= RECENT_COUNT) return sessions;
    const head = sessions.slice(0, RECENT_COUNT);
    const open = sessions.find((s) => s.uuid === openUuid);
    if (open && !head.includes(open)) head.push(open);
    return head;
  }, [sessions, q, all, openUuid]);
  if (loading && sessions.length === 0) {
    return (
      <PixelField className="bb-subrail" label="Načítám chaty">
        {[137, 101, 155, 119, 89, 143].map((w) => <div key={w} className="bb-subrow"><Px w={w} /></div>)}
      </PixelField>
    );
  }
  if (sessions.length === 0) return null;

  const handleDelete = (s: BeyondSession) => {
    const nextSessions = sessions.filter((x) => x.uuid !== s.uuid);
    const nextActive = activeUuid === s.uuid ? null : activeUuid;
    persistSessionIndex(UNIVERSAL_SLUG, { activeUuid: nextActive, sessions: nextSessions }, [s.uuid]);
    window.dispatchEvent(new CustomEvent('beyond:sessions-changed', { detail: { slug: UNIVERSAL_SLUG } }));
    toast('Chat smazaný', 'Přepis na disku zůstal', {
      label: 'Vrátit',
      run: () => {
        persistSessionIndex(UNIVERSAL_SLUG, { activeUuid: nextActive, sessions });
        window.dispatchEvent(new CustomEvent('beyond:sessions-changed', { detail: { slug: UNIVERSAL_SLUG } }));
      },
    });
  };

  const hidden = sessions.length - shown.length;
  return (
    <div className="bb-subrail">
      {shown.map((s) => (
        <SessionRow
          key={s.uuid}
          session={s}
          active={Boolean(openUuid) && s.uuid === openUuid}
          onClick={() => onSwitch?.(s.uuid)}
          onDelete={() => handleDelete(s)}
        />
      ))}
      {q && shown.length === 0 && (
        <p className="px-2.5 py-1 text-[13px]" style={{ color: 'var(--bb-ink3)' }}>Žádný chat</p>
      )}
      {!q && sessions.length > RECENT_COUNT && (
        <button type="button" className="bb-subrow" onClick={() => setAll((v) => !v)}>
          <span className="bb-subrow__t" style={{ color: 'var(--bb-ink3)' }}>
            {all ? 'Jen nedávné' : `Dalších ${hidden}`}
          </span>
        </button>
      )}
    </div>
  );
}

function SessionRow({
  session, active, onClick, onDelete,
}: {
  session: BeyondSession;
  active: boolean;
  onClick: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="group relative flex items-center" aria-current={active ? 'true' : undefined}>
      <button
        type="button"
        className="bb-subrow w-full"
        style={{ paddingRight: 34 }}
        aria-current={active ? 'true' : undefined}
        onClick={onClick}
        title={session.title}
      >
        <span className="bb-subrow__t">
          {session.title}
        </span>
      </button>
      <button
        type="button"
        onClick={onDelete}
        title="Smazat chat"
        className="bb-subrow__x"
        aria-label="Smazat chat"
      >
        <Trash2 size={15} strokeWidth={1.8} />
      </button>
    </div>
  );
}
