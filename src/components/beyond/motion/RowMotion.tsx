import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

import { burst, calm, crumble, fold, restore, ticked, unfold } from './rows';

/** Tolik řádků naráz už není nový řádek, ale nový obsah. */
const MOST_FRESH = 4;
/** Fajfka a přeškrtnutí se stihnou přečíst, teprve pak se řádek složí. */
const TICK_MS = 460;

type Arrivals = { queue: HTMLElement[] };
const RowsContext = createContext<Arrivals | null>(null);

/**
 * Seznam, ve kterém se nový řádek rozevře. První načtení a přepnutí pohledu
 * nový řádek nejsou, `view` proto říká, na co se člověk zrovna dívá.
 */
export function RowMotion({ view, ready, children }: { view: string; ready: boolean; children: ReactNode }) {
  const [arrivals] = useState<Arrivals>(() => ({ queue: [] }));
  const seen = useRef<string | null>(null);
  useLayoutEffect(() => {
    const fresh = arrivals.queue.splice(0);
    if (ready && seen.current === view && fresh.length <= MOST_FRESH) fresh.forEach(unfold);
    seen.current = ready ? view : null;
  });
  return <RowsContext.Provider value={arrivals}>{children}</RowsContext.Provider>;
}

export type RowLeave = {
  ref: RefObject<HTMLDivElement>;
  /** Právě se odškrtává, řádek ukazuje fajfku a přeškrtnutí. */
  ticking: boolean;
  /** Přehraje odškrtnutí a složí řádek. */
  tick: (mark: HTMLElement | null) => Promise<void>;
  crumble: () => Promise<void>;
  fold: () => Promise<void>;
};

export function useRow(): RowLeave {
  const ref = useRef<HTMLDivElement>(null);
  const arrivals = useContext(RowsContext);
  const [ticking, setTicking] = useState(false);

  useLayoutEffect(() => {
    if (ref.current) arrivals?.queue.push(ref.current);
  }, [arrivals]);

  // Po přehrání obvykle řádek ze seznamu zmizí. Když ne, musí být zase celý.
  const after = () => {
    const el = ref.current;
    window.setTimeout(() => {
      restore(el);
      setTicking(false);
    }, 60);
  };

  return {
    ref,
    ticking,
    tick: async (mark) => {
      ticked();
      if (calm()) return;
      setTicking(true);
      if (mark) burst(mark, getComputedStyle(mark).getPropertyValue('--c').trim() || getComputedStyle(mark).color);
      await new Promise((done) => { window.setTimeout(done, TICK_MS); });
      await fold(ref.current);
      after();
    },
    crumble: async () => {
      await crumble(ref.current);
      after();
    },
    fold: async () => {
      await fold(ref.current);
      after();
    },
  };
}
