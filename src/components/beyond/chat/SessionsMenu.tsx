import { useEffect, useRef } from 'react';
import { motion } from 'framer-motion';

import type { BeyondSession } from '../beyondSessionsApi';
import { Trash2 } from '../icons';
import { relativeTime } from './format';

/**
 * Dřívější chaty jednoho klienta, visí pod názvem chatu. Obecné chaty tu nejsou,
 * ty má vedle sebe boční panel i s hledáním.
 */
export default function SessionsMenu({
  sessions,
  activeUuid,
  onPick,
  onDelete,
  onClose,
}: {
  sessions: BeyondSession[];
  activeUuid: string | null;
  onPick: (uuid: string) => void;
  onDelete: (uuid: string) => void;
  onClose: () => void;
}) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <div className="fixed inset-0 z-30" onClick={onClose} aria-hidden="true" />
      <motion.div
        className="bb-menu bb-menu--under bb-hist"
        initial={{ opacity: 0, y: -4 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4 }}
        transition={{ duration: 0.16, ease: 'easeOut' }}
      >
        {sessions.length === 0 && <p className="bb-hist__none">Zatím žádný dřívější chat</p>}
        {sessions.map((s) => (
          <div key={s.uuid} className="bb-hist__row" aria-current={s.uuid === activeUuid ? 'true' : undefined}>
            <button type="button" className="bb-hist__b" onClick={() => onPick(s.uuid)}>
              <span>{s.title}</span>
              <small>{relativeTime(s.lastUsedAt)}</small>
            </button>
            <button type="button" className="bb-hist__x" onClick={() => onDelete(s.uuid)} aria-label={`Smazat chat ${s.title}`}>
              <Trash2 size={15} strokeWidth={1.8} />
            </button>
          </div>
        ))}
      </motion.div>
    </>
  );
}
