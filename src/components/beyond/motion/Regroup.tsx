import { Component, createRef, type ReactNode } from 'react';

import { clamp, noise } from '../brainPixels';

import { calm, EASE, sheet } from './rows';

type Spot = { x: number; y: number };

const STEP = 7;
const SQUARE = 6;
const TINT = 0.2;
const FLIGHT_S = 0.42;
const SPREAD_S = 0.12;
const FADE_S = 0.15;
/** Nová plocha se staví až po odchodu staré, déle se na ni nečeká. */
const PATIENCE_MS = 500;

const glide = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (2 - 2 * t) ** 3 / 2);

/** Kde na ploše leží text, tam sedí čtverečky. Kostra načítání dá rovnou svoje. */
function spotsOf(screen: HTMLElement | null, most: number): Spot[] {
  if (!screen) return [];
  const boxes: DOMRect[] = [];
  const walk = document.createTreeWalker(screen, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walk.nextNode(), seen = 0; node && seen < 260; node = walk.nextNode()) {
    if (!node.textContent?.trim()) continue;
    seen += 1;
    range.selectNodeContents(node);
    boxes.push(...range.getClientRects());
  }
  screen.querySelectorAll('.bb-px__m').forEach((mark) => boxes.push(mark.getBoundingClientRect()));

  // Pod spodní lištou na mobilu text prosvítá, čtverečky by ale letěly přes ni.
  const floor = document.querySelector('.m-tabbar')?.getBoundingClientRect().top ?? window.innerHeight;
  const spots: Spot[] = [];
  for (const box of boxes) {
    if (box.width < STEP || box.bottom < 0 || box.bottom > floor) continue;
    const lines = Math.max(1, Math.round((box.height - 4) / STEP));
    const top = box.top + (box.height - lines * STEP + 1) / 2;
    for (let j = 0; j < lines; j += 1) {
      for (let x = box.left; x + SQUARE <= box.right && x < window.innerWidth; x += STEP) spots.push({ x, y: top + j * STEP });
    }
  }
  if (spots.length <= most) return spots;
  return Array.from({ length: most }, (_, i) => spots[Math.floor((i * spots.length) / most)]);
}

let stopLast: (() => void) | null = null;

/**
 * Přepnutí plochy: text staré se rozpadne na čtverečky a ty se přerovnají tam,
 * kde má text nová. Plochy mají `data-screen` a obsah pod tím je vždy celý,
 * čtverečky jen letí nad ním.
 */
export default class Regroup extends Component<{ at: string; className?: string; children: ReactNode }> {
  private root = createRef<HTMLDivElement>();

  private screen(name: string): HTMLElement | null {
    const all = this.root.current?.querySelectorAll<HTMLElement>(`[data-screen="${CSS.escape(name)}"]`) || [];
    return [...all].find((el) => el.getClientRects().length) || null;
  }

  private get most() {
    return window.innerWidth < 720 ? 320 : 620;
  }

  getSnapshotBeforeUpdate(before: { at: string }): Spot[] | null {
    if (before.at === this.props.at || calm() || document.hidden) return null;
    // Do detailu klienta letí jeho jméno, dvě věci najednou by se pletly.
    if (this.props.at.startsWith('client:')) return null;
    return spotsOf(this.screen(before.at), this.most);
  }

  componentDidUpdate(before: { at: string }, _state: unknown, from: Spot[] | null) {
    if (before.at === this.props.at) return;
    stopLast?.();
    if (!from?.length || !this.root.current) return;
    const { at } = this.props;
    const old = this.screen(before.at);
    // Na mobilu stará plocha zhasne hned, tady ještě chvíli dojede pod čtverečky.
    if (old && getComputedStyle(old).visibility === 'hidden') {
      old.animate([{ opacity: 1, visibility: 'visible' }, { opacity: 0, visibility: 'visible' }], { duration: 160, easing: 'ease-out' });
    }
    const layer = sheet(new DOMRect(0, 0, window.innerWidth, window.innerHeight), 0);
    if (!layer) return;
    const { canvas, pen } = layer;
    canvas.style.zIndex = '30';
    pen.fillStyle = getComputedStyle(this.root.current).color;

    let frame = 0;
    let to: Spot[] | null = null;
    let leftAt = 0;
    const began = performance.now();
    const stop = () => {
      cancelAnimationFrame(frame);
      canvas.remove();
      if (stopLast === stop) stopLast = null;
    };
    stopLast = stop;

    const paint = (now: number) => {
      if (!to) {
        const next = this.screen(at);
        if (next) {
          to = spotsOf(next, this.most);
          leftAt = now;
          next.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: 190, easing: EASE, fill: 'backwards' });
        } else if (now - began > PATIENCE_MS) {
          stop();
          return;
        }
      }
      const seconds = to ? (now - leftAt) / 1000 : 0;
      const left = 1 - clamp((seconds - (FLIGHT_S - 0.04)) / FADE_S);
      if (left <= 0) {
        stop();
        return;
      }
      pen.clearRect(0, 0, window.innerWidth, window.innerHeight);
      pen.globalAlpha = TINT * left * clamp((now - began) / 70);
      const target = to?.length ? to : from;
      const count = Math.max(from.length, target.length);
      for (let i = 0; i < count; i += 1) {
        const a = from[Math.floor((i * from.length) / count)];
        const b = target[Math.floor((i * target.length) / count)];
        const k = glide(clamp((seconds - noise(i) * SPREAD_S) / (FLIGHT_S - 0.04)));
        pen.fillRect(
          Math.round(a.x + (b.x - a.x) * k),
          Math.round(a.y + (b.y - a.y) * k - Math.sin(k * Math.PI) * noise(i + 9) * 10),
          SQUARE,
          SQUARE,
        );
      }
      frame = requestAnimationFrame(paint);
    };
    frame = requestAnimationFrame(paint);
  }

  componentWillUnmount() {
    stopLast?.();
  }

  render() {
    return <div ref={this.root} className={this.props.className}>{this.props.children}</div>;
  }
}
