import type { CSSProperties } from 'react';

import './pixel-marks.css';

export type StateKind = 'alert' | 'watch' | 'busy' | 'good' | 'quiet' | 'live';

/** Stav devíti čtverečky: hoří bliká, hlídat a pracuje obíhá, v pořádku stojí, hovor kmitá. */
export function PixelState({ kind, className = '' }: { kind: StateKind; className?: string }) {
  return (
    <svg className={`bb-pst ${className}`.trimEnd()} data-kind={kind} viewBox="0 0 8 8" width="8" height="8" aria-hidden="true">
      {Array.from({ length: 9 }, (_, i) => (
        <rect key={i} x={(i % 3) * 3} y={Math.floor(i / 3) * 3} width="2" height="2" style={{ '--i': i } as CSSProperties} />
      ))}
    </svg>
  );
}

export const severityKind = (severity: string): StateKind =>
  severity === 'critical' ? 'alert' : severity === 'watch' ? 'watch' : 'quiet';

/** Stav klienta i sloupce na nástěnce. */
export const stavKind = (key?: string | null): StateKind =>
  key === 'pozornost' ? 'alert' : key === 'pracuje' ? 'busy' : key === 'skvely' || key === 'work' ? 'good' : 'quiet';

const STEP = 6;
const SQUARE = 5;

/** Program klienta: každý týden má svoje čtverečky a ten dnešní dýchá. */
export function ProgramBar({ week, total, per = 1 }: { week: number | null; total: number | null; per?: number }) {
  if (!week || !total || total > 60) return null;
  const now = Math.min(week, total);
  // Mezi týdny je mezera, ať se dají spočítat. U jednoho čtverečku na týden stačí ta běžná.
  const stride = per * STEP + (per > 1 ? 4 : 0);
  const width = total * stride - (stride - per * STEP) - (STEP - SQUARE);
  return (
    <svg className="bb-prog" viewBox={`0 0 ${width} ${SQUARE}`} width={width} height={SQUARE} role="img" aria-label={`Týden ${week} z ${total}`}>
      {Array.from({ length: total * per }, (_, i) => {
        const at = Math.floor(i / per) + 1;
        return (
          <rect
            key={i}
            x={(at - 1) * stride + (i % per) * STEP}
            y="0"
            width={SQUARE}
            height={SQUARE}
            data-on={at < now ? 'past' : at === now ? 'now' : undefined}
            style={{ '--i': i / per } as CSSProperties}
          />
        );
      })}
    </svg>
  );
}
