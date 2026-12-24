import { BRAIN } from './brainPixels';

const CELL = 8;
const SQUARE = 5.5;
const CENTRE = [8, 6];

/**
 * Mozek rozdělený na prstence od středu, každý je jedna cesta. Úvodní obrazovka
 * v index.html má tytéž cesty napsané natvrdo, protože běží dřív než balík.
 */
export const START_RINGS: string[] = BRAIN.reduce<string[]>((rings, [x, y]) => {
  const ring = Math.round(Math.hypot(x - CENTRE[0], y - CENTRE[1]));
  rings[ring] = `${rings[ring] ?? ''}M${x * CELL} ${y * CELL}h${SQUARE}v${SQUARE}h-${SQUARE}z`;
  return rings;
}, []).filter(Boolean);
