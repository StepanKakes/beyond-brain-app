import { useEffect, useState } from 'react';

import { saveSettings } from '../velin/api';
import { toast } from '../ui/toast';
import { Group } from './parts';
import BusyLabel from '../motion/BusyLabel';

export type SettingItem = {
  group: string;
  key: string;
  label: string;
  hint?: string;
  placeholder?: string;
  secret?: boolean;
  restart?: boolean;
  set: boolean;
  source: 'app' | 'env' | 'derived' | null;
  derivedFrom: string | null;
  display: string;
  updatedAt: string | null;
  updatedBy: string | null;
};

const originOf = (i: SettingItem) =>
  i.source === 'env' ? 'Nastavené v .env na stroji' : i.source === 'derived' ? `Bere se z: ${i.derivedFrom}` : null;

/**
 * Hodnoty jedné služby. Každá služba má vlastní formulář a vlastní uložení,
 * takže změna u jedné nikdy neuloží rozepsané pole jiné.
 */
export default function EnvForm({ title, items, onSaved }: { title?: string; items: SettingItem[]; onSaved: () => void }) {
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Po uložení tlačítko ještě chvíli zůstane, aby bylo vidět potvrzení na něm.
  const [saved, setSaved] = useState(false);
  const dirty = Object.keys(edits).length > 0;

  useEffect(() => {
    if (!saved) return undefined;
    const timer = window.setTimeout(() => setSaved(false), 1100);
    return () => window.clearTimeout(timer);
  }, [saved]);

  const put = (key: string, value: string) =>
    setEdits((cur) => {
      if (value !== '') return { ...cur, [key]: value };
      const next = { ...cur };
      delete next[key];
      return next;
    });

  const save = async (values: Record<string, string>) => {
    setBusy(true);
    setErr(null);
    try {
      const { changed } = await saveSettings(values);
      const restart = items.filter((i) => changed?.includes(i.key) && i.restart).map((i) => i.label);
      toast('Uloženo', restart.length ? `Restart služby potřebuje: ${restart.join(', ')}` : 'Platí hned');
      setEdits((cur) => Object.fromEntries(Object.entries(cur).filter(([k]) => !(k in values))));
      setSaved(dirty);
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Uložení se nepovedlo');
    } finally {
      setBusy(false);
    }
  };

  if (!items.length) return null;
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (dirty) void save(edits); }}>
      <Group title={title}>
        {items.map((i) => {
          const origin = originOf(i);
          return (
            <div key={i.key} className="bb-sr" data-stack="true">
              <div className="bb-sr__l">
                <label className="bb-sr__t" htmlFor={`set-${i.key}`}>
                  {i.label}
                  {i.set && <span className="bb-sr__ok">nastaveno</span>}
                </label>
                {(i.hint || origin) && <span className="bb-sr__s">{i.hint}{i.hint && origin ? ' ' : ''}{origin}</span>}
              </div>
              <div className="bb-sr__f">
                <input
                  id={`set-${i.key}`}
                  className="bb-inp"
                  type={i.secret ? 'password' : 'text'}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={i.set ? i.display : i.placeholder || 'Nevyplněno'}
                  value={edits[i.key] ?? ''}
                  onChange={(e) => put(i.key, e.target.value)}
                />
                {i.source === 'app' && !(i.key in edits) && (
                  <button type="button" className="bb-pill bb-pill--danger" disabled={busy} onClick={() => void save({ [i.key]: '' })}>Vymazat</button>
                )}
              </div>
            </div>
          );
        })}
        {(dirty || err || saved) && (
          <div className="bb-sg__save">
            {err && <span className="bb-sg__err">{err}</span>}
            <button type="button" className="bb-pill" disabled={busy || !(dirty || err)} onClick={() => { setEdits({}); setErr(null); }}>Zahodit</button>
            <button type="submit" className="bb-pill bb-pill--primary" disabled={busy || !dirty}><BusyLabel busy={busy} during="Ukládám" done="Uloženo" failed={Boolean(err)}>Uložit</BusyLabel></button>
          </div>
        )}
      </Group>
    </form>
  );
}
