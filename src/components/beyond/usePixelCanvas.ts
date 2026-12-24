import { useEffect, useRef, type RefObject } from 'react';

/** Nakreslí čtvereček na mřížce, souřadnice i strana jsou v buňkách. */
export type PlotPixel = (x: number, y: number, alpha: number) => void;

/**
 * Plátno ve dvojím rozlišení, které se kreslí jen dokud je na stránce. Barvu bere
 * z `color`, takže se přebarví s motivem. S omezeným pohybem nakreslí jeden snímek
 * a další až při změně `still`.
 */
export function usePixelCanvas({
  cols,
  rows,
  cell,
  side,
  draw,
  still,
}: {
  cols: number;
  rows: number;
  cell: number;
  side: number;
  draw: (plot: PlotPixel, seconds: number, reduced: boolean) => void;
  still?: string;
}): RefObject<HTMLCanvasElement> {
  const ref = useRef<HTMLCanvasElement>(null);
  const latest = useRef(draw);
  latest.current = draw;

  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return undefined;
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.round(cols * cell * ratio);
    canvas.height = Math.round(rows * cell * ratio);
    const edge = Math.max(1, Math.floor(cell * side * ratio));
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const plot: PlotPixel = (x, y, alpha) => {
      if (alpha <= 0) return;
      context.globalAlpha = Math.min(1, alpha);
      context.fillRect(Math.round(x * cell * ratio), Math.round(y * cell * ratio), edge, edge);
    };

    let frame = 0;
    let colourAt = -Infinity;
    const paint = (now: number) => {
      if (now - colourAt > 400) {
        context.fillStyle = getComputedStyle(canvas).color;
        colourAt = now;
      }
      context.clearRect(0, 0, canvas.width, canvas.height);
      latest.current(plot, now / 1000, reduced.matches);
      frame = reduced.matches ? 0 : requestAnimationFrame(paint);
    };
    const restart = () => {
      cancelAnimationFrame(frame);
      paint(performance.now());
    };
    restart();
    reduced.addEventListener('change', restart);
    return () => {
      cancelAnimationFrame(frame);
      reduced.removeEventListener('change', restart);
    };
  }, [cols, rows, cell, side, still]);

  return ref;
}
