import { flushSync } from 'react-dom';

import { noise } from '../brainPixels';
import { calm } from './rows';
import './motion.css';

const SQUARE = 26;
const FRAMES = 30;
const MS = 560;

type ViewTransition = { ready: Promise<void>; finished: Promise<void> };

/** Čtverečky nového motivu, které už jsou v daném okamžiku vidět. Sousední se spojují, ať je cesta krátká. */
function shape(at: number, columns: number, lines: number, corner: { x: number; y: number }): string {
  const far = Math.max(
    ...[[0, 0], [columns, 0], [0, lines], [columns, lines]].map(([x, y]) => Math.hypot(x - corner.x, y - corner.y)),
  );
  let path = '';
  for (let j = 0; j < lines; j += 1) {
    let from = -1;
    for (let i = 0; i <= columns; i += 1) {
      const on = i < columns && at * 1.16 - Math.hypot(i - corner.x, j - corner.y) / far - noise(i * 7 + j * 31) * 0.12 > 0;
      if (on && from < 0) from = i;
      if (!on && from >= 0) {
        path += `M${from * SQUARE} ${j * SQUARE}h${(i - from) * SQUARE}v${SQUARE}h${(from - i) * SQUARE}z`;
        from = -1;
      }
    }
  }
  return `path("${path || 'M0 0h0v0h0z'}")`;
}

/** Kde se naposledy kliklo, odtamtud se nový motiv rozlévá. */
let pressed: { x: number; y: number; at: number } | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (event) => { pressed = { x: event.clientX, y: event.clientY, at: Date.now() }; }, { capture: true, passive: true });
}

/** Nový motiv přejede přes obrazovku ve čtverečcích od místa, kam se kliklo. Bez podpory se prostě přepne. */
export function themeWipe(apply: () => void): void {
  const page = document as Document & { startViewTransition?: (update: () => void) => ViewTransition };
  if (!page.startViewTransition || calm() || document.visibilityState !== 'visible') {
    apply();
    return;
  }
  const root = document.documentElement;
  const columns = Math.ceil(window.innerWidth / SQUARE);
  const lines = Math.ceil(window.innerHeight / SQUARE);
  const from = pressed && Date.now() - pressed.at < 1500 ? pressed : null;
  const corner = {
    x: (from?.x ?? window.innerWidth) / SQUARE,
    y: (from?.y ?? 0) / SQUARE,
  };
  root.dataset.wipe = '';
  const change = page.startViewTransition(() => flushSync(apply));
  change.ready
    .then(() => {
      // Snímky se střídají skokem. Plynulý přechod by čtverečky mezi řádky roztáhl do pruhů.
      const steps = Array.from({ length: FRAMES + 1 }, (_, i) => ({ clipPath: shape(i / FRAMES, columns, lines, corner), easing: 'steps(1, end)' }));
      root.animate(steps, { duration: MS, fill: 'both', pseudoElement: '::view-transition-new(root)' });
    })
    .catch(() => undefined);
  change.finished.catch(() => undefined).finally(() => { delete root.dataset.wipe; });
}
