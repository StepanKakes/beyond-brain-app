import { useEffect, useRef, useState } from 'react';

import { BRAIN, COLS, ROWS, clamp, easeOut, livePose, modeOf, noise, shapeOf, type BrainMode, type Spot } from './brainPixels';
import { usePixelCanvas } from './usePixelCanvas';
import './chat/answer-motion.css';

/** Rychlé nástroje by popisek jen rozblikaly, každý proto chvíli vydrží. */
const LABEL_HOLD_MS = 1200;

/** Stav běhu: mozek, který se přeskládá podle toho, co se děje, a popisek, který dýchá. */
export default function BeyondLoader({ label = 'Přemýšlím', leaving = false }: { label?: string; leaving?: boolean }) {
  const [shown, setShown] = useState(label);
  const [old, setOld] = useState<string | null>(null);
  const shownAt = useRef(Date.now());

  useEffect(() => {
    if (label === shown) return undefined;
    const swap = setTimeout(
      () => {
        shownAt.current = Date.now();
        setOld(shown);
        setShown(label);
      },
      Math.max(0, LABEL_HOLD_MS - (Date.now() - shownAt.current)),
    );
    return () => clearTimeout(swap);
  }, [label, shown]);

  useEffect(() => {
    if (!old) return undefined;
    const clear = setTimeout(() => setOld(null), 200);
    return () => clearTimeout(clear);
  }, [old]);

  return (
    <div className={`bb-status${leaving ? ' is-leaving' : ''}`} role="status">
      <MorphingBrain mode={modeOf(shown)} />
      <span className="bb-status__text">
        {old ? (
          <span key={old} className="bb-status__old">
            {old}
          </span>
        ) : null}
        <span key={shown} className="bb-status__label">
          {shown}
        </span>
      </span>
    </div>
  );
}

/** Buňka v bodech a místo kolem mřížky, kudy čtverečky mezi tvary letí. */
const CELL = 2;
const PAD = 4;

function MorphingBrain({ mode }: { mode: BrainMode }) {
  const run = useRef<{ mode: BrainMode; since: number; from: Spot[]; now: Spot[] } | null>(null);
  const canvas = usePixelCanvas({
    cols: COLS + PAD * 2,
    rows: ROWS + PAD * 2,
    cell: CELL,
    side: 0.75,
    still: mode,
    draw: (plot, now, reduced) => {
      // Napoprvé čtverečky dopadnou shora, pak vždy vyletí z místa, kde zrovna jsou.
      run.current ??= { mode, since: now, from: BRAIN.map(([x, y]) => ({ x, y: y - PAD, a: 0 })), now: [] };
      const state = run.current;
      if (state.mode !== mode) {
        state.from = state.now;
        state.mode = mode;
        state.since = now;
      }
      const pose = livePose(mode, reduced ? 0 : now);
      state.now = shapeOf(mode).map((pixel, i) => {
        const to = pose(pixel);
        const from = state.from[i];
        const t = reduced ? 1 : easeOut((now - state.since - noise(i) * 0.3) / 0.75);
        const travel = Math.min(1, Math.hypot(to.x - from.x, to.y - from.y) / PAD);
        const swirl = Math.sin(Math.PI * t) * (noise(i + 9) - 0.5) * 7 * travel;
        return {
          x: from.x + (to.x - from.x) * t + swirl,
          y: from.y + (to.y - from.y) * t - swirl * 0.6,
          a: clamp(from.a + (to.a - from.a) * t),
        };
      });
      for (const { x, y, a } of state.now) plot(x + PAD, y + PAD, a);
    },
  });
  return (
    <span className="bb-loader" aria-hidden="true">
      <canvas
        ref={canvas}
        style={{ width: (COLS + PAD * 2) * CELL, height: (ROWS + PAD * 2) * CELL, margin: -PAD * CELL }}
      />
    </span>
  );
}
