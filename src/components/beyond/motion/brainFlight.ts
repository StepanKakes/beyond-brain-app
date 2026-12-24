/** Velký mozek z prázdného chatu se zmenší do místa, kde brain ukazuje, že přemýšlí. */
import { BRAIN, COLS, easeOut, noise } from '../brainPixels';

import { calm, play, sheet } from './rows';

const FLIGHT_MS = 660;

/** `from` je značka před odesláním, `to` plátno stavu. Obě mají mozek na stejné mřížce. */
export function flyBrain(from: DOMRect | null, to: HTMLElement | null): void {
  if (!from?.width || !to || calm()) return;
  const end = to.getBoundingClientRect();
  if (!end.width) return;
  const big = from.width / (COLS + 2);
  const small = 2;
  const pad = (end.width / small - COLS) / 2;
  const layer = sheet(new DOMRect(0, 0, window.innerWidth, window.innerHeight), 0);
  if (!layer) return;
  const { canvas, pen } = layer;
  pen.fillStyle = getComputedStyle(to).color;
  document.documentElement.dataset.brain = '';
  play(canvas, FLIGHT_MS, (passed) => {
    pen.clearRect(0, 0, window.innerWidth, window.innerHeight);
    BRAIN.forEach(([x, y], i) => {
      const k = easeOut((passed / 1000 - noise(x * 5 + y * 17) * 0.16) / 0.5);
      const cell = big + (small - big) * k;
      const left = from.left + big + (end.left + pad * small - from.left - big) * k;
      const top = from.top + big + (end.top + pad * small - from.top - big) * k;
      pen.globalAlpha = 0.75 + 0.25 * noise(i + Math.floor(passed / 120));
      pen.fillRect(left + x * cell, top + y * cell, cell * 0.76, cell * 0.76);
    });
  });
  window.setTimeout(() => delete document.documentElement.dataset.brain, FLIGHT_MS - 30);
}
