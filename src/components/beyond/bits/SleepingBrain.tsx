import { useLayoutEffect, useRef, type ReactNode } from 'react';

import { BRAIN, COLS, ROWS, type Pixel } from '../brainPixels';
import { cheer, justTicked } from '../motion/rows';
import { usePixelCanvas } from '../usePixelCanvas';
import './pixel-marks.css';

const BODY = new Set(BRAIN.map(([x, y]) => `${x},${y}`));
/** Obrys bez děr: rýhy jsou jen tmavší, jinak by v nich víčka nebyla vidět. */
const HEAD: Pixel[] = Array.from({ length: ROWS }, (_, y) => {
  const row = BRAIN.filter((pixel) => pixel[1] === y).map((pixel) => pixel[0]);
  const from = Math.min(...row);
  return Array.from({ length: Math.max(...row) - from + 1 }, (_unused, i): Pixel => [from + i, y]);
}).flat();
/** Zavřené oko je oblouček dolů a kolem něj nic, jinak by ve hmotě mozku zaniklo. */
const LIDS = new Set([4, 11].flatMap((x) => [`${x},6`, `${x + 1},7`, `${x + 2},7`, `${x + 3},6`]));
const inEye = (x: number, y: number) => y >= 5 && y <= 8 && ((x >= 4 && x <= 7) || (x >= 11 && x <= 14));
const Z: Pixel[] = [[0, 0], [1, 0], [2, 0], [3, 0], [2, 1], [1, 2], [0, 3], [1, 3], [2, 3], [3, 3]];

const PAD_TOP = 7;
const PAD_RIGHT = 12;

/** Prázdná obrazovka: mozek tu spí, dokud na něj něco nečeká. */
export default function SleepingBrain({ cell = 3 }: { cell?: number }) {
  const canvas = usePixelCanvas({
    cols: COLS + PAD_RIGHT,
    rows: ROWS + PAD_TOP + 1,
    cell,
    side: 0.84,
    fps: 20,
    draw: (plot, now, reduced) => {
      const breath = reduced ? 0 : Math.sin(now * 1.3);
      const lift = PAD_TOP + 0.35 - breath * 0.35;
      for (const [x, y] of HEAD) {
        if (LIDS.has(`${x},${y}`)) {
          plot(x, y + lift, 0.95);
          continue;
        }
        const body = inEye(x, y) ? 0.2 : BODY.has(`${x},${y}`) ? 1 : 0.6;
        plot(x, y + lift, (0.34 + 0.04 * breath) * body);
      }
      for (let k = 0; k < 3; k += 1) {
        const age = reduced ? 0.2 + k * 0.3 : (now / 3.2 + k / 3) % 1;
        const left = COLS - 1 + age * 7 + (reduced ? 0 : Math.sin(age * 6 + k) * 0.8);
        const top = 9 - age * 9;
        for (const [x, y] of Z) plot(left + x, top + y, 0.6 * Math.sin(Math.PI * age));
      }
    },
  });
  return (
    <canvas
      ref={canvas}
      className="bb-nap"
      aria-hidden="true"
      style={{ width: (COLS + PAD_RIGHT) * cell, height: (ROWS + PAD_TOP + 1) * cell, marginRight: -PAD_RIGHT * cell }}
    />
  );
}

/** Poslední úkol dne je pryč. Konfety jen ve chvíli, kdy se to opravdu stalo. */
export function AllDone({ className = '', children }: { className?: string; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (justTicked()) cheer(root.current);
  }, []);
  return <div ref={root} className={`bb-done ${className}`.trimEnd()} role="status">{children}</div>;
}
