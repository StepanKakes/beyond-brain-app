import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { clamp, noise } from '../brainPixels';
import PixelCheck from './PixelCheck';
import { calm } from './rows';
import './motion.css';

const STEP = 6;
const SQUARE = 5;
/** Co server vyřídí hned, nemá v tlačítku problikávat. */
const SHOW_AFTER_MS = 140;
const DONE_MS = 1100;

type Phase = 'idle' | 'busy' | 'done';

/**
 * Popisek tlačítka, které na něco čeká. Zatímco se pracuje, plní se zleva
 * čtverečky, po úspěchu zapadnou do fajfky. Tlačítko nezdržuje, jen ukazuje stav.
 */
export default function BusyLabel({ busy, during, done, failed = false, children }: {
  busy: boolean;
  /** Co se právě děje, třeba „Ukládám“. */
  during: string;
  /** Potvrzení po úspěchu. Bez něj se tlačítko jen vrátí. */
  done?: string;
  failed?: boolean;
  children: string;
}) {
  const screen = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const was = useRef(false);

  useEffect(() => {
    if (busy) {
      was.current = true;
      const timer = window.setTimeout(() => setPhase('busy'), SHOW_AFTER_MS);
      return () => window.clearTimeout(timer);
    }
    if (!was.current) return undefined;
    was.current = false;
    if (failed || !done) {
      setPhase('idle');
      return undefined;
    }
    setPhase('done');
    const timer = window.setTimeout(() => setPhase('idle'), DONE_MS);
    return () => window.clearTimeout(timer);
    // `failed` platí ve chvíli, kdy práce skončila
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);

  // Od prvního okamžiku, jinak by tlačítko nejdřív zešedlo a pak se zase rozsvítilo.
  useLayoutEffect(() => {
    screen.current?.closest('button')?.toggleAttribute('data-busy', busy);
  }, [busy]);

  const last = useRef(0);
  useLayoutEffect(() => {
    const canvas = screen.current;
    const button = canvas?.closest<HTMLElement>('button');
    if (!canvas || !button) return undefined;
    button.dataset.phase = phase;
    if (phase === 'idle' || calm()) return undefined;
    const box = { width: button.clientWidth, height: button.clientHeight };
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.round(box.width * ratio);
    canvas.height = Math.round(box.height * ratio);
    const pen = canvas.getContext('2d');
    if (!pen) return undefined;
    pen.scale(ratio, ratio);
    pen.fillStyle = getComputedStyle(canvas).color;
    const columns = Math.ceil(box.width / STEP);
    const lines = Math.ceil(box.height / STEP);
    const top = (box.height - lines * STEP + 1) / 2;
    const from = phase === 'done' ? last.current : 0;
    let frame = 0;
    let start = 0;
    const paint = (now: number) => {
      if (!start) start = now;
      const seconds = (now - start) / 1000;
      // Kolik toho zbývá, server neříká. Plní se rychle a ke konci stále pomaleji.
      const share = phase === 'busy' ? 0.9 * (1 - Math.exp(-seconds / 1.3)) : from + (1 - from) * clamp(seconds / 0.12);
      const leaving = phase === 'done' ? clamp((seconds - 0.1) / 0.28) : 0;
      last.current = share;
      pen.clearRect(0, 0, box.width, box.height);
      for (let i = 0; i < columns; i += 1) {
        for (let j = 0; j < lines; j += 1) {
          const seed = noise(i * 7 + j * 31);
          const inside = share * (columns + 4) - i - seed * 4;
          if (inside <= -1) continue;
          const glint = Math.floor(clamp(1 - Math.abs(((seconds * 26 + seed * 3) % (columns + 24)) - i) / 5) * 3) / 3;
          const alpha = inside > 0 ? 0.2 + 0.12 * glint : 0.42 * (1 + inside);
          pen.globalAlpha = alpha * clamp((1 - leaving) * 2 - seed);
          pen.fillRect(i * STEP + 0.5, top + j * STEP, SQUARE, SQUARE);
        }
      }
      if (leaving < 1) frame = requestAnimationFrame(paint);
      else pen.clearRect(0, 0, box.width, box.height);
    };
    frame = requestAnimationFrame(paint);
    return () => {
      cancelAnimationFrame(frame);
      pen.clearRect(0, 0, box.width, box.height);
    };
  }, [phase]);

  return (
    <>
      <canvas ref={screen} className="bb-busy__c" aria-hidden="true" />
      <span className="bb-busy" data-phase={phase}>
        <span aria-hidden={phase !== 'idle'}>{children}</span>
        <span aria-hidden={phase !== 'busy'}>{during}</span>
        {done && (
          <span className="bb-busy__done" aria-hidden={phase !== 'done'}>
            {phase === 'done' && <PixelCheck arriving />}
            {phase !== 'done' && <i />}
            {done}
          </span>
        )}
      </span>
    </>
  );
}
