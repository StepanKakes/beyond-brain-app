import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

/**
 * Karty uvnitř appky.
 *
 * Adresa v prohlížeči je pořád adresa toho, co je vidět. Každý záznam historie
 * si k ní nese id karty, takže Zpět vrátí i kartu, ve které to bylo. Obyčejný
 * klik mění aktivní kartu, Cmd nebo Ctrl klik otevře novou na pozadí jako
 * v prohlížeči, se Shiftem na ni rovnou přepne.
 */
export type AppTab = { id: string; path: string; title?: string };

const KEY = 'beyond:tabs';
const newId = () => Math.random().toString(36).slice(2, 9);

function readStored(): AppTab[] {
  // Sezení má přednost: dvě okna prohlížeče si karty navzájem nepřepisují.
  for (const storage of ['sessionStorage', 'localStorage'] as const) {
    try {
      const list = JSON.parse(window[storage].getItem(KEY) || 'null') as AppTab[] | null;
      if (Array.isArray(list)) {
        const tabs = list.filter((t) => t && typeof t.id === 'string' && typeof t.path === 'string');
        if (tabs.length) return tabs;
      }
    } catch {
      /* bez úložiště začneme s jednou kartou */
    }
  }
  return [];
}

function initial(pathname: string, stateTab: string | undefined): { tabs: AppTab[]; active: string } {
  const stored = readStored();
  const hit = stored.find((t) => t.id === stateTab) || stored.find((t) => t.path === pathname);
  if (hit) return { tabs: stored, active: hit.id };
  const tab = { id: newId(), path: pathname };
  return { tabs: stored.length > 1 ? [...stored, tab] : [tab], active: tab.id };
}

type Gesture = 'tab' | 'background' | null;

/** Jak se právě kliklo. Platí jen po dobu obsluhy toho kliku. */
function useClickGesture() {
  const gesture = useRef<Gesture>(null);
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      gesture.current = event.metaKey || event.ctrlKey ? (event.shiftKey ? 'tab' : 'background') : null;
      if (gesture.current) window.setTimeout(() => { gesture.current = null; }, 0);
    };
    // Prostřední tlačítko v levém menu dělá totéž, co Cmd klik.
    const onAux = (event: MouseEvent) => {
      if (event.button !== 1) return;
      const row = (event.target as HTMLElement).closest?.('.bb-row, .bb-subrow');
      if (!row) return;
      event.preventDefault();
      row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    };
    window.addEventListener('click', onClick, true);
    window.addEventListener('auxclick', onAux);
    return () => {
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('auxclick', onAux);
    };
  }, []);
  return gesture;
}

export function useTabs() {
  const navigate = useNavigate();
  const location = useLocation();
  const stateTab = (location.state as { tab?: string } | null)?.tab;
  const [state, setState] = useState(() => initial(location.pathname, stateTab));
  const gesture = useClickGesture();

  // Co je vidět, určuje adresa; uložený stav ji jen dohání.
  const activeId = state.tabs.some((t) => t.id === stateTab) ? (stateTab as string) : state.active;
  const tabs = useMemo(
    () => state.tabs.map((t) => (t.id === activeId && t.path !== location.pathname ? { ...t, path: location.pathname } : t)),
    [state.tabs, activeId, location.pathname],
  );
  useEffect(() => {
    const path = location.pathname;
    setState((s) => {
      const tab = s.tabs.find((t) => t.id === activeId);
      if (!tab || (tab.path === path && s.active === activeId)) return s;
      return { active: activeId, tabs: tab.path === path ? s.tabs : s.tabs.map((t) => (t === tab ? { ...t, path } : t)) };
    });
  }, [location.pathname, activeId]);
  useEffect(() => {
    const json = JSON.stringify(tabs);
    try {
      sessionStorage.setItem(KEY, json);
      localStorage.setItem(KEY, json);
    } catch {
      /* bez úložiště karty vydrží do zavření okna */
    }
  }, [tabs]);

  const live = useRef({ tabs, activeId });
  live.current = { tabs, activeId };

  const select = useCallback(
    (id: string) => {
      const tab = live.current.tabs.find((t) => t.id === id);
      if (tab && id !== live.current.activeId) navigate(tab.path, { state: { tab: id } });
    },
    [navigate],
  );

  const openTab = useCallback(
    (path: string, background = false) => {
      const tab = { id: newId(), path };
      const after = live.current.activeId;
      setState((s) => {
        const at = s.tabs.findIndex((t) => t.id === after);
        return { ...s, tabs: [...s.tabs.slice(0, at + 1), tab, ...s.tabs.slice(at + 1)] };
      });
      if (!background) navigate(path, { state: { tab: tab.id } });
    },
    [navigate],
  );

  /** Navigace z obrazovek: podle kliku mění aktivní kartu, nebo otevře novou. */
  const go = useCallback(
    (path: string) => {
      if (gesture.current) openTab(path, gesture.current === 'background');
      else navigate(path, { state: { tab: live.current.activeId } });
    },
    [gesture, navigate, openTab],
  );

  const close = useCallback(
    (id: string) => {
      const { tabs: list, activeId: active } = live.current;
      if (list.length < 2) return;
      const at = list.findIndex((t) => t.id === id);
      const rest = list.filter((t) => t.id !== id);
      if (id !== active) {
        setState((s) => ({ ...s, tabs: s.tabs.filter((t) => t.id !== id) }));
        return;
      }
      const next = rest[Math.min(at, rest.length - 1)];
      setState({ tabs: rest, active: next.id });
      navigate(next.path, { replace: true, state: { tab: next.id } });
    },
    [navigate],
  );

  /** Karta dostala přesnější adresu (nový chat své id), obsah zůstává stejný. */
  const repath = useCallback(
    (id: string, from: string, to: string) => {
      const tab = live.current.tabs.find((t) => t.id === id);
      if (!tab || tab.path !== from) return;
      if (id === live.current.activeId) navigate(to, { replace: true, state: { tab: id } });
      else setState((s) => ({ ...s, tabs: s.tabs.map((t) => (t.id === id ? { ...t, path: to } : t)) }));
    },
    [navigate],
  );

  const setTitle = useCallback((id: string, title: string | undefined) => {
    setState((s) => {
      const tab = s.tabs.find((t) => t.id === id);
      if (!tab || tab.title === title) return s;
      return { ...s, tabs: s.tabs.map((t) => (t.id === id ? { ...t, title } : t)) };
    });
  }, []);

  return { tabs, activeId, go, gesture, select, openTab, close, repath, setTitle };
}
