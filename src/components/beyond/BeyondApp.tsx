import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import BeyondShell from './BeyondShell';
import BeyondWelcome from './BeyondWelcome';
import BeyondChat from './BeyondChat';
import BeyondFilePreview from './BeyondFilePreview';
import BeyondHtmlCanvas from './BeyondHtmlCanvas';
import { SettingsLayer } from './BeyondSettings';
import AskHost from './ui/AskHost';
import VelinPage from './velin/VelinPage';
import ClientBoard from './velin/ClientBoard';
import ClientDetail from './velin/ClientDetail';
import CallsPage from './velin/CallsPage';
import AgentPage from './velin/AgentPage';
import FilesPage from './files/FilesPage';
import ScreenBoundary from './ScreenBoundary';
import BeyondClaudeLogin from './BeyondClaudeLogin';
import Toaster from './ui/Toaster';
import PlannerPage from './velin/PlannerPage';
import StudioPage from './velin/StudioPage';
import KpiPage from './velin/KpiPage';
import RutinyPage from './velin/RutinyPage';
import { useBeyondClients, type BeyondClient } from './useBeyondClients';
import { UNIVERSAL_SLUG } from './beyondSessionsApi';
import { useBeyondSessions } from './useBeyondSessions';
import { PaneContext } from './PaneContext';
import { useTabs } from './useTabs';
import TabBar from './TabBar';
import HeadGrid from './bits/HeadGrid';

/**
 * Beyond Brain — top-level app surface (v2).
 *
 * The URL is the single source of truth for which chat is open, so every chat
 * has its own shareable / refreshable address:
 *   /                    → Welcome
 *   /c/<client-slug>     → that client's chat (resumes its active session)
 *   /c/new               → a fresh universal ("+ Nový chat") sandbox
 *   /c/new/<uuid>        → a specific universal session
 *
 * BeyondApp is mounted by the catch-all route and never unmounts, so it parses
 * `location.pathname` itself (rather than using nested <Route> elements, which
 * would remount it on every param change and drop in-flight chat state).
 *
 * No tabs (Files / Source Control / Plugins / Settings) — those legacy surfaces
 * are skipped per VISION.md.
 */

// URL segment used for the universal sandbox (prettier than `__universal__`).
const UNIVERSAL_SEG = 'new';

type ParsedRoute = { slug: string | null; uuid: string | null };

/**
 * Which surface the URL points at.
 *
 * `/` is the velín, not the chat: the point of opening this app in the morning
 * is to see what needs attention, and a blank prompt cannot tell you that. The
 * chat keeps its own address and every one of its routes unchanged.
 */
type View =
  | { kind: 'velin' }
  | { kind: 'board' }
  | { kind: 'client'; slug: string }
  | { kind: 'calls' }
  | { kind: 'agent' }
  | { kind: 'files'; path: string | null }
  | { kind: 'obsah'; card: string | null }
  | { kind: 'studio' }
  | { kind: 'kpi' }
  | { kind: 'rutiny' }
  | { kind: 'chat' };

function parseView(pathname: string): View {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length === 0) return { kind: 'velin' };
  if (parts[0] === 'klienti') return { kind: 'board' };
  if (parts[0] === 'hovory') return { kind: 'calls' };
  if (parts[0] === 'agent') return { kind: 'agent' };
  if (parts[0] === 'obsah') return { kind: 'obsah', card: parts[1] ? decodeURIComponent(parts[1]) : null };
  if (parts[0] === 'stories') return { kind: 'studio' };
  if (parts[0] === 'kpi') return { kind: 'kpi' };
  if (parts[0] === 'rutiny') return { kind: 'rutiny' };
  if (parts[0] === 'soubory') {
    const rest = parts.slice(1).map((p) => decodeURIComponent(p)).join('/');
    return { kind: 'files', path: rest || null };
  }
  if (parts[0] === 'klient' && parts[1]) return { kind: 'client', slug: decodeURIComponent(parts[1]) };
  return { kind: 'chat' };
}

/** Parse `/c/<slug>[/<uuid>]` out of a pathname (basename already stripped). */
function parseBeyondPath(pathname: string): ParsedRoute {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] !== 'c' || parts.length < 2) return { slug: null, uuid: null };
  const rawSlug = decodeURIComponent(parts[1]);
  const slug = rawSlug === UNIVERSAL_SEG ? UNIVERSAL_SLUG : rawSlug;
  const uuid = parts[2] ? decodeURIComponent(parts[2]) : null;
  return { slug, uuid };
}

