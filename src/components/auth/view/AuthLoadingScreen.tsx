import { useState, type CSSProperties } from 'react';

import { START_RINGS } from '../../beyond/startRings';

/**
 * Naváže na úvodní obrazovku z index.html: stejný obraz na stejném místě a animace
 * pokračuje od chvíle, kdy se stránka otevřela, takže výměna není vidět.
 */
export default function AuthLoadingScreen() {
  const [elapsed] = useState(() => {
    const painted = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0;
    return Math.round(performance.now() - painted);
  });
  return (
    <div className="bb-start" role="status" aria-label="Načítám" style={{ '--start-at': `${-elapsed}ms` } as CSSProperties}>
      <svg viewBox="0 0 144 120" aria-hidden="true">
        {START_RINGS.map((path, ring) => (
          <path key={path} d={path} style={{ '--r': ring } as CSSProperties} />
        ))}
      </svg>
    </div>
  );
}
