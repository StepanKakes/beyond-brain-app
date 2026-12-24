import { useRef, type CSSProperties } from 'react';

import { noise } from '../brainPixels';
import './pixel-send.css';

/**
 * Mřížka 7 na 7, čtvereček 2 body a krok 3, takže celý tvar má přesně 20 bodů.
 * V kruhu 36 bodů zbývá na každé straně 8 a šipka i zastavení mají stejný střed.
 */
const ARROW = ['...#...', '..###..', '.#####.', '#..#..#', '...#...', '...#...', '...#...'];
const cells = ARROW.flatMap((row, y) => [...row].flatMap((on, x) => (on === '#' ? [[x, y]] : [])));
const STOP = Array.from({ length: 25 }, (_, i) => [1 + (i % 5), 1 + Math.floor(i / 5)]);

/** Šipka odeslání: při odeslání vyletí z kolečka a na jejím místě pracují čtverečky. */
export default function PixelSend({ busy = false }: { busy?: boolean }) {
  // Dokud se nic neposlalo, šipka jen stojí. Animuje se až přechod, ne první vykreslení.
  const moved = useRef(false);
  const before = useRef(busy);
  if (before.current !== busy) {
    before.current = busy;
    moved.current = true;
  }
  const dots = (list: number[][], name: string) => (
    <g className={name}>
      {list.map(([x, y], i) => (
        <rect
          key={`${x}-${y}`}
          x={x * 3}
          y={y * 3}
          width="2"
          height="2"
          style={{ '--n': noise(i).toFixed(2), '--d': (x + y) % 9 } as CSSProperties}
        />
      ))}
    </g>
  );
  return (
    <span className="bb-psend" data-busy={busy || undefined} data-moved={moved.current || undefined} aria-hidden="true">
      <svg viewBox="0 0 20 20" width="20" height="20">
        {dots(cells, 'bb-psend__a')}
        {dots(STOP, 'bb-psend__s')}
      </svg>
    </span>
  );
}
