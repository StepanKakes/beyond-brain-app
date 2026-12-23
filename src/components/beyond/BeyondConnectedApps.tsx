import { useCallback, useEffect, useState } from 'react';

import { authenticatedFetch } from '../../utils/api';

import { Check, Copy } from './icons';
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
    <section className="mt-8">
      <p className="mb-1 text-[13.5px] font-medium text-beyond-ink">Brain v Claudu a ChatGPT</p>
      <p className="mb-3 text-[12.5px] text-beyond-dim">
        Adresu vlož v aplikaci jako vlastní konektor a přihlas se svým účtem do brainu. Úkoly fungují vždycky, čtení klientů a hovorů povolíš při přihlášení
      </p>

      {data && (
        <div className="flex items-center gap-2 rounded-2xl border border-beyond-line py-2 pl-4 pr-2">
          <span className="min-w-0 flex-1 select-all truncate font-mono text-[12.5px] text-beyond-ink">{data.url}</span>
          <button
            type="button"
            onClick={() => void copy()}
            className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-full bg-beyond-ink/[0.04] px-3 py-1.5 text-[12px] font-medium text-beyond-dim transition-colors hover:bg-beyond-ink/[0.08]"
          >
            {copied ? <Check className="h-[13px] w-[13px]" /> : <Copy className="h-[13px] w-[13px]" />}
            {copied ? 'Zkopírováno' : 'Zkopírovat'}
          </button>
        </div>
      )}

      {data && data.apps.length > 0 && (
        <ul className="mt-2 flex flex-col gap-2">
          {data.apps.map((app) => (
            <li key={app.clientId} className="flex items-center gap-3 rounded-2xl border border-beyond-line px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-medium text-beyond-ink">{app.name}</p>
                <p className="truncate text-[12px] text-beyond-faint">
                  Připojeno {dayOf(app.connectedAt)}
                  {app.lastUsedAt ? `, naposledy použito ${dayOf(app.lastUsedAt)}` : ''}
                </p>
              </div>
              <HoldToDelete onDelete={() => void disconnect(app.clientId)} doneLabel="Odpojeno">
                Podrž a odpoj
              </HoldToDelete>
            </li>
          ))}
        </ul>
      )}

      {error && <p className="mt-2 text-[12.5px] text-[color:var(--bb-danger)]">{error}</p>}
    </section>
  );
}
