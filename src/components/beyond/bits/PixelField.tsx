import { useLayoutEffect, useRef, type ReactNode } from 'react';

import { clamp, noise } from '../brainPixels';
import './pixel-field.css';

const STEP = 6;
const SQUARE = 5;
/** Rychlá odpověď serveru nesmí kostrou jen probliknout. */
const SHOW_AFTER_MS = 160;
const DISSOLVE_S = 0.26;
const ARRIVE_MS = 700;

type Cell = { x: number; y: number; seed: number; column: number; row: number; weight: number };

const LEVELS = [0.25, 0.5, 0.75, 1];

/** Šikmý pás světla, který jde po stupních, ne plynule. */
function wave({ column, row }: Cell, seconds: number, span: number): number {
  const along = (((column + row * 0.8 - seconds * 38) % span) + span) % span;
  const heat = 1 - along / 13;
  return heat <= 0 ? 0 : LEVELS[Math.min(3, Math.floor(heat * 4))];
}

function cellsOf(field: HTMLElement): Cell[] {
  const origin = field.getBoundingClientRect();
  const cells: Cell[] = [];
  field.querySelectorAll<HTMLElement>('.bb-px__m').forEach((mark) => {
    const box = mark.getBoundingClientRect();
    if (box.right > origin.right + 1 || box.top > window.innerHeight) return;
    const columns = Math.round((box.width + STEP - SQUARE) / STEP);
    const rows = Math.max(1, Math.round((box.height + STEP - SQUARE) / STEP));
    // Bublina je větší plocha než řádek textu, má proto slabší čtverečky a chybí jí rohy.
    const bubble = mark.classList.contains('bb-px__m--bubble');
    for (let j = 0; j < rows; j += 1) {
      for (let i = 0; i < columns; i += 1) {
        if (bubble && (i === 0 || i === columns - 1) && (j === 0 || j === rows - 1)) continue;
        const x = box.left - origin.left + i * STEP;
        const y = box.top - origin.top + j * STEP;
        const column = Math.floor(x / STEP);
        const row = Math.floor(y / STEP);
        cells.push({ x, y, column, row, seed: noise(column * 7 + row * 31), weight: bubble ? 0.65 : 1 });
      }
    }
  });
  return cells;
}

function fit(canvas: HTMLCanvasElement, width: number, height: number): CanvasRenderingContext2D | null {
  const ratio = Math.max(1, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const context = canvas.getContext('2d');
  context?.scale(ratio, ratio);
  return context;
}

/** Obsah je pod tím už celý, čtverečky se nad ním jen rozsypou stejným směrem, kudy šla vlna. */
function dissolve(parent: HTMLElement, box: DOMRect, cells: Cell[], colour: string) {
  parent.dataset.arrive = '';
  window.setTimeout(() => delete parent.dataset.arrive, ARRIVE_MS);

  const canvas = document.createElement('canvas');
  canvas.className = 'bb-px__out';
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, {
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
  });
  const context = fit(canvas, box.width, box.height);
  if (!context) return;
  document.body.appendChild(canvas);
  const far = Math.max(1, ...cells.map((cell) => cell.column + cell.row * 1.4));
  let start = 0;
  const paint = (now: number) => {
    // Vykreslení obsahu může chvíli trvat, čas běží až od prvního snímku po něm.
    if (!start) start = now;
    const seconds = (now - start) / 1000;
    if (seconds > DISSOLVE_S) {
      canvas.remove();
      return;
    }
    context.clearRect(0, 0, box.width, box.height);
    context.fillStyle = colour;
    for (const cell of cells) {
      const gone = seconds - ((cell.column + cell.row * 1.4) / far) * 0.12 - cell.seed * 0.05;
      const alpha = cell.weight * (gone < 0 ? 0.13 : 0.5 * (1 - gone / 0.09));
      if (alpha <= 0) continue;
      context.globalAlpha = alpha;
      context.fillRect(cell.x, cell.y, SQUARE, SQUARE);
    }
    requestAnimationFrame(paint);
  };
  requestAnimationFrame(paint);
}

/**
 * Kostra, která se kreslí ze čtverečků přes rozvržení skutečných komponent. Děti
 * jsou stejné obaly, jaké má hotový obsah, a místo textu mají `Px`. Ukáže se až
 * když se opravdu čeká, a s příchodem dat hned zmizí.
 */
export default function PixelField({ children, className = '', label = 'Načítám' }: { children: ReactNode; className?: string; label?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const field = root.current;
    const screen = canvas.current;
    const parent = field?.parentElement;
    if (!field || !screen || !parent) return undefined;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let context: CanvasRenderingContext2D | null = null;
    let cells: Cell[] = [];
    let box = field.getBoundingClientRect();
    let colour = '';
    let frame = 0;
    let started = 0;
    let span = 64;

    const paint = (now: number) => {
      if (!context) return;
      // Při výměně za obsah už je rozvržení rozebrané, platí poloha z posledního snímku.
      box = field.getBoundingClientRect();
      const seconds = (now - started) / 1000;
      context.clearRect(0, 0, box.width, box.height);
      context.fillStyle = colour;
      for (const cell of cells) {
        const shown = reduced ? 1 : clamp((seconds - cell.seed * 0.3) / 0.16);
        if (shown <= 0) continue;
        context.globalAlpha = shown * cell.weight * (0.13 + (reduced ? 0 : 0.4 * wave(cell, seconds, span)));
        context.fillRect(cell.x, cell.y, SQUARE, SQUARE);
      }
      if (!reduced) frame = requestAnimationFrame(paint);
    };
    const measure = () => {
      box = field.getBoundingClientRect();
      cells = cellsOf(field);
      // V úzkém sloupci by pás jinak chodil jednou za dlouho.
      span = Math.max(44, Math.min(64, box.width / STEP));
      colour = getComputedStyle(screen).color;
      context = fit(screen, box.width, box.height);
      cancelAnimationFrame(frame);
      paint(performance.now());
    };
    const observer = new ResizeObserver(measure);
    const timer = window.setTimeout(() => {
      started = performance.now();
      observer.observe(field);
    }, SHOW_AFTER_MS);

    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      cancelAnimationFrame(frame);
      if (!started || reduced || !cells.length) return;
      // Když zůstal obal, přišla data. Když zmizel i ten, člověk odešel jinam.
      queueMicrotask(() => {
        if (parent.isConnected && !field.isConnected) dissolve(parent, box, cells, colour);
      });
    };
  }, []);

  return (
    <div ref={root} className={`bb-px ${className}`.trimEnd()} role="status" aria-busy="true" aria-label={label}>
      <div className="bb-px__in" aria-hidden="true">{children}</div>
      <canvas ref={canvas} className="bb-px__c" aria-hidden="true" />
    </div>
  );
}

/** Místo, kde bude text, kolečko nebo obrázek. */
export function Px({ w, h = 11, className = '' }: { w: number | string; h?: number; className?: string }) {
  return <span className={`bb-px__m ${className}`.trimEnd()} style={{ width: w, height: h }} />;
}
