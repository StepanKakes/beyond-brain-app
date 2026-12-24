import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

import { BRAIN, COLS, ROWS, brainGlow, clamp, easeOut, noise } from '../components/beyond/brainPixels';
import { calm } from '../components/beyond/motion/rows';
import { usePixelCanvas } from '../components/beyond/usePixelCanvas';

/** Od téhle výšky se po puštění načítá. */
const READY = 60;
const MOST = 96;
const SCATTER = 5;
const CELL = 2;
const EASE = 'height .28s cubic-bezier(.22, 1, .36, 1)';

type Pull = { height: number; loading: boolean };

/** Mozek, který se s prstem skládá z rozházených čtverečků a při načítání svítí. */
function PullBrain({ pull }: { pull: RefObject<Pull> }) {
  const canvas = usePixelCanvas({
    cols: COLS + SCATTER * 2,
    rows: ROWS + SCATTER * 2,
    cell: CELL,
    side: 0.8,
    draw: (plot, now, reduced) => {
      const { height = 0, loading = false } = pull.current || {};
      const glow = brainGlow(now);
      const done = loading || reduced ? 1 : clamp(height / READY);
      BRAIN.forEach((pixel, i) => {
        const k = easeOut(clamp((done - noise(i) * 0.35) / 0.65));
        const x = pixel[0] + SCATTER + (noise(i + 11) - 0.5) * SCATTER * 2 * (1 - k);
        const y = pixel[1] + SCATTER + (noise(i + 29) - 0.5) * SCATTER * 2 * (1 - k);
        plot(x, y, loading && !reduced ? glow(pixel) : 0.12 + 0.5 * k);
      });
    },
  });
  return (
    <canvas ref={canvas} aria-hidden="true" style={{ width: (COLS + SCATTER * 2) * CELL, height: (ROWS + SCATTER * 2) * CELL }} />
  );
}

/** Tažení seznamu dolů. Posouvá se jen mezera nad obsahem, seznam pod ní zůstává nativní. */
export function usePullRefresh(scroller: RefObject<HTMLDivElement>, onRefresh?: () => Promise<unknown>): ReactNode {
  const [shown, setShown] = useState(false);
  const pull = useRef<Pull>({ height: 0, loading: false });
  const gap = useRef<HTMLDivElement>(null);
  const action = useRef(onRefresh);
  action.current = onRefresh;
  const enabled = Boolean(onRefresh);

  useEffect(() => {
    const el = scroller.current;
    const space = gap.current;
    if (!el || !space || !enabled) return undefined;
    let start: { x: number; y: number } | null = null;
    let pulling = false;
    let hide = 0;

    const size = (height: number, smooth: boolean) => {
      pull.current.height = height;
      space.style.transition = smooth && !calm() ? EASE : 'none';
      space.style.height = `${height}px`;
    };
    const close = () => {
      size(0, true);
      window.clearTimeout(hide);
      hide = window.setTimeout(() => setShown(false), 300);
    };
    const onStart = (event: TouchEvent) => {
      pulling = false;
      start = event.touches.length === 1 && el.scrollTop <= 0 && !pull.current.loading
        ? { x: event.touches[0].clientX, y: event.touches[0].clientY }
        : null;
    };
    const onMove = (event: TouchEvent) => {
      if (!start) return;
      const down = event.touches[0].clientY - start.y;
      if (!pulling) {
        // Do strany se odsouvá řádek, nahoru se scrolluje. Ani jedno není obnovení.
        if (down <= 0 || Math.abs(event.touches[0].clientX - start.x) > down) {
          start = null;
          return;
        }
        pulling = true;
        window.clearTimeout(hide);
        setShown(true);
      }
      if (event.cancelable) event.preventDefault();
      size(MOST * (1 - Math.exp((-Math.max(0, down) * 0.55) / MOST)), false);
    };
    const onEnd = () => {
      if (!pulling) return;
      pulling = false;
      start = null;
      if (pull.current.height < READY || !action.current) {
        close();
        return;
      }
      pull.current.loading = true;
      size(READY, true);
      void action.current().catch(() => undefined).then(() => {
        pull.current.loading = false;
        close();
      });
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      window.clearTimeout(hide);
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [scroller, enabled]);

  return <div ref={gap} className="m-pull">{shown ? <PullBrain pull={pull} /> : null}</div>;
}
