import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';

import { X } from '../icons';

/**
 * Jedno okno pro všechny dialogy: stín, nadpis, křížek, Escape a klik vedle.
 * Escape zavře jen nejvyšší okno, proto se událost dál nepouští.
 */
export default function Dialog({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      back?.focus?.();
    };
  }, []);

  return createPortal(
    <motion.div
      className="bb-scope bb-dialog__scrim"
      style={{ animation: 'none', zIndex: 95 }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      role="presentation"
    >
      <motion.div
        className="bb-dialog"
        style={{ animation: 'none' }}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        initial={{ opacity: 0, y: 8, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 4, scale: 0.99 }}
        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="bb-dialog__head">
          <span style={{ flex: 1, minWidth: 0 }}>{title}</span>
          <button type="button" className="bb-ib" onClick={onClose} aria-label="Zavřít"><X size={18} strokeWidth={1.8} /></button>
        </div>
        <div className="bb-dialog__body">{children}</div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}
