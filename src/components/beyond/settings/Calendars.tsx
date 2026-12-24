import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence } from 'framer-motion';

import Dialog from '../ui/Dialog';
import { ask } from '../ui/ask';
import { fetchGoogleStatus, fetchVelin, saveSettings, startGoogle, type GoogleStatus, type Velin } from '../velin/api';
import { Group, Row } from './parts';
import BusyLabel from '../motion/BusyLabel';

/** Kalendáře: Google účet na plánování schůzek a společný Beyond kalendář. */

const SHARED = { key: 'beyond', name: 'Beyond kalendář' };
const KEY = 'BEYOND_ICS_BEYOND';

export default function Calendars({ onChanged }: { onChanged: () => void }) {
  const [google, setGoogle] = useState<GoogleStatus | null>(null);
  const [calls, setCalls] = useState<Velin['calls'] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [wiring, setWiring] = useState(false);

  const load = useCallback(() => {
    fetchGoogleStatus().then(setGoogle).catch(() => setGoogle(null));
    fetchVelin().then((v) => setCalls(v.calls)).catch(() => setCalls(null));
  }, []);
  // Souhlas u Googlu se dává v jiné kartě, po návratu se stav přečte znovu.
  useEffect(() => {
    load();
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [load]);

  const connect = async () => {
    setErr(null);
    try {
      const { url } = await startGoogle();
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Nešlo začít');
    }
  };

  const shared = Boolean(calls?.calendars?.[SHARED.key]);
  const problem = calls?.calendarErrors?.[SHARED.key] || null;
  return (
    <>
      <Group title="Google Kalendář">
        <Row
          title="Plánování schůzek"
          sub={err || (google?.connected ? google.account || 'Google účet je připojený' : google && !google.configured ? 'Nejdřív vyplň Google Client ID a Secret níž' : 'Brain přes něj zakládá schůzky a posílá pozvánky')}
        >
          {google?.connected ? (
            <span className="bb-sr__ok">připojeno</span>
          ) : (
            <button type="button" className="bb-pill bb-pill--primary" disabled={!google?.configured} onClick={() => void connect()}>Povolit</button>
          )}
        </Row>
        <Row title={SHARED.name} sub={problem ? `Nejde načíst: ${problem}` : shared ? 'Události se ukazují v Hovorech' : 'Vlož tajnou adresu a události se ukážou v Hovorech'}>
          {shared && !problem && <span className="bb-sr__ok">připojeno</span>}
          <button type="button" className={`bb-pill${shared ? '' : ' bb-pill--primary'}`} onClick={() => setWiring(true)}>
            {problem ? 'Napojit znovu' : shared ? 'Změnit' : 'Napojit'}
          </button>
        </Row>
      </Group>
      <AnimatePresence>
        {wiring && (
          <CalendarDialog
            connected={shared}
            problem={problem}
            onClose={() => setWiring(false)}
            onSaved={() => { setWiring(false); load(); onChanged(); }}
          />
        )}
      </AnimatePresence>
    </>
  );
}

/** Jedna tajná iCal adresa, vložená jednou. Nic, co by vypršelo. */
function CalendarDialog({ connected, problem, onClose, onSaved }: { connected: boolean; problem: string | null; onClose: () => void; onSaved: () => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(problem);
  const save = async (value: string) => {
    setBusy(true);
    setErr(null);
    try {
      await saveSettings({ [KEY]: value });
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Uložení se nepovedlo');
      setBusy(false);
    }
  };
  const disconnect = async () => {
    const sure = await ask({ title: `Odpojit ${SHARED.name}`, text: 'Hovory z něj se přestanou načítat. Znovu ho napojíš stejnou adresou', confirm: 'Odpojit', danger: true });
    if (sure !== null) await save('');
  };
  const valid = /^https?:\/\/\S+\.ics(\?\S*)?$/i.test(url.trim()) || /^https:\/\/calendar\.google\.com\/calendar\/ical\//i.test(url.trim());
  return (
    <Dialog title={SHARED.name} onClose={onClose}>
      <ol className="bb-cal__steps">
        <li>Otevři <a href="https://calendar.google.com/calendar/r/settings" target="_blank" rel="noreferrer">nastavení Google Kalendáře</a> a vlevo vyber Beyond kalendář</li>
        <li>Sjeď na „Integrace kalendáře“ a zkopíruj <strong>Tajná adresa ve formátu iCal</strong></li>
        <li>Vlož ji sem, do pár minut budou události v Hovorech i s tím, kdo je vede</li>
      </ol>
      <form className="bb-form" onSubmit={(e) => { e.preventDefault(); if (valid) void save(url.trim()); }}>
        <label className="bb-form__f">
          <span>Tajná adresa</span>
          <input className="bb-inp" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" autoFocus />
        </label>
        {err && <p className="bb-sg__err">{err}</p>}
        <div className="bb-dialog__acts">
          {connected && <button type="button" className="bb-pill bb-pill--danger" style={{ marginRight: 'auto' }} disabled={busy} onClick={() => void disconnect()}>Odpojit</button>}
          <button type="button" className="bb-pill" onClick={onClose}>Zrušit</button>
          <button type="submit" className="bb-pill bb-pill--primary" disabled={busy || !valid}><BusyLabel busy={busy} during="Napojuju" failed={Boolean(err)}>Napojit</BusyLabel></button>
        </div>
      </form>
    </Dialog>
  );
}
