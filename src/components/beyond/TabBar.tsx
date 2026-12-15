import { useEffect, useRef } from 'react';
import {
  Bot, CalendarClock, CalendarDays, Clapperboard, FolderTree, Gauge, Images, MessageSquare, Plus, TrendingUp, UserRound, Users, X,
} from './icons';

/**
 * Lišta vnitřních karet. Je vidět, až když jsou aspoň dvě, jinak by jen brala
 * místo. Prostřední tlačítko myši kartu zavře.
 */

const ICON: Record<string, typeof Gauge> = {
  velin: Gauge,
  board: Users,
  client: UserRound,
  calls: CalendarDays,
  agent: Bot,
  files: FolderTree,
  obsah: Clapperboard,
  studio: Images,
  kpi: TrendingUp,
  rutiny: CalendarClock,
  chat: MessageSquare,
};

export default function TabBar({
  tabs, activeId, onSelect, onClose, onNew,
}: {
  tabs: { id: string; kind: string; label: string }[];
  activeId: string;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onNew: () => void;
}) {
  const active = useRef<HTMLDivElement>(null);
  useEffect(() => {
    active.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeId]);

  return (
    <div className="bb-wtabs">
      <div className="bb-wtabs__list" role="tablist" aria-label="Otevřené karty">
        {tabs.map((tab) => {
          const Icon = ICON[tab.kind] || Gauge;
          const on = tab.id === activeId;
          return (
            <div
              key={tab.id}
              ref={on ? active : undefined}
              className="bb-wtab"
              data-on={on ? 'true' : undefined}
              onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); }}
              onAuxClick={(event) => { if (event.button === 1) onClose(tab.id); }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={on}
                className="bb-wtab__b"
                title={tab.label}
                onClick={() => onSelect(tab.id)}
              >
                <Icon size={14} strokeWidth={1.8} />
                <span>{tab.label}</span>
              </button>
              <button type="button" className="bb-wtab__x" aria-label={`Zavřít kartu ${tab.label}`} onClick={() => onClose(tab.id)}>
                <X size={12} strokeWidth={2} />
              </button>
            </div>
          );
        })}
      </div>
      <button type="button" className="bb-ib" aria-label="Nová karta" title="Nová karta" onClick={onNew}>
        <Plus size={16} strokeWidth={1.8} />
      </button>
    </div>
  );
}
