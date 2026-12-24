import { useCallback, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { RefreshCw, ArrowUp, ArrowDown, AlertCircle } from './icons';
import { authenticatedFetch } from '../../utils/api';

/**
 * Beyond Brain — repo status card.
 *
 * Tiny GitHub-Desktop-like header for the sidebar. Polls
 * `/api/beyond/repo-status` every 60s, colors a dot:
 *  - green: clean + in sync with origin
 *  - amber: ahead/behind (safe to sync)
 *  - red:   dirty local changes or diverged history
 *
 * Click the sync icon → POST `/api/beyond/sync` which fetches first, then
 * pulls/pushes based on the current state. Shows the action outcome inline
 * for a few seconds.
 */

type RepoStatus = {
  exists: boolean;
  branch?: string;
  ahead?: number;
  behind?: number;
  dirty?: boolean;
  dirtyCount?: number;
  dirtyFiles?: { status: string; path: string }[];
  inSync?: boolean;
  label?: string;
  lastFetchAt?: string | null;
};

type Tone = 'green' | 'amber' | 'red' | 'idle';

function toneFor(status: RepoStatus | null): Tone {
  if (!status || !status.exists) return 'idle';
  if (status.dirty) return 'red';
  if ((status.ahead || 0) > 0 && (status.behind || 0) > 0) return 'red';
  if ((status.ahead || 0) > 0 || (status.behind || 0) > 0) return 'amber';
  if (status.inSync) return 'green';
  return 'idle';
}

const TONE_DOT: Record<Tone, string> = {
  green: 'bg-[var(--bb-work)]',
  amber: 'bg-[var(--bb-warn)]',
  red: 'bg-[var(--bb-danger)]',
  idle: 'bg-beyond-ink/15',
};

export default function BeyondRepoStatus({
  onSynced,
}: {
  /** Called after a successful sync so parents can refresh dependent views (file tree, clients). */
  onSynced?: () => void;
}) {
  const [status, setStatus] = useState<RepoStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [flash, setFlash] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [expanded, setExpanded] = useState(false);

  const fetchStatus = useCallback(async (withFetch = false) => {
    try {
      const r = await authenticatedFetch(
        `/api/beyond/repo-status${withFetch ? '?fetch=1' : ''}`,
      );
      if (!r.ok) return;
      const data = (await r.json()) as RepoStatus;
      setStatus(data);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    fetchStatus(false);
    const t = setInterval(() => fetchStatus(false), 60_000);
    return () => clearInterval(t);
  }, [fetchStatus]);

  const sync = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    setFlash(null);
    try {
      const r = await authenticatedFetch('/api/beyond/sync', { method: 'POST' });
      const data = await r.json();
      if (!r.ok || data.ok === false) {
        setFlash({ kind: 'err', text: data.message || data.error || 'Sync selhal' });
        if (data.status) setStatus(data.status);
      } else {
        const parts: string[] = [];
        if (data.committed) parts.push(`commitnuto ${data.committed}`);
        if (data.pulled) parts.push(`staženo ${data.pulled}`);
        if (data.pushed) parts.push(`posláno ${data.pushed}`);
        const text = parts.length ? parts.join(' · ') : 'Aktuální';
        setFlash({ kind: 'ok', text: text.charAt(0).toUpperCase() + text.slice(1) });
        if (data.status) setStatus(data.status);
        onSynced?.();
      }
    } catch (e) {
      setFlash({ kind: 'err', text: e instanceof Error ? e.message : 'Sync selhal' });
    } finally {
      setSyncing(false);
      setTimeout(() => setFlash(null), 3500);
    }
  }, [syncing, onSynced]);

  const tone = toneFor(status);
  const showDetail = expanded && status && status.exists;

  return (
    <div className="bb-repo">
      <div className="bb-repo__row">
        <button type="button" onClick={() => setExpanded((v) => !v)} aria-expanded={Boolean(showDetail)} className="bb-repo__b">
          <span className={`h-2 w-2 flex-shrink-0 ${TONE_DOT[tone]}`} style={{ mask: 'var(--bb-px-s)' }} aria-hidden />
          <span className="bb-repo__t">
            Brain<small>{status?.label || (status === null ? '…' : 'žádné repo')}</small>
          </span>
        </button>
        <button
          type="button"
          onClick={() => void sync()}
          disabled={syncing || !status?.exists}
          title="Synchronizovat brain"
          aria-label="Synchronizovat brain"
          className="bb-ib"
        >
          <RefreshCw className={syncing ? 'animate-spin' : ''} size={16} strokeWidth={1.8} />
        </button>
      </div>

        {flash && (
          <motion.p
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            className={`px-2.5 pb-1.5 text-[12px] ${flash.kind === 'ok' ? 'text-[color:var(--bb-work)]' : 'text-[color:var(--bb-danger)]'}`}
          >
            {flash.text}
          </motion.p>
        )}

        {showDetail && (
          <div className="space-y-1 px-2.5 pb-2 text-[12px] text-beyond-dim">
            <div className="flex items-center gap-2">
              <ArrowUp className="h-[11px] w-[11px]" strokeWidth={1.8} />
              <span>{status?.ahead || 0} k odeslání</span>
            </div>
            <div className="flex items-center gap-2">
              <ArrowDown className="h-[11px] w-[11px]" strokeWidth={1.8} />
              <span>{status?.behind || 0} ke stažení</span>
            </div>
            {status?.dirty && (
              <div className="flex items-start gap-2 text-[color:var(--bb-danger)]">
                <AlertCircle className="mt-0.5 h-[11px] w-[11px] flex-shrink-0" strokeWidth={1.8} />
                <span>
                  Lokální změny ({status.dirtyCount}):{' '}
                  <span className="font-mono text-[12px]">
                    {(status.dirtyFiles || [])
                      .slice(0, 3)
                      .map((f) => f.path)
                      .join(', ')}
                    {(status.dirtyCount || 0) > 3 && '…'}
                  </span>
                </span>
              </div>
            )}
          </div>
        )}
    </div>
  );
}
