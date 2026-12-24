import { useCallback, useEffect, useState } from 'react';

import { authenticatedFetch } from '../../utils/api';

import { Check, Copy } from './icons';
import { Group, Row } from './settings/parts';
import { RowsWaiting } from './settings/RowsWaiting';
import { HoldToDelete } from './ui';

/**
 * The other direction of Konektory: apps like Claude or ChatGPT that this
 * person let into the brain's tasks, with the address to add a new one.
 */

type ConnectedApp = { clientId: string; name: string; connectedAt: number; lastUsedAt: number | null };
type Payload = { url: string; apps: ConnectedApp[] };

const PATH = '/api/beyond/velin/aplikace';
const dayOf = (ms: number) => new Date(ms).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' });

export default function BeyondConnectedApps() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await authenticatedFetch(PATH);
      if (!res.ok) throw new Error();
      setData((await res.json()) as Payload);
      setError('');
    } catch {
      setError('Připojené aplikace se nenačetly');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const copy = async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(data.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setError('Adresu se nepovedlo zkopírovat, označ ji a zkopíruj ručně');
    }
  };

  const disconnect = async (clientId: string) => {
    const res = await authenticatedFetch(`${PATH}/${encodeURIComponent(clientId)}`, { method: 'DELETE' }).catch(() => null);
    if (!res?.ok) {
      setError('Odpojení se nepovedlo, zkus to znovu');
      return;
    }
    await load();
  };

  return (
    <>
      <Group title="Adresa brainu" text="Vlož ji v aplikaci jako vlastní konektor a přihlas se svým účtem do brainu. Úkoly fungují vždycky, čtení klientů a hovorů povolíš při přihlášení">
        <div className="bb-sr">
          <span className="bb-cn__url" style={{ flex: 1, userSelect: 'all' }}>{data?.url || '…'}</span>
          <button type="button" className="bb-pill" disabled={!data} onClick={() => void copy()}>
            {copied ? <Check size={16} /> : <Copy size={16} />}
            {copied ? 'Zkopírováno' : 'Zkopírovat'}
          </button>
        </div>
      </Group>
      <Group title="Připojené aplikace">
        {data?.apps.length ? (
          data.apps.map((app) => (
            <Row
              key={app.clientId}
              title={app.name}
              sub={`Připojeno ${dayOf(app.connectedAt)}${app.lastUsedAt ? `, naposledy použito ${dayOf(app.lastUsedAt)}` : ''}`}
            >
              <HoldToDelete onDelete={() => void disconnect(app.clientId)} doneLabel="Odpojeno">Podrž a odpoj</HoldToDelete>
            </Row>
          ))
        ) : !data && !error ? (
          <RowsWaiting control />
        ) : (
          <div className="bb-sr"><span className="bb-sr__s">{data ? 'Zatím žádná' : ''}</span></div>
        )}
      </Group>
      {error && <p className="bb-sg__err">{error}</p>}
    </>
  );
}
