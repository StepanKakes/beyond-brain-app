import { useRef } from 'react';

import { BRAIN, COLS, ROWS, brainGlow, easeOut } from './brainPixels';
import { usePixelCanvas } from './usePixelCanvas';

/**
 * Značka Beyond Brain: mozek z profilu z ostrých čtverečků. `animate="in"` ho
 * jednou poskládá, `animate="pulse"` ho poskládá a pak jím nechá běžet vzruchy.
 */
export default function BeyondBrainMark({
  size = 30,
  animate = 'none',
  side = 0.64,
  title,
  className = '',
}: {
  size?: number;
  animate?: 'none' | 'in' | 'pulse';
  /** Jakou část buňky čtvereček vyplní. */
  side?: number;
  title?: string;
  className?: string;
}) {
  const height = Math.round((size * (ROWS + 2)) / (COLS + 2));
  const gap = (1 - side) / 2;

  return (
    <span
      className={`bb-brain ${animate === 'in' ? 'bb-brain--in' : ''} ${className}`}
      style={{ display: 'inline-block', lineHeight: 0, width: size, height }}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {animate === 'pulse' ? (
        <LiveBrain cell={size / (COLS + 2)} side={side} />
      ) : (
        <svg
          width={size}
          height={height}
          viewBox={`-1 -1 ${COLS + 2} ${ROWS + 2}`}
          style={{ display: 'block', overflow: 'visible' }}
          shapeRendering="crispEdges"
        >
          {BRAIN.map(([x, y]) => (
            <rect
              key={`${x}-${y}`}
              className="bb-braindot"
              x={x + gap}
              y={y + gap}
              width={side}
              height={side}
              style={{ ['--i' as string]: x + y, ['--n' as string]: COLS + ROWS }}
            />
          ))}
        </svg>
      )}
    </span>
  );
}

/** Kolik buněk místa nad mozkem, odkud čtverečky dopadají. */
const HEADROOM = 3;

function LiveBrain({ cell, side }: { cell: number; side: number }) {
  const startedAt = useRef<number | null>(null);
  const canvas = usePixelCanvas({
    cols: COLS + 2,
    rows: ROWS + 2 + HEADROOM,
    cell,
    side,
    draw: (plot, now, reduced) => {
      startedAt.current ??= now;
      const age = now - startedAt.current;
      const glow = brainGlow(now);
      for (const pixel of BRAIN) {
        const [x, y] = pixel;
        const landed = reduced ? 1 : easeOut((age - ((x + y) / (COLS + ROWS)) * 0.7) / 0.5);
        plot(x + 1, y + 1 + HEADROOM * landed, (reduced ? 1 : glow(pixel)) * landed);
      }
    },
  });
  return (
    <canvas
      ref={canvas}
      style={{
        display: 'block',
        width: (COLS + 2) * cell,
        height: (ROWS + 2 + HEADROOM) * cell,
        marginTop: -HEADROOM * cell,
      }}
    />
  );
}
