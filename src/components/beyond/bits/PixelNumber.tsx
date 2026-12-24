import { useLayoutEffect, useRef } from 'react';

import { clamp, easeOut, noise } from '../brainPixels';
import { calm } from '../motion/rows';

/** Číslice 6 na 10 čtverečků, řádky zleva doprava. */
const DIGITS = [
  '.1111.|11..11|11..11|11..11|11..11|11..11|11..11|11..11|11..11|.1111.',
  '..11..|.111..|1111..|..11..|..11..|..11..|..11..|..11..|..11..|111111',
  '.1111.|11..11|11..11|....11|...11.|..11..|.11...|11....|11....|111111',
  '.1111.|11..11|....11|....11|..111.|....11|....11|....11|11..11|.1111.',
  '...111|..1111|.11.11|11..11|11..11|111111|....11|....11|....11|....11',
  '111111|11....|11....|11....|11111.|....11|....11|....11|11..11|.1111.',
  '.1111.|11..11|11....|11....|11111.|11..11|11..11|11..11|11..11|.1111.',
  '111111|....11|....11|...11.|...11.|..11..|..11..|.11...|.11...|.11...',
  '.1111.|11..11|11..11|11..11|.1111.|11..11|11..11|11..11|11..11|.1111.',
  '.1111.|11..11|11..11|11..11|11..11|.11111|....11|....11|11..11|.1111.',
];
const ADVANCE = 8;
const RUN_MS = 660;
/** Čtvereček s mezerou, na jemném displeji tři díly ku jednomu. */
const SIDE = 0.75;

type Dot = [x: number, y: number];

const dotsOf = (value: number): Dot[] =>
  [...String(value)].flatMap((digit, at) =>
    DIGITS[Number(digit)].split('|').flatMap((row, y) =>
      [...row].flatMap((on, x): Dot[] => (on === '1' ? [[at * ADVANCE + x, y]] : [])),
    ),
  );

/** Počet, který se při změně přeskládá do nové číslice. Bez změny stojí. */
export default function PixelNumber({ value, height = 20 }: { value: number; height?: number }) {
  const amount = Math.max(0, Math.round(value));
  const svg = useRef<SVGSVGElement>(null);
  const shown = useRef<number | null>(null);
  const unit = height / 10;
  const width = String(amount).length * ADVANCE - 2;

  useLayoutEffect(() => {
    const el = svg.current;
    if (!el) return undefined;
    const to = dotsOf(amount);
    const write = (dots: Dot[]) => {
      el.innerHTML = dots.map(([x, y]) => `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${SIDE}" height="${SIDE}"/>`).join('');
    };
    const before = shown.current;
    shown.current = amount;
    if (before === null || before === amount || calm()) {
      write(to);
      return undefined;
    }
    const from = dotsOf(before);
    const count = Math.max(from.length, to.length);
    let frame = 0;
    let start = 0;
    const paint = (now: number) => {
      start ||= now;
      const passed = now - start;
      if (passed >= RUN_MS) {
        write(to);
        return;
      }
      write(Array.from({ length: count }, (_, i): Dot => {
        const a = from[Math.floor((i * from.length) / count)];
        const b = to[Math.floor((i * to.length) / count)];
        const t = clamp((passed / 1000 - noise(i) * 0.16) / 0.5);
        const k = easeOut(t);
        const hop = Math.sin(Math.PI * t);
        return [a[0] + (b[0] - a[0]) * k + (noise(i + 4) - 0.5) * 2.8 * hop, a[1] + (b[1] - a[1]) * k - hop * noise(i + 8) * 1.8];
      }));
      frame = requestAnimationFrame(paint);
    };
    write(from);
    frame = requestAnimationFrame(paint);
    return () => {
      cancelAnimationFrame(frame);
      write(to);
    };
  }, [amount]);

  return (
    <span className="bb-num" role="img" aria-label={String(amount)}>
      <svg ref={svg} viewBox={`0 0 ${width} 10`} width={width * unit} height={height} aria-hidden="true" />
    </span>
  );
}

/** Věta, která začíná počtem. Každá plocha má nejvýš jedno takové číslo, pod nadpisem. */
export function CountLine({ text, height }: { text: string; height?: number }) {
  const [, count, rest] = /^(\d+)(.*)$/.exec(text) || [];
  return count ? <><PixelNumber value={Number(count)} height={height} />{rest}</> : <>{text}</>;
}
