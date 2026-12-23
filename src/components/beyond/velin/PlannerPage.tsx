import { useCallback, useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { createPortal } from 'react-dom';

import { Planner, type PanelProps } from '../../../planner/Planner';
import type { Request } from '../../../planner/model';
import { authenticatedFetch } from '../../../utils/api';
import { usePane } from '../PaneContext';
import { ExpandIcon } from '../BeyondFilePreview';
import ObsahPage from './ObsahPage';
import { fetchObsah, type ObsahItem } from './api';
import { usePolled } from './bits';

const WIDE_KEY = 'bb.planner.wide';
const readWide = () => {
  try {
    return localStorage.getItem(WIDE_KEY) === '1';
  } catch {
    return false;
  }
};

/**
 * Detail karty na webu: panel zprava, Esc nebo klik vedle ho zavře. Detail
 * obsahu jde roztáhnout přes celou plochu a volba se pamatuje. Levé menu
 * a lišta karet zůstávají vidět, aby šlo mezi věcmi přepínat.
 */
function SidePanel({ title, onClose, expandable, children }: PanelProps) {
  const pane = usePane();
  const [wideOn, setWideOn] = useState(readWide);
  const wide = Boolean(expandable) && wideOn;
  const toggle = () => {
    setWideOn(!wideOn);
    try {
      localStorage.setItem(WIDE_KEY, wideOn ? '0' : '1');
    } catch {
      /* volba vydrží do zavření karty */
    }
  };
  useEffect(() => {
    if (!pane.active) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, pane.active]);
  const panel = (
    <div className={`pl-panel-root${pane.el ? ' is-pane' : ''}${wide ? ' is-wide' : ''}`}>
      <div className="pl-panel-scrim" onClick={onClose} />
      <div className="pl-panel" role="dialog" aria-modal="true" aria-label={title}>
        <header className="pl-panel-head">
          <span>{title}</span>
          {expandable ? (
            <button
              type="button"
              className="pl-icon pl-panel-wide"
              aria-label={wide ? 'Zmenšit do panelu' : 'Na celou obrazovku'}
              title={wide ? 'Zmenšit do panelu' : 'Na celou obrazovku'}
              onClick={toggle}
            >
              <ExpandIcon wide={wide} />
            </button>
          ) : null}
          <button type="button" className="pl-icon" aria-label="Zavřít" onClick={onClose}>
            <X size={18} />
          </button>
        </header>
        <div className="pl-panel-body">{children}</div>
      </div>
    </div>
  );
  return pane.el ? createPortal(panel, pane.el) : panel;
}

const request: Request = async <T,>(path: string, options: { method?: string; body?: unknown } = {}) => {
  const res = await authenticatedFetch(path, {
    method: options.method || 'GET',
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `Server odpověděl ${res.status}`);
  return data as T;
};

/** Obsah: náš plán publikací a vedle něj to, co navrhl brain. */
export default function PlannerPage({
  cardId,
  onCard,
  onCardTitle,
  onOpenStudio,
  onOpenClient,
}: {
  cardId: string | null;
  onCard: (id: string | null) => void;
  onCardTitle: (title: string | null) => void;
  onOpenStudio: () => void;
  onOpenClient: (slug: string) => void;
}) {
  const { active } = usePane();
  const load = useCallback(() => fetchObsah(), []);
  const obsah = usePolled<{ items: ObsahItem[] }>(load, 60_000);
  const count = useMemo(() => (obsah.data?.items || []).filter((i) => i.state === 'navrh').length, [obsah.data]);
  return (
    <div className="bb-vel">
      <div className="bb-vel__in pl-wide">
        <header className="bb-vel__head">
          <div>
            <h1 className="bb-vel__title">Obsah</h1>
            <p className="bb-vel__sub">Co točíme, co se stříhá a kdy to vychází</p>
          </div>
        </header>
        <Planner
          request={request}
          draggable
          Panel={SidePanel}
          active={active}
          cardId={cardId}
          onCard={onCard}
          onCardTitle={onCardTitle}
          proposalCount={count}
          proposals={<ObsahPage onOpenStudio={onOpenStudio} onOpenClient={onOpenClient} />}
        />
      </div>
    </div>
  );
}
