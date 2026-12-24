import type { CSSProperties } from 'react';
import './motion.css';

export const CHECK_CELLS: [number, number][] = [];
['......#', '.....##', '#...##.', '##.##..', '.###...', '..#....'].forEach((line, y) => {
  [...line].forEach((cell, x) => {
    if (cell === '#') CHECK_CELLS.push([x, y]);
  });
});

/** Fajfka ze čtverečků. `cell` je strana jednoho z nich, s `arriving` do sebe zapadnou. */
export default function PixelCheck({ cell = 2, arriving = false }: { cell?: number; arriving?: boolean }) {
  return (
    <svg className={`bb-tick${arriving ? ' is-arriving' : ''}`} width={7 * cell} height={6 * cell} viewBox="0 0 7 6" shapeRendering="crispEdges" aria-hidden="true">
      {CHECK_CELLS.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} style={{ '--i': x } as CSSProperties} />
      ))}
    </svg>
  );
}
