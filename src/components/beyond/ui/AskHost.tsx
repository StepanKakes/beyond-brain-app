import { useEffect, useState } from 'react';
import { AnimatePresence } from 'framer-motion';

import Dialog from './Dialog';
import type { PendingAsk } from './ask';

/** Zobrazuje otázky, o které si řekne `ask()`. */
export default function AskHost() {
  const [open, setOpen] = useState<PendingAsk | null>(null);
  useEffect(() => {
    const onAsk = (e: Event) => {
      e.preventDefault();
      const next = (e as CustomEvent<PendingAsk>).detail;
      setOpen((prev) => {
        prev?.resolve(null);
        return next;
      });
    };
    window.addEventListener('beyond:ask', onAsk);
    return () => window.removeEventListener('beyond:ask', onAsk);
  }, []);

  const answer = (value: string | null) => {
    open?.resolve(value);
    setOpen(null);
  };
  return <AnimatePresence>{open && <Question key="ask" q={open} onAnswer={answer} />}</AnimatePresence>;
}

function Question({ q, onAnswer }: { q: PendingAsk; onAnswer: (value: string | null) => void }) {
  const [value, setValue] = useState(q.input?.value || '');
  return (
    <Dialog title={q.title} onClose={() => onAnswer(null)}>
      <form
        className="bb-form"
        onSubmit={(e) => {
          e.preventDefault();
          onAnswer(q.input ? value : '');
        }}
      >
        {q.text && <p className="bb-dialog__text">{q.text}</p>}
        {q.input && (
          <label className="bb-form__f">
            <span>{q.input.label}</span>
            {q.input.multiline ? (
              <textarea className="bb-inp" rows={3} value={value} placeholder={q.input.placeholder} onChange={(e) => setValue(e.target.value)} autoFocus />
            ) : (
              <input className="bb-inp" type="text" value={value} placeholder={q.input.placeholder} onChange={(e) => setValue(e.target.value)} autoFocus autoComplete="off" />
            )}
          </label>
        )}
        <div className="bb-dialog__acts">
          <button type="button" className="bb-pill" onClick={() => onAnswer(null)}>Zrušit</button>
          <button type="submit" className={`bb-pill ${q.danger ? 'bb-pill--del' : 'bb-pill--primary'}`} autoFocus={!q.input}>{q.confirm || 'Hotovo'}</button>
        </div>
      </form>
    </Dialog>
  );
}
