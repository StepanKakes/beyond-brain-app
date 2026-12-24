import { useLayoutEffect, useRef, useState } from 'react';

import { easeOut, noise } from '../brainPixels';
import { usePixelCanvas } from '../usePixelCanvas';

const CELL = 6;
const ROWS = 3;
const FLIGHT_S = 0.9;

/** Průběh nahrávání: čtverečky přilétají zprava a skládají se tam, kam nahrání opravdu došlo. */
export default function PixelStream({ share }: { share: number }) {
  const box = useRef<HTMLSpanElement>(null);
  const [columns, setColumns] = useState(0);
  const front = useRef(0);

  useLayoutEffect(() => {
    if (box.current) setColumns(Math.floor(box.current.clientWidth / CELL));
  }, []);

  return (
    <span ref={box} aria-hidden="true" style={{ display: 'block', height: ROWS * CELL }}>
      {columns > 0 && <Stream columns={columns} share={share} front={front} />}
    </span>
  );
}

function Stream({ columns, share, front }: { columns: number; share: number; front: { current: number } }) {
  const canvas = usePixelCanvas({
    cols: columns,
    rows: ROWS,
    cell: CELL,
    side: 5 / 6,
    still: String(share),
    draw: (plot, seconds, reduced) => {
      const target = share * columns;
      front.current = reduced ? target : front.current + (target - front.current) * 0.12;
      const filled = front.current;
      for (let x = 0; x < columns; x += 1) {
        for (let y = 0; y < ROWS; y += 1) {
          const done = filled - x - noise(x * 3 + y) * 1.4;
          plot(x, y, done > 0 ? 0.85 : 0.13);
        }
      }
      if (reduced || share >= 1) return;
      const room = columns - filled;
      for (let i = 0; i < 9; i += 1) {
        const turn = seconds / FLIGHT_S + i / 9;
        const age = turn - Math.floor(turn);
        const row = Math.floor(noise(Math.floor(turn) * 9 + i) * ROWS);
        plot(Math.round(columns - easeOut(age) * room), row, 0.9 * Math.min(1, age * 5));
      }
    },
  });
  return <canvas ref={canvas} style={{ display: 'block', width: columns * CELL, height: ROWS * CELL, color: 'var(--bb-ink)' }} />;
}
