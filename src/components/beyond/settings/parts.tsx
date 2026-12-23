import type { ReactNode } from 'react';

/** Stavebnice nastavení: skupina s nadpisem a řádky v jedné kartě. */

export function Group({ title, text, children, action }: { title?: ReactNode; text?: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="bb-sg">
      {(title || action) && (
        <div className="bb-sg__h">
          <h2>{title}</h2>
          {action}
        </div>
      )}
      <div className="bb-sg__card">{children}</div>
      {text && <p className="bb-sg__t">{text}</p>}
    </section>
  );
}

/** Řádek: vlevo co to je, vpravo ovládání. */
export function Row({ title, sub, children, stack }: { title: ReactNode; sub?: ReactNode; children?: ReactNode; stack?: boolean }) {
  return (
    <div className="bb-sr" data-stack={stack ? 'true' : undefined}>
      <div className="bb-sr__l">
        <span className="bb-sr__t">{title}</span>
        {sub && <span className="bb-sr__s">{sub}</span>}
      </div>
      {children && <div className="bb-sr__r">{children}</div>}
    </div>
  );
}
