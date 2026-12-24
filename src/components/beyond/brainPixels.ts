/**
 * Mřížka značky a pohyb po ní. Mozek, lupa, řádky textu i vlna jsou stejné
 * čtverečky na stejné mřížce, takže se jeden tvar dá přeskládat do druhého.
 */

export type Pixel = readonly [x: number, y: number];

export const COLS = 18;

// Mozek z profilu, čelo vlevo. Každý řádek jsou plné úseky [od, do], mezery jsou rýhy.
const ROW_RANGES: Array<Array<[number, number]>> = [
  [[8, 10]],
  [[8, 10], [12, 14]],
  [[3, 7], [10, 15]],
  [[2, 11], [13, 15]],
  [[2, 3], [6, 7], [11, 11], [14, 17]],
  [[0, 3], [5, 7], [10, 17]],
  [[0, 0], [2, 8], [10, 14], [16, 17]],
  [[0, 0], [2, 5], [8, 10], [12, 16]],
  [[0, 4], [7, 9], [11, 14]],
  [[1, 3], [6, 12]],
  [[5, 8], [10, 11]],
  [[5, 7]],
  [[5, 6]],
  [[5, 5]],
  [[5, 5]],
];
export const ROWS = ROW_RANGES.length;

/** Značka se dívá doprava, předloha doleva. */
export const BRAIN: Pixel[] = ROW_RANGES.flatMap((ranges, y) =>
  ranges.flatMap(([from, to]) =>
    Array.from({ length: to - from + 1 }, (_, i): Pixel => [COLS - 1 - (from + i), y]),
  ),
);

const shape = (...rows: string[]): Pixel[] =>
  rows.flatMap((row, y) => [...row].flatMap((cell, x): Pixel[] => (cell === '#' ? [[x, y]] : [])));

const LENS = shape(
  '',
  '...######',
  '..########',
  '.###....###',
  '.##......##',
  '.##......##',
  '.##......##',
  '.##......##',
  '.###....###',
  '..########',
  '...########',
  '.........###',
  '..........###',
  '...........###',
  '............##',
);

const TEXT_ROWS = [1, 4, 7, 10];
const TEXT = shape(
  '',
  '.################',
  '.################',
  '',
  '.############',
  '.############',
  '',
  '.###############',
  '.###############',
  '',
  '.########',
  '.########',
);

const WAVE = shape('', '', '', '', '', '', '', '##################', '##################');

export type BrainMode = 'think' | 'search' | 'read' | 'write';

/** Popisek stavu píše server i appka, tvar se proto pozná podle slovesa. */
export function modeOf(label: string): BrainMode {
  if (/^(hledám|procházím|dívám|zjišťuju)/i.test(label)) return 'search';
  if (/^čtu/i.test(label)) return 'read';
  if (/^(zapisuju|píšu)/i.test(label)) return 'write';
  return 'think';
}

export const clamp = (value: number) => Math.max(0, Math.min(1, value));
export const easeOut = (t: number) => 1 - (1 - clamp(t)) ** 4;

/** Stálá náhoda podle pořadí, aby se pohyb mezi snímky netrhal. */
export function noise(n: number): number {
  const s = Math.sin(n * 127.1 + 3.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Čtyři stupně jasu místo plynulého přechodu, jako na pixelovém displeji. */
const step = (v: number) => [0.16, 0.36, 0.64, 1][Math.min(3, Math.floor(clamp(v) * 4))];

/** Vzruchy: tři kruhy, které se postupně rozbíhají z náhodných míst mozku. */
export function brainGlow(t: number): (pixel: Pixel) => number {
  const waves = [0, 1, 2].map((k) => {
    const turn = t / 1.6 + k / 3;
    const round = Math.floor(turn);
    return { age: turn - round, from: BRAIN[Math.floor(noise(round * 3 + k) * BRAIN.length)] };
  });
  return ([x, y]) => {
    const heat = waves.reduce(
      (sum, { age, from }) =>
        sum +
        Math.exp(-(((Math.hypot(x - from[0], y - from[1]) - age * COLS * 1.1) / 2.6) ** 2)) * Math.sin(Math.PI * age),
      0,
    );
    return 0.3 + 0.7 * step(heat * 1.2);
  };
}

/** Každý čtvereček mozku dostane nejbližší volné místo v novém tvaru. */
function pair(target: Pixel[]): Pixel[] {
  const free = BRAIN.map((_, i) => target[Math.floor((i * target.length) / BRAIN.length)]);
  const out: Pixel[] = [];
  const order = BRAIN.map((_, i) => i).sort((a, b) => noise(a) - noise(b));
  for (const i of order) {
    let best = 0;
    let bestDistance = Infinity;
    free.forEach(([x, y], j) => {
      const distance = (x - BRAIN[i][0]) ** 2 + (y - BRAIN[i][1]) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = j;
      }
    });
    out[i] = free.splice(best, 1)[0];
  }
  return out;
}

let shapes: Record<BrainMode, Pixel[]> | null = null;
export function shapeOf(mode: BrainMode): Pixel[] {
  shapes ??= { think: BRAIN, search: pair(LENS), read: pair(TEXT), write: pair(WAVE) };
  return shapes[mode];
}

export type Spot = { x: number; y: number; a: number };

/** Kde který čtvereček v daném stavu je a jak svítí. */
export function livePose(mode: BrainMode, t: number): (pixel: Pixel) => Spot {
  if (mode === 'search') {
    const dx = Math.round(1.6 * Math.cos(t * 2.8));
    const dy = Math.round(1.2 * Math.sin(t * 2.8));
    return ([x, y]) => ({ x: x + dx, y: y + dy, a: 1 });
  }
  if (mode === 'read') {
    const head = (t * 26) % (COLS * TEXT_ROWS.length);
    return ([x, y]) => {
      const behind = head - (TEXT_ROWS.findIndex((row) => y <= row + 1) * COLS + x);
      return { x, y, a: behind < 0 || behind >= 14 ? 0.3 : behind < 7 ? 1 : 0.6 };
    };
  }
  if (mode === 'write') {
    return ([x, y]) => {
      const swing = Math.sin(x * 0.62 - t * 7);
      return { x, y: y + Math.round(4 * swing * Math.sin((Math.PI * (x + 0.5)) / COLS)), a: 0.55 + 0.45 * swing };
    };
  }
  const glow = brainGlow(t);
  return (pixel) => ({ x: pixel[0], y: pixel[1], a: glow(pixel) });
}
