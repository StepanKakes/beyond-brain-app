import { useEffect, useState } from 'react';
import { AnimatePresence } from 'framer-motion';

import { UserPlus } from '../icons';
import Dialog from '../ui/Dialog';
import { Group, Row } from '../settings/parts';
import { RowsWaiting } from '../settings/RowsWaiting';

import { authenticatedFetch } from '../../../utils/api';
import BusyLabel from '../motion/BusyLabel';

/**
 * Beyond Brain — the team, in Settings.
 *
 * Two people run the client side and the velín attributes promises and calls to
 * them, so each needs their own login rather than a shared one: a shared
 * account cannot answer "whose task is this" or "whose call is running".
 *
 * Accounts are created from inside a session on purpose. The unauthenticated
 * `/register` stays the one-time first-run setup, so opening the app to a
 * second person never opens registration to anyone who can reach the port.
 *
 * The form lives in a dialog: adding a teammate is a rare act and a permanently
 * visible password field is noise.
 */

type TeamMember = {
  id: number;
  username: string;
  lastLogin: string | null;
  person: { key: string; displayName: string } | null;
  isMe: boolean;
};

export default function TeamSection() {
  const [members, setMembers] = useState<TeamMember[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const res = await authenticatedFetch('/api/auth/users');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { users: TeamMember[] };
      setMembers(body.users);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nepovedlo se načíst tým');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await authenticatedFetch('/api/auth/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(body?.error || `HTTP ${res.status}`);
      setUsername('');
      setPassword('');
      setAdding(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nepovedlo se přidat');
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    setAdding(false);
    setError(null);
  };
  return (
    <>
      <Group
        action={<button type="button" className="bb-pill bb-pill--sm" onClick={() => setAdding(true)}><UserPlus size={15} /> Přidat člověka</button>}
        title="Lidé"
      >
        {members?.length ? (
          members.map((m) => (
            <Row
              key={m.id}
              title={m.person?.displayName || m.username}
              sub={m.person ? m.username : 'Bez napojení na jméno v brainu'}
            >
              {m.isMe && <span className="bb-sr__ok">to jsi ty</span>}
            </Row>
          ))
        ) : error ? (
          <div className="bb-sr"><span className="bb-sr__s">{error}</span></div>
        ) : (
          <RowsWaiting rows={3} />
        )}
      </Group>
      <AnimatePresence>
        {adding && (
          <Dialog title="Přidat člověka" onClose={close}>
            <form className="bb-form" onSubmit={(e) => void submit(e)}>
              <label className="bb-form__f">
                <span>Přihlašovací jméno</span>
                <input className="bb-inp" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" autoFocus />
              </label>
              <label className="bb-form__f">
                <span>Heslo, aspoň 6 znaků</span>
                <input className="bb-inp" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
              </label>
              <p className="bb-dialog__text">
                Jméno tim, stepan nebo jirka se samo napojí na jméno, kterým brain podepisuje sliby a hovory
              </p>
              {error && <p className="bb-sg__err">{error}</p>}
              <div className="bb-dialog__acts">
                <button type="button" className="bb-pill" onClick={close}>Zrušit</button>
                <button type="submit" className="bb-pill bb-pill--primary" disabled={busy || username.trim().length < 3 || password.length < 6}>
                  <BusyLabel busy={busy} during="Zakládám" failed={Boolean(error)}>Založit</BusyLabel>
                </button>
              </div>
            </form>
          </Dialog>
        )}
      </AnimatePresence>
    </>
  );
}
