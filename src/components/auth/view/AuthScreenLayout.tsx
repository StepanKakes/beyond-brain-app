import type { ReactNode } from 'react';

import BeyondBrainMark from '../../beyond/BeyondBrainMark';

/** Obrazovka před vstupem do appky: mozek, nadpis a pod nimi formulář. */
export default function AuthScreenLayout({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <main className="bb-scope bb-auth">
      <div className="bb-auth__in">
        <BeyondBrainMark size={72} side={0.76} animate="pulse" />
        <h1>{title}</h1>
        {description && <p className="bb-auth__d">{description}</p>}
        {children}
      </div>
    </main>
  );
}