/** Build the path for a given chat. */
function pathForChat(slug: string, uuid?: string | null): string {
  const seg = slug === UNIVERSAL_SLUG ? UNIVERSAL_SEG : encodeURIComponent(slug);
  return uuid ? `/c/${seg}/${encodeURIComponent(uuid)}` : `/c/${seg}`;
}

export default function BeyondApp() {
  const location = useLocation();
  const { tabs, activeId, go: navigate, gesture, select, openTab, close, repath, setTitle } = useTabs();
  const { sessions } = useBeyondSessions(UNIVERSAL_SLUG);
  const { clients } = useBeyondClients();

  const view = useMemo(() => parseView(location.pathname), [location.pathname]);

  const { slug: activeSlug, uuid: routeUuid } = useMemo(
    () => parseBeyondPath(location.pathname),
    [location.pathname],
  );

  // The prompt typed on the Welcome screen, carried into the chat we route to.
  const [initialPrompt, setInitialPrompt] = useState<string | undefined>(undefined);
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  // The machine's Claude login ran out: a terminal with `claude /login`, opened
  // from Settings or from the toast the chat shows when a turn fails on auth.
  const [claudeLogin, setClaudeLogin] = useState(false);
  // On a phone the keyboard shrinks the visual viewport but not the layout one;
  // follow the visual one so the composer stays above the keyboard, and keep
  // the page itself from scrolling away.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const fit = () => {
      document.documentElement.style.setProperty('--bb-vh', `${Math.round(vv.height)}px`);
      document.documentElement.style.setProperty('--bb-vt', `${Math.round(vv.offsetTop)}px`);
    };
    fit();
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    return () => {
      vv.removeEventListener('resize', fit);
      vv.removeEventListener('scroll', fit);
      document.documentElement.style.removeProperty('--bb-vh');
      document.documentElement.style.removeProperty('--bb-vt');
    };
  }, []);
  useEffect(() => {
    const open = () => setClaudeLogin(true);
    window.addEventListener('beyond:open-claude-login', open);
    return () => window.removeEventListener('beyond:open-claude-login', open);
  }, []);
  const [htmlDoc, setHtmlDoc] = useState<{ html: string; title?: string } | null>(null);
  const [settings, setSettings] = useState<{ open: boolean; section?: string }>({ open: false });
  // Which session the mounted chat actually has open, announced by BeyondChat
  // (`beyond:chat-open`). The sidebar ticks a row from this, and only while
  // the chat is the screen in front, so another screen never looks like a
  // chat and a fresh chat never ticks the one before it.
  const [openChat, setOpenChat] = useState<{ slug: string; uuid: string | null }>({ slug: '', uuid: null });
  // Bumped by "+ Nový chat". The fresh chat is keyed by this instead of the
  // history entry, so coming back to the chat from another screen returns to
  // the one in progress rather than starting over.
  const [freshEpoch, setFreshEpoch] = useState(0);
  // The inner tab whose chat is mounted.
  const chatTab = useRef<string | null>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const d = (e as CustomEvent<{ slug?: string; uuid?: string | null }>).detail;
      if (!d || typeof d.slug !== 'string') return;
      setOpenChat({ slug: d.slug, uuid: d.uuid ?? null });
      // A fresh chat got its id: its tab remembers it, so coming back to the
      // tab opens this conversation and not an empty one.
      if (d.slug === UNIVERSAL_SLUG && d.uuid && chatTab.current) {
        repath(chatTab.current, pathForChat(UNIVERSAL_SLUG), pathForChat(UNIVERSAL_SLUG, d.uuid));
      }
    };
    window.addEventListener('beyond:chat-open', onOpen);
    return () => window.removeEventListener('beyond:chat-open', onOpen);
  }, [repath]);

  // Sidebar file tree (and clickable chat paths) dispatch `beyond:open-file`
  // with a repo-relative or absolute path; we surface a slide-in preview sheet.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<{ path?: string }>).detail;
      if (detail && typeof detail.path === 'string') {
        setPreviewPath(detail.path);
      }
    };
    const onClose = () => setPreviewPath(null);
    window.addEventListener('beyond:open-file', onOpen);
    window.addEventListener('beyond:close-file', onClose);
    return () => {
      window.removeEventListener('beyond:open-file', onOpen);
      window.removeEventListener('beyond:close-file', onClose);
    };
  }, []);

  // Broadcast the document panel's open state so the chat header "Canvas" pill
  // can reflect it and remember the last opened artifact.
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('beyond:file-preview-state', {
        detail: { open: Boolean(previewPath), path: previewPath },
      }),
    );
  }, [previewPath]);

  // An HTML/SVG code block in a chat answer dispatches `beyond:open-html` with
  // the raw markup; surface it as a live visual page in the canvas panel.
  useEffect(() => {
    const onOpenHtml = (e: Event) => {
      const detail = (e as CustomEvent<{ html?: string; title?: string }>).detail;
      if (detail && typeof detail.html === 'string' && detail.html.trim()) {
        setHtmlDoc({ html: detail.html, title: detail.title });
      }
    };
    window.addEventListener('beyond:open-html', onOpenHtml);
    return () => window.removeEventListener('beyond:open-html', onOpenHtml);
  }, []);

  // Nastavení je jedno místo; konektory jsou jedna z jeho oblastí.
  useEffect(() => {
    const onSettings = (e: Event) => setSettings({ open: true, section: (e as CustomEvent<{ section?: string } | null>).detail?.section });
    const onConnectors = () => setSettings({ open: true, section: 'konektory' });
    window.addEventListener('beyond:open-settings', onSettings);
    window.addEventListener('beyond:open-connectors', onConnectors);
    return () => {
      window.removeEventListener('beyond:open-settings', onSettings);
      window.removeEventListener('beyond:open-connectors', onConnectors);
    };
  }, []);
  const closeSettings = useCallback(() => setSettings({ open: false }), []);

  const handleSelectClient = useCallback(
    (slug: string) => {
      setInitialPrompt(undefined);
      navigate(pathForChat(slug));
    },
    [navigate],
  );

  const handleWelcomePrompt = useCallback(
    (prompt: string) => {
      // Tiny heuristic: if any active client's first name appears in the
      // prompt, focus that client's chat. Otherwise fall through to a fresh
      // universal sandbox chat so the prompt never gets stranded on welcome.
      const lowered = prompt.toLowerCase();
      const match = (clients || []).find((c: BeyondClient) =>
        lowered.includes(c.name.split(' ')[0].toLowerCase()),
      );
      setInitialPrompt(prompt);
      navigate(pathForChat(match ? match.slug : UNIVERSAL_SLUG));
    },
    [clients, navigate],
  );

  const handleOpenUniversalChat = useCallback(() => {
    setInitialPrompt(undefined);
    // A brand-new chat: bump the epoch so the key changes and BeyondChat
    // remounts into a clean session, even from /c/new.
    // A new tab has a key of its own, so it starts clean without the bump.
    if (!gesture.current) setFreshEpoch((n) => n + 1);
    navigate(pathForChat(UNIVERSAL_SLUG));
  }, [navigate, gesture]);

  /** The Chat item in the sidebar: back to the chat that is open, not a new one. */
  const handleReturnToChat = useCallback(() => {
    setInitialPrompt(undefined);
    if (openChat.slug && openChat.slug !== UNIVERSAL_SLUG) {
      navigate(pathForChat(openChat.slug));
      return;
    }
    navigate(pathForChat(UNIVERSAL_SLUG, openChat.uuid));
  }, [navigate, openChat]);

  const handleSwitchUniversalSession = useCallback(
    (uuid: string) => {
      setInitialPrompt(undefined);
      navigate(pathForChat(UNIVERSAL_SLUG, uuid));
    },
    [navigate],
  );

  const handleGoHome = useCallback(() => {
    setInitialPrompt(undefined);
    navigate('/');
  }, [navigate]);

  const activeClient = useMemo(() => {
    if (!activeSlug) return null;
    if (activeSlug === UNIVERSAL_SLUG) {
      return { slug: UNIVERSAL_SLUG, name: 'Nový chat', week: null };
    }
    const fromApi = (clients || []).find((c: BeyondClient) => c.slug === activeSlug);
    if (fromApi) {
      return { slug: fromApi.slug, name: fromApi.name, week: fromApi.week };
    }
    // Fallback for when the API hasn't loaded yet but a slug is in the URL.
    return { slug: activeSlug, name: prettifySlug(activeSlug), week: null };
  }, [activeSlug, clients]);

  // Which session this mount should resume:
  //  - universal: pinned to the routed uuid, or { uuid: null } for a fresh start
  //  - client:    undefined → follow the server-side active session
  const sessionOverride = useMemo<{ uuid: string | null } | undefined>(() => {
    if (activeSlug === UNIVERSAL_SLUG) return { uuid: routeUuid };
    return undefined;
  }, [activeSlug, routeUuid]);

  // Page transition key. A client is keyed by slug (one chat per client, resumes
  // its active session). A universal session is keyed by its uuid. A *fresh*
  // universal chat (no uuid) is keyed by the history entry's key, so each
  // "+ Nový chat" — even back-to-back to the same /c/new path — remounts into a
  // clean session, while sending a message mid-chat does not remount it.
  const viewKey =
    view.kind !== 'chat'
      ? screenKey(view)
      : !activeClient
        ? 'welcome'
        : activeClient.slug !== UNIVERSAL_SLUG
          ? `chat:${activeClient.slug}`
          : routeUuid
            ? `universal:${routeUuid}`
            : `universal:fresh:${activeId}:${freshEpoch}`;

  // The chat stays mounted while another screen is open, so a reply that
  // is still arriving keeps arriving and the spinner, the streamed words
  // and the composer draft are all there on return. It only remounts when
  // the person opens a different chat.
  const chatKey = view.kind === 'chat' && activeClient ? viewKey : null;
  const [mountedChat, setMountedChat] = useState<{ key: string; client: NonNullable<typeof activeClient>; sessionOverride: typeof sessionOverride; initialPrompt: string | undefined } | null>(null);
  useEffect(() => {
    if (!chatKey || !activeClient) return;
    chatTab.current = activeId;
    setMountedChat((prev) => {
      if (!prev) return { key: chatKey, client: activeClient, sessionOverride, initialPrompt };
      // The chat already showing this very session stays mounted: a session
      // that was started fresh gets its uuid into the URL without throwing
      // away the reply that is still arriving.
      const sameSession =
        prev.key === chatKey
        || (prev.client.slug === UNIVERSAL_SLUG
          && activeClient.slug === UNIVERSAL_SLUG
          && openChat.slug === UNIVERSAL_SLUG
          && Boolean(openChat.uuid)
          && chatKey === `universal:${openChat.uuid}`);
      if (!sameSession) return { key: chatKey, client: activeClient, sessionOverride, initialPrompt };
      return prev.client.name === activeClient.name ? prev : { ...prev, client: activeClient };
    });
  }, [chatKey, activeClient, sessionOverride, initialPrompt, openChat, activeId]);
  const chatVisible = view.kind === 'chat' && Boolean(activeClient);

  // Comments sent from a note go into the chat the person is already in, so
  // the agent has the whole conversation behind them; only when no chat is
  // open do they start a new one.
  useEffect(() => {
    const onSend = (e: Event) => {
      const text = (e as CustomEvent<{ text?: string }>).detail?.text;
      if (!text) return;
      setPreviewPath(null);
      if (mountedChat) {
        handleReturnToChat();
        window.dispatchEvent(new CustomEvent('beyond:chat-send', { detail: { text } }));
        return;
      }
      setInitialPrompt(text);
      setFreshEpoch((n) => n + 1);
      navigate(pathForChat(UNIVERSAL_SLUG));
    };
    window.addEventListener('beyond:send-to-chat', onSend);
    return () => window.removeEventListener('beyond:send-to-chat', onSend);
  }, [mountedChat, handleReturnToChat, navigate]);

  const openClient = useCallback((slug: string) => navigate(`/klient/${encodeURIComponent(slug)}`), [navigate]);
  const openBoard = useCallback(() => navigate('/klienti'), [navigate]);
  const openCalls = useCallback(() => navigate('/hovory'), [navigate]);
  const openAgent = useCallback(() => navigate('/agent'), [navigate]);
  const openObsah = useCallback(() => navigate('/obsah'), [navigate]);
  const openCard = useCallback((id: string | null) => navigate(id ? `/obsah/${encodeURIComponent(id)}` : '/obsah'), [navigate]);
  const openStudio = useCallback(() => navigate('/stories'), [navigate]);
  const openKpi = useCallback(() => navigate('/kpi'), [navigate]);
  const openRutiny = useCallback(() => navigate('/rutiny'), [navigate]);
  const openFiles = useCallback(
    (p?: string | null) => navigate(p ? `/soubory/${p.split('/').map(encodeURIComponent).join('/')}` : '/soubory'),
    [navigate],
  );

  // A tab's screen is built on its first visit and then kept, so a filter, a
  // scroll position or a half written text is there when you come back.
  const seen = useRef(new Set<string>());
  useEffect(() => { seen.current.add(activeId); }, [activeId]);

  const renderScreen = (shown: View, tabId: string): ReactNode => {
    switch (shown.kind) {
      case 'velin':
        return <VelinPage onOpenClient={openClient} onOpenCalls={openCalls} onOpenChat={handleOpenUniversalChat} />;
      case 'board':
        return <ClientBoard onOpenClient={openClient} />;
      case 'client':
        return <ClientDetail slug={shown.slug} onBack={openBoard} onOpenChat={handleSelectClient} />;
      case 'calls':
        return <CallsPage onOpenClient={openClient} />;
      case 'agent':
        return <AgentPage />;
      case 'files':
        return <FilesPage path={shown.path} onOpen={openFiles} />;
      case 'obsah':
        return <ObsahScreen card={shown.card} tabId={tabId} onCard={openCard} onTitle={setTitle} onOpenStudio={openStudio} onOpenClient={openClient} />;
      case 'studio':
        return <StudioPage />;
      case 'kpi':
        return <KpiPage />;
      case 'rutiny':
        return <RutinyPage />;
      default:
        return <BeyondWelcome onSubmit={(message) => handleWelcomePrompt(message)} onNewChat={handleOpenUniversalChat} />;
    }
  };

  /** What a tab is called in the bar. */
  const describe = (path: string, title?: string): { kind: string; label: string } => {
    const shown = parseView(path);
    if (shown.kind === 'client') return { kind: 'client', label: clients?.find((c) => c.slug === shown.slug)?.name || prettifySlug(shown.slug) };
    if (shown.kind === 'files') return { kind: 'files', label: shown.path?.split('/').pop() || 'Soubory' };
    if (shown.kind === 'obsah') return { kind: 'obsah', label: (shown.card && title) || 'Obsah' };
    if (shown.kind === 'chat') {
      const { slug, uuid } = parseBeyondPath(path);
      if (slug && slug !== UNIVERSAL_SLUG) return { kind: 'chat', label: clients?.find((c) => c.slug === slug)?.name || prettifySlug(slug) };
      return { kind: 'chat', label: (uuid && sessions.find((x) => x.uuid === uuid)?.title) || 'Nový chat' };
    }
    return { kind: shown.kind, label: SCREEN_LABEL[shown.kind] };
  };

  return (
    <BeyondShell
      tabs={tabs.length > 1 ? (
        <TabBar
          tabs={tabs.map((t) => ({ id: t.id, ...describe(t.path, t.title) }))}
          activeId={activeId}
          onSelect={select}
          onClose={close}
          onNew={() => openTab('/')}
        />
      ) : null}
      section={view.kind}
      screen={chatVisible ? 'chat' : screenKey(view)}
      onGoHome={handleGoHome}
      onOpenBoard={openBoard}
      onOpenCalls={openCalls}
      onOpenAgent={openAgent}
      onOpenFiles={() => openFiles(null)}
      onOpenObsah={openObsah}
      onOpenStudio={openStudio}
      onOpenKpi={openKpi}
      onOpenRutiny={openRutiny}
      onOpenUniversalChat={handleOpenUniversalChat}
      onReturnToChat={handleReturnToChat}
      onSwitchUniversalSession={handleSwitchUniversalSession}
      openSessionUuid={view.kind === 'chat' && openChat.slug === UNIVERSAL_SLUG ? openChat.uuid : null}
    >
      {mountedChat && (
        <div className="h-full w-full" hidden={!chatVisible} data-screen="chat">
          <ScreenBoundary name="chat">
          <BeyondChat
            key={mountedChat.key}
            client={mountedChat.client}
            initialPrompt={mountedChat.initialPrompt}
            sessionOverride={mountedChat.sessionOverride}
          />
          </ScreenBoundary>
        </div>
      )}
      {tabs.filter((tab) => tab.id === activeId || seen.current.has(tab.id)).map((tab) => (
        <TabPane key={tab.id} active={tab.id === activeId} view={parseView(tab.path)} path={tab.path}>
          {(shown) => renderScreen(shown, tab.id)}
        </TabPane>
      ))}

      {claudeLogin && (
        <BeyondClaudeLogin onClose={() => setClaudeLogin(false)} />
      )}

      <AnimatePresence>
        {previewPath && (
          <BeyondFilePreview
            path={previewPath}
            onClose={() => setPreviewPath(null)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {htmlDoc && (
          <BeyondHtmlCanvas
            html={htmlDoc.html}
            title={htmlDoc.title}
            onClose={() => setHtmlDoc(null)}
          />
        )}
      </AnimatePresence>

      <SettingsLayer open={settings.open} section={settings.section} onClose={closeSettings} />
      <AskHost />

      <Toaster />
    </BeyondShell>
  );
}

const SCREEN_LABEL: Record<Exclude<View['kind'], 'client' | 'files' | 'obsah' | 'chat'>, string> = {
  velin: 'Velín',
  board: 'Klienti',
  calls: 'Hovory',
  agent: 'Agent',
  studio: 'Stories',
  kpi: 'KPI',
  rutiny: 'Rutiny',
};

/** Screens with the same key share one mount; a different key fades in. */
function screenKey(view: View): string {
  return view.kind === 'client' ? `client:${view.slug}` : view.kind === 'chat' ? 'welcome' : view.kind;
}

/** Plochy s velkým nadpisem, mřížka v rohu patří k němu. */
const GRIDDED = new Set<View['kind']>(['velin', 'board', 'client', 'calls', 'agent', 'kpi', 'rutiny', 'obsah']);

/** Mřížka je pod všemi obrazovkami jedna, s nadpisem proto odjíždí ručně. */
function slideGrid(surface: HTMLElement, scrolled: EventTarget) {
  const grid = surface.querySelector<HTMLElement>(':scope > .bb-grid');
  if (!grid || !(scrolled instanceof HTMLElement) || !scrolled.classList.contains('bb-vel')) return;
  grid.style.transform = `translateY(${-scrolled.scrollTop}px)`;
}

/** One inner tab. The chat is not in here: there is one, kept by BeyondApp. */
function TabPane({ active, view, path, children }: { active: boolean; view: View; path: string; children: (view: View) => ReactNode }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const pane = useMemo(() => ({ active, el }), [active, el]);
  const isChat = view.kind === 'chat' && Boolean(parseBeyondPath(path).slug);
  return (
    <div className="bb-pane" ref={setEl} hidden={!active || isChat}>
      <PaneContext.Provider value={pane}>
        <AnimatePresence mode="wait" initial={false}>
          {!isChat && (
            <motion.div
              key={screenKey(view)}
              data-screen={screenKey(view)}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] } }}
              exit={{ opacity: 0, transition: { duration: 0.09, ease: 'easeOut' } }}
              className="bb-surface"
              onScrollCapture={(event) => slideGrid(event.currentTarget, event.target)}
            >
              {GRIDDED.has(view.kind) && <HeadGrid />}
              <ScreenBoundary name={view.kind}>{children(view)}</ScreenBoundary>
            </motion.div>
          )}
        </AnimatePresence>
      </PaneContext.Provider>
    </div>
  );
}

function ObsahScreen({
  card, tabId, onCard, onTitle, onOpenStudio, onOpenClient,
}: {
  card: string | null;
  tabId: string;
  onCard: (id: string | null) => void;
  onTitle: (tabId: string, title: string | undefined) => void;
  onOpenStudio: () => void;
  onOpenClient: (slug: string) => void;
}) {
  const handleTitle = useCallback((title: string | null) => onTitle(tabId, title ?? undefined), [onTitle, tabId]);
  return <PlannerPage cardId={card} onCard={onCard} onCardTitle={handleTitle} onOpenStudio={onOpenStudio} onOpenClient={onOpenClient} />;
}

function prettifySlug(slug: string): string {
  return slug
    .split('-')
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}
