import PixelField, { Px } from '../bits/PixelField';

/** Dotaz vpravo a odpověď vlevo, jako chat, který za chvíli přijde. Šířky v bodech, výška bubliny v řádcích. */
const TURNS: { bubble: number; lines: number[] }[] = [
  { bubble: 197, lines: [96, 88, 47] },
  { bubble: 281, lines: [92, 97, 90, 34] },
  { bubble: 149, lines: [95, 61] },
];

/** Otevřený chat, než se načte jeho historie. Čeká dole, kde bude poslední zpráva. */
export default function ThreadWaiting({ className = '' }: { className?: string }) {
  return (
    <PixelField className={`bb-thwait ${className}`.trimEnd()} label="Načítám chat">
      {TURNS.map(({ bubble, lines }) => (
        <div key={bubble} className="bb-thwait__turn">
          <Px w={bubble} h={41} className="bb-px__m--bubble" />
          <div className="bb-thwait__text">
            {lines.map((line) => <Px key={line} w={`${line}%`} />)}
          </div>
        </div>
      ))}
    </PixelField>
  );
}
