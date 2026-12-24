/** Pohyb řádků: složení, rozevření a rozdrolení. Vždy jen nad hotovým stavem, nic nezdržuje. */
import { noise } from '../brainPixels';

export const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const FOLD_MS = 280;
const CRUMBLE_MS = 420;
/** Víc čtverečků by na telefonu trhalo, vysoký řádek má proto větší. */
const MAX_SQUARES = 1200;

export const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const flat = (el: HTMLElement): Keyframe => ({
  height: '0px',
  minHeight: '0px',
  paddingTop: '0px',
  paddingBottom: '0px',
  marginTop: '0px',
  // Mezera ve sloupci by po zmizení řádku poskočila, složí se s ním.
  marginBottom: `-${(el.parentElement && parseFloat(getComputedStyle(el.parentElement).rowGap)) || 0}px`,
  opacity: 0,
});

const full = (el: HTMLElement): Keyframe => {
  const now = getComputedStyle(el);
  return {
    height: `${el.offsetHeight}px`,
    minHeight: '0px',
    paddingTop: now.paddingTop,
    paddingBottom: now.paddingBottom,
    marginTop: now.marginTop,
    marginBottom: now.marginBottom,
    opacity: now.opacity,
  };
};

/** Řádek se složí a zbytek seznamu dojede za ním. Zůstane složený, dokud ho React nesundá. */
export async function fold(el: HTMLElement | null): Promise<void> {
  if (!el?.isConnected || calm()) return;
  el.style.overflow = 'hidden';
  const run = el.animate([full(el), flat(el)], { duration: FOLD_MS, easing: EASE, fill: 'forwards' });
  await run.finished.catch(() => undefined);
}

/** Když řádek na místě přece jen zůstal, vrátí se do původní podoby. */
export function restore(el: HTMLElement | null): void {
  if (!el?.isConnected) return;
  el.getAnimations().forEach((run) => run.cancel());
  el.style.overflow = '';
}

export function unfold(el: HTMLElement): void {
  if (calm() || !el.offsetHeight) return;
  el.style.overflow = 'hidden';
  const open = full(el);
  const run = el.animate([flat(el), { ...open, opacity: 0.4, offset: 0.45 }, open], { duration: 340, easing: EASE });
  run.finished.catch(() => undefined).finally(() => { el.style.overflow = ''; });
}

function sheet(box: DOMRect, pad: number): { canvas: HTMLCanvasElement; pen: CanvasRenderingContext2D } | null {
  const canvas = document.createElement('canvas');
  const ratio = Math.max(1, window.devicePixelRatio || 1);
  const width = box.width + pad * 2;
  const height = box.height + pad * 2;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, {
    position: 'fixed',
    zIndex: '400',
    pointerEvents: 'none',
    left: `${box.left - pad}px`,
    top: `${box.top - pad}px`,
    width: `${width}px`,
    height: `${height}px`,
  });
  const pen = canvas.getContext('2d');
  if (!pen) return null;
  pen.scale(ratio, ratio);
  pen.translate(pad, pad);
  document.body.appendChild(canvas);
  return { canvas, pen };
}

function play(canvas: HTMLCanvasElement, ms: number, draw: (passed: number) => void) {
  let start = 0;
  const step = (now: number) => {
    if (!start) start = now;
    if (now - start > ms) {
      canvas.remove();
      return;
    }
    draw(now - start);
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Smazaný řádek se zprava rozdrolí na čtverečky a místo po něm se zavře. */
export async function crumble(el: HTMLElement | null): Promise<void> {
  if (!el?.isConnected || calm()) return;
  const box = el.getBoundingClientRect();
  const pad = 26;
  const layer = box.bottom > 0 && box.top < window.innerHeight ? sheet(box, pad) : null;
  if (!layer) return;
  const { canvas, pen } = layer;
  const step = Math.max(6, Math.ceil(Math.sqrt((box.width * box.height) / MAX_SQUARES)));
  const columns = Math.floor(box.width / step);
  const lines = Math.floor(box.height / step);
  pen.fillStyle = getComputedStyle(el).color;
  play(canvas, CRUMBLE_MS + 300, (passed) => {
    pen.clearRect(-pad, -pad, box.width + pad * 2, box.height + pad * 2);
    for (let i = 0; i < columns; i += 1) {
      for (let j = 0; j < lines; j += 1) {
        const seed = noise(i * 7 + j * 31);
        const age = (passed - (1 - i / columns) * CRUMBLE_MS - seed * 50) / 300;
        if (age <= 0 || age >= 1) continue;
        const size = (step - 1) * (1 - age * 0.9);
        pen.globalAlpha = 0.28 * (1 - age);
        pen.fillRect(i * step + age * (10 + seed * 22), j * step - age * (seed - 0.3) * 22, size, size);
      }
    }
  });
  el.animate([{ clipPath: 'inset(0 0 0 0)' }, { clipPath: 'inset(0 100% 0 0)' }], { duration: CRUMBLE_MS, fill: 'forwards' });
  await new Promise((done) => { window.setTimeout(done, CRUMBLE_MS * 0.7); });
  await fold(el);
}

/** Pár čtverečků, které odskočí od odškrtnutého kolečka. */
export function burst(el: HTMLElement | null, colour: string): void {
  if (!el?.isConnected || calm()) return;
  const box = el.getBoundingClientRect();
  const pad = 24;
  const layer = sheet(box, pad);
  if (!layer) return;
  const { canvas, pen } = layer;
  pen.fillStyle = colour;
  play(canvas, 480, (passed) => {
    pen.clearRect(-pad, -pad, box.width + pad * 2, box.height + pad * 2);
    const at = passed / 480;
    const out = 1 - (1 - at) ** 4;
    pen.globalAlpha = 0.85 * (1 - at);
    for (let i = 0; i < 10; i += 1) {
      const angle = (i / 10) * Math.PI * 2;
      const far = 6 + out * (10 + noise(i) * 6);
      pen.fillRect(box.width / 2 + Math.cos(angle) * far - 1.25, box.height / 2 + Math.sin(angle) * far - 1.25, 2.5, 2.5);
    }
  });
}
