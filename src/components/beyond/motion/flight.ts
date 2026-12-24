/** Jméno klienta přeletí z řádku do nadpisu jeho detailu, takže je vidět, kam se kliklo. */
import { calm, EASE } from './rows';
import './motion.css';

type Flight = { key: string; name: string; parts: { role: string; from: DOMRect; origin: HTMLElement; copy: HTMLElement }[] };
let flying: Flight | null = null;

const drop = (flight: Flight | null) => flight?.parts.forEach(({ copy, origin }) => {
  copy.remove();
  origin.style.visibility = '';
});

/** Rozměr písmen, ne bloku kolem nich, ten bývá přes celou šířku. */
function inked(el: HTMLElement): DOMRect {
  if (el.dataset.fly !== 'name' && el.dataset.land !== 'name') return el.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(el);
  return range.getBoundingClientRect();
}

function lift(el: HTMLElement, box: DOMRect): HTMLElement {
  const look = getComputedStyle(el);
  let copy: HTMLElement;
  if (el.dataset.fly === 'name') {
    copy = document.createElement('span');
    copy.textContent = el.textContent;
  } else {
    copy = el.cloneNode(true) as HTMLElement;
  }
  copy.setAttribute('aria-hidden', 'true');
  Object.assign(copy.style, {
    position: 'fixed', zIndex: '400', margin: '0', pointerEvents: 'none', transformOrigin: '0 0', whiteSpace: 'nowrap',
    left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`,
    font: look.font, lineHeight: `${box.height}px`, letterSpacing: look.letterSpacing, color: look.color,
  });
  document.body.appendChild(copy);
  return copy;
}

/** `row` je řádek, díly k přeletu mají `data-fly`. */
export function takeOff(key: string, name: string, row: HTMLElement | null): void {
  drop(flying);
  flying = null;
  if (!row) return;
  const parts = calm() ? [] : [...row.querySelectorAll<HTMLElement>('[data-fly]')].map((el) => {
    const from = inked(el);
    const copy = lift(el, from);
    el.style.visibility = 'hidden';
    return { role: el.dataset.fly || '', from, origin: el, copy };
  });
  const flight: Flight = { key, name, parts };
  flying = flight;
  // Když detail nedorazí, kopie nesmí zůstat viset.
  window.setTimeout(() => { if (flying === flight) { drop(flight); flying = null; } }, 700);
}

/** Jméno, na které se právě kliklo, pro nadpis ještě před příchodem dat. */
export const nameOf = (key: string): string | null => (flying?.key === key ? flying.name : null);

/** Posun, který na předcích teprve doběhne, do cíle nepatří. */
function settled(el: HTMLElement): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    const { transform } = getComputedStyle(node);
    if (transform === 'none') continue;
    const matrix = new DOMMatrixReadOnly(transform);
    x += matrix.m41;
    y += matrix.m42;
  }
  return { x, y };
}

/** Cíl je schovaný stylem, ne na prvku: za letu ho může vystřídat skutečný nadpis z dat. */
const landing = new Set<string>();
const cover = () => {
  if (landing.size) document.documentElement.dataset.landing = [...landing].join(' ');
  else delete document.documentElement.dataset.landing;
};

export function land(key: string, head: HTMLElement | null): void {
  const flight = flying;
  if (!flight || flight.key !== key || !head) return;
  flying = null;
  flight.parts.forEach(({ role, from, copy, origin }) => {
    // Na telefonu seznam pod detailem zůstává, po návratu v něm jméno nesmí chybět.
    origin.style.visibility = '';
    const target = head.querySelector<HTMLElement>(`[data-land="${role}"]`);
    if (!target) {
      copy.remove();
      return;
    }
    const to = inked(target);
    const look = getComputedStyle(target);
    const scale = role === 'name' ? parseFloat(look.fontSize) / parseFloat(getComputedStyle(copy).fontSize) : to.height / Math.max(1, from.height);
    // Dlouhé jméno se v nadpisu láme na víc řádků, to už není tentýž tvar.
    if (role === 'name' && to.height > from.height * scale * 1.5) {
      copy.remove();
      return;
    }
    if (role === 'name') Object.assign(copy.style, { fontWeight: look.fontWeight, letterSpacing: `${(parseFloat(look.letterSpacing) || 0) / scale}px` });
    const shift = settled(target);
    const run = copy.animate(
      [{ transform: 'none' }, { transform: `translate(${to.left - shift.x - from.left}px, ${to.top - shift.y - from.top}px) scale(${scale})` }],
      { duration: 420, easing: EASE, fill: 'forwards' },
    );
    landing.add(role);
    cover();
    run.finished.catch(() => undefined).finally(() => {
      landing.delete(role);
      cover();
      copy.remove();
    });
  });
}
