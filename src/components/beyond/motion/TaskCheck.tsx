import type { CSSProperties } from 'react';
import { noise } from '../brainPixels';
import { CHECK_CELLS } from './PixelCheck';
import './motion.css';

const N = 5;
const CELLS = Array.from({ length: N * N }, (_, i) => ({ x: i % N, y: Math.floor(i / N) }));
/** Rozdělaný úkol má zaplněné dva spodní řádky z pěti. */
const FULL_FROM = { work: 3, done: 0 };
const snap = (n: number) => Math.round(n * 2) / 2;
const at = (ms: number) => ({ '--at': `${Math.round(ms)}ms` }) as CSSProperties;

/**
 * Vnitřek kolečka u úkolu. Kroužek kreslí tlačítko, tohle ho zaplní čtverečky odspodu
 * a nakonec skočí fajfka. S `arriving` se to přehraje, jinak je hotovo hned.
 */
export default function TaskCheck({ state, size, arriving = false }: { state: 'none' | 'work' | 'done'; size: number; arriving?: boolean }) {
  if (state === 'none') return null;
  const side = size / N;
  const tick = size >= 24 ? 2 : size >= 18 ? 1.5 : 1;
  const left = snap((size - 7 * tick) / 2);
  const top = snap((size - 6 * tick) / 2 + tick / 4);
  return (
    <svg className={`bb-fill${arriving ? ' is-arriving' : ''}`} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      {CELLS.filter(({ y }) => y >= FULL_FROM[state]).map(({ x, y }) => (
        <rect key={y * N + x} x={x * side} y={y * side} width={side} height={side} style={at((N - 1 - y) * 34 + noise(x * 7 + y * 3) * 46)} />
      ))}
      {state === 'done' && (
        <g className="bb-fill__tick">
          {CHECK_CELLS.map(([x, y]) => (
            <rect key={`${x}-${y}`} x={left + x * tick} y={top + y * tick} width={tick} height={tick} style={at(150 + x * 18)} />
          ))}
        </g>
      )}
    </svg>
  );
}
