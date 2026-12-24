import { useState } from 'react';
import { AnimatePresence } from 'framer-motion';

import { ChevronDown, Plus } from './icons';
import { useBeyondConnectors } from './useBeyondConnectors';
import { HoldToDelete, Spinner, Switch, Tabs } from './ui';
import Dialog from './ui/Dialog';
import { Group, Row } from './settings/parts';
import { RowsWaiting } from './settings/RowsWaiting';
import { applyToCurrentChat } from './beyondConnectorsApi';
import type { Connector, ConnectorStatus, Preset } from './beyondConnectorsApi';
import BusyLabel from './motion/BusyLabel';

/**
 * Beyond Brain — Konektory (MCP servery), jedna oblast nastavení.
 *
 * Nahoře to, co je připojené, se stavem a vypínačem. Pod tím nabídka
 * oblíbených. Přidání vlastního serveru je v okně, aby formulář nezabíral
 * místo pořád.
 */

const STATUS_META: Record<ConnectorStatus, { label: string; tone: string }> = {
  connected: { label: 'Připojeno', tone: 'ok' },
  needs_auth: { label: 'Čeká na přihlášení', tone: 'warn' },
  authorizing: { label: 'Přihlašuje se', tone: 'warn' },
  error: { label: 'Chyba spojení', tone: 'bad' },
  unknown: { label: 'Neověřeno', tone: 'off' },
};

export default function BeyondConnectors() {
  const { connectors, presets, loading, error, create, update, remove, test, connect, finish } =
    useBeyondConnectors(true);
  // A connector whose login ended on a loopback address: the person pastes
  // that address here to finish.
  const [manualFor, setManualFor] = useState<{ id: string; redirectUri: string } | null>(null);
  const [manualUrl, setManualUrl] = useState('');

  const [showForm, setShowForm] = useState(false);
  const [mode, setMode] = useState<'remote' | 'local'>('remote');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [transport, setTransport] = useState<'http' | 'sse'>('http');
  const [command, setCommand] = useState('');
  const [argsStr, setArgsStr] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const [token, setToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const resetForm = () => {
    setName('');
    setUrl('');
    setTransport('http');
    setCommand('');
    setArgsStr('');
    setAdvanced(false);
    setToken('');
    setFormError(null);
  };

  const closeForm = () => {
    setShowForm(false);
    resetForm();
  };

  const applyPreset = (p: Preset) => {
    resetForm();
    setMode('remote');
    setName(p.name);
    setUrl(p.url);
    setTransport(p.transport === 'sse' ? 'sse' : 'http');
    setShowForm(true);
  };

  const handleSubmit = async () => {
    setFormError(null);
    const trimmedName = name.trim();
    if (!trimmedName) return setFormError('Napiš název');

    try {
      setSubmitting(true);
      let created: Connector;
      if (mode === 'local') {
        if (!command.trim()) return setFormError('Napiš příkaz');
        const args = argsStr.trim() ? argsStr.trim().split(/\s+/) : [];
        created = await create({ name: trimmedName, transport: 'stdio', command: command.trim(), args });
      } else {
        if (!url.trim()) return setFormError('Vlož adresu serveru');
        const useToken = advanced && token.trim();
        created = await create({
          name: trimmedName,
          transport,
          url: url.trim(),
          ...(useToken
            ? { auth: 'token' as const, headers: { Authorization: `Bearer ${token.trim()}` } }
            : {}),
        });
      }

      closeForm();

      // If the server needs OAuth, kick off the browser flow immediately.
      if (created.auth === 'oauth' && !(created.oauth?.connected)) {
        setNotice(`${created.name} vyžaduje přihlášení, otevírám okno`);
        setBusyId(created.id);
        const res = await connect(created.id);
        setBusyId(null);
        if (!res.ok) {
          setNotice(res.error || 'Přihlášení se nepovedlo');
          return;
        }
        await applyLive(`${created.name} připojeno.`);
      } else {
        await applyLive(`${created.name} přidán.`);
      }
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Přidání se nepovedlo');
    } finally {
      setSubmitting(false);
    }
  };

  const withBusy = async (id: string, fn: () => Promise<void>) => {
    setBusyId(id);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Nepovedlo se to');
    } finally {
      setBusyId(null);
    }
  };

  /** Hot-attach the connector set to the chat that's open behind this panel, so
   *  it works in the CURRENT thread without starting a new one. */
  const applyLive = async (label: string) => {
    const applied = await applyToCurrentChat();
    if (applied.ok && applied.live) {
      setNotice(`${label} Platí i v otevřeném chatu`);
    } else {
      setNotice(`${label} Platí v novém chatu`);
    }
  };

  const handleConnect = (c: Connector) =>
    withBusy(c.id, async () => {
      setNotice(`Otevírám přihlášení pro ${c.name}`);
      const res = await connect(c.id);
      if (res.manual) {
        setManualFor({ id: c.id, redirectUri: res.redirectUri || 'http://127.0.0.1:3001/callback' });
        setManualUrl('');
        setNotice(null);
        return;
      }
      if (!res.ok) {
        setNotice(res.error || 'Přihlášení se nepovedlo');
        return;
      }
      setNotice(`${c.name} připojeno. Zapínám v otevřeném chatu`);
      await applyLive(`${c.name} připojeno.`);
    });

  const handleFinish = (c: Connector) =>
    withBusy(c.id, async () => {
      const res = await finish(c.id, manualUrl.trim());
      if (!res.ok) {
        setNotice('Přihlášení se nepovedlo dokončit');
        return;
      }
      setManualFor(null);
      setManualUrl('');
      setNotice(`${c.name} připojeno. Zapínám v otevřeném chatu`);
      await applyLive(`${c.name} připojeno.`);
    });

  const handleApply = (c: Connector) =>
    withBusy(c.id, async () => {
      setNotice('Zapínám v otevřeném chatu');
      await applyLive('Hotovo.');
    });

  const handleTest = (c: Connector) =>
    withBusy(c.id, async () => {
      const res = await test(c.id);
      const label = STATUS_META[res.status]?.label || res.status;
      setNotice(`Test ${c.name}: ${label}${res.detail ? `, ${res.detail}` : ''}`);
    });

  const handleToggle = (c: Connector) =>
    withBusy(c.id, () => update(c.id, { enabled: !c.enabled }));

  const handleRemove = (c: Connector) => {
    return withBusy(c.id, () => remove(c.id));
  };

  const mine = new Set(connectors.map((c) => c.name.toLowerCase()));
  const offered = presets.filter((p) => !mine.has(p.name.toLowerCase()));

  return (
    <>
      {notice && <p className="bb-sg__note bb-enter" role="status">{notice}</p>}

      <Group
        title="Moje konektory"
        action={(
          <button type="button" className="bb-pill bb-pill--sm" onClick={() => { resetForm(); setShowForm(true); }}>
            <Plus size={15} /> Přidat vlastní
          </button>
        )}
      >
        {loading && connectors.length === 0 ? (
          <RowsWaiting rows={3} control />
        ) : error ? (
          <div className="bb-sr"><span className="bb-sg__err">{error}</span></div>
        ) : connectors.length === 0 ? (
          <div className="bb-sr"><span className="bb-sr__s">Zatím žádný, vyber si níž nebo přidej vlastní</span></div>
        ) : (
          connectors.map((c) => (
            <ConnectorRow
              key={c.id}
              connector={c}
              busy={busyId === c.id}
              onConnect={() => handleConnect(c)}
              manual={manualFor?.id === c.id ? { redirectUri: manualFor.redirectUri, url: manualUrl, setUrl: setManualUrl, onFinish: () => handleFinish(c), onCancel: () => setManualFor(null) } : null}
              onApply={() => handleApply(c)}
              onTest={() => handleTest(c)}
              onToggle={() => handleToggle(c)}
              onRemove={() => handleRemove(c)}
            />
          ))
        )}
      </Group>

      {offered.length > 0 && (
        <Group title="Oblíbené">
          {offered.map((p) => (
            <Row key={p.id} title={p.name} sub={p.description}>
              <button type="button" className="bb-pill" onClick={() => applyPreset(p)}>Přidat</button>
            </Row>
          ))}
        </Group>
      )}

      <AnimatePresence>
        {showForm && (
          <Dialog title={name && url ? `Přidat ${name}` : 'Vlastní konektor'} onClose={closeForm}>
            <AddForm
              mode={mode}
              setMode={setMode}
              name={name}
              setName={setName}
              url={url}
              setUrl={setUrl}
              transport={transport}
              setTransport={setTransport}
              command={command}
              setCommand={setCommand}
              argsStr={argsStr}
              setArgsStr={setArgsStr}
              advanced={advanced}
              setAdvanced={setAdvanced}
              token={token}
              setToken={setToken}
              submitting={submitting}
              formError={formError}
              onSubmit={() => void handleSubmit()}
              onCancel={closeForm}
            />
          </Dialog>
        )}
      </AnimatePresence>
    </>
  );
}

// ---------------------------------------------------------------------------
// Add form
// ---------------------------------------------------------------------------
type AddFormProps = {
  mode: 'remote' | 'local';
  setMode: (m: 'remote' | 'local') => void;
  name: string;
  setName: (v: string) => void;
  url: string;
  setUrl: (v: string) => void;
  transport: 'http' | 'sse';
  setTransport: (v: 'http' | 'sse') => void;
  command: string;
  setCommand: (v: string) => void;
  argsStr: string;
  setArgsStr: (v: string) => void;
  advanced: boolean;
  setAdvanced: (v: boolean) => void;
  token: string;
  setToken: (v: string) => void;
  submitting: boolean;
  formError: string | null;
  onSubmit: () => void;
  onCancel: () => void;
};

function AddForm(p: AddFormProps) {
  return (
    <form className="bb-form" onSubmit={(e) => { e.preventDefault(); p.onSubmit(); }}>
      <Tabs
        label="Druh konektoru"
        value={p.mode}
        onChange={(v) => p.setMode(v as typeof p.mode)}
        items={[{ key: 'remote', label: 'Na internetu' }, { key: 'local', label: 'Na stroji brainu' }]}
      />
      <label className="bb-form__f">
        <span>Název</span>
        <input className="bb-inp" placeholder="Notion" value={p.name} onChange={(e) => p.setName(e.target.value)} autoFocus />
      </label>
      {p.mode === 'remote' ? (
        <>
          <label className="bb-form__f">
            <span>Adresa serveru</span>
            <input className="bb-inp" placeholder="https://mcp.priklad.com/mcp" value={p.url} onChange={(e) => p.setUrl(e.target.value)} />
          </label>
          <button type="button" className="bb-more-b" aria-expanded={p.advanced} onClick={() => p.setAdvanced(!p.advanced)}>
            <ChevronDown size={14} /> Pokročilé
          </button>
          {p.advanced && (
            <div className="bb-form bb-enter">
              <div className="bb-form__f">
                <span>Přenos</span>
                <Tabs label="Přenos" value={p.transport} onChange={(v) => p.setTransport(v as typeof p.transport)} items={[{ key: 'http', label: 'HTTP' }, { key: 'sse', label: 'SSE' }]} />
              </div>
              <label className="bb-form__f">
                <span>Token, jen když server nemá vlastní přihlášení</span>
                <input className="bb-inp" type="password" autoComplete="off" value={p.token} onChange={(e) => p.setToken(e.target.value)} />
              </label>
            </div>
          )}
        </>
      ) : (
        <>
          <label className="bb-form__f">
            <span>Příkaz</span>
            <input className="bb-inp" placeholder="npx" value={p.command} onChange={(e) => p.setCommand(e.target.value)} />
          </label>
          <label className="bb-form__f">
            <span>Argumenty oddělené mezerou</span>
            <input className="bb-inp" placeholder="-y @modelcontextprotocol/server-everything" value={p.argsStr} onChange={(e) => p.setArgsStr(e.target.value)} />
          </label>
        </>
      )}
      {p.formError && <p className="bb-sg__err">{p.formError}</p>}
      <div className="bb-dialog__acts">
        <button type="button" className="bb-pill" onClick={p.onCancel}>Zrušit</button>
        <button type="submit" className="bb-pill bb-pill--primary" disabled={p.submitting}>{p.submitting && <Spinner size={14} />} Přidat</button>
      </div>
    </form>
  );
}

/** Jeden konektor: stav a vypínač v řádku, ostatní po rozbalení. */
function ConnectorRow({
  connector: c, busy, onConnect, manual, onApply, onTest, onToggle, onRemove,
}: {
  connector: Connector;
  busy: boolean;
  onConnect: () => void;
  manual: { redirectUri: string; url: string; setUrl: (v: string) => void; onFinish: () => void; onCancel: () => void } | null;
  onApply: () => void;
  onTest: () => void;
  onToggle: () => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const isRemote = c.transport !== 'stdio';
  const needsConnect = c.auth === 'oauth' && (c.status === 'needs_auth' || c.status === 'error' || !c.oauth?.connected);
  const status = !c.enabled ? { label: 'Vypnuto', tone: 'off' } : STATUS_META[c.status] || STATUS_META.unknown;

  return (
    <div className="bb-cn">
      <div className="bb-sr">
        <button type="button" className="bb-cn__b" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <ChevronDown size={16} className="bb-cn__chev" aria-hidden />
          <span className="bb-sr__l">
            <span className="bb-sr__t">{c.name}</span>
            <span className="bb-cn__st" data-tone={status.tone}>{status.label}</span>
          </span>
        </button>
        <div className="bb-sr__r">
          {busy && <Spinner size={16} />}
          {needsConnect && c.enabled && <button type="button" className="bb-pill bb-pill--primary" disabled={busy} onClick={onConnect}>Připojit</button>}
          <Switch on={c.enabled} onChange={onToggle} label={`Konektor ${c.name}`} />
        </div>
      </div>

      {manual && (
        <div className="bb-cn__more bb-form bb-enter">
          <p className="bb-dialog__text">
            Tenhle server neumí přesměrovat zpátky sem. Přihlas se v otevřeném okně, skončí na stránce, která nejde načíst.
            Zkopíruj její celou adresu a vlož ji sem
          </p>
          <input id={`bb-oauth-finish-${c.id}`} className="bb-inp" type="url" value={manual.url} onChange={(e) => manual.setUrl(e.target.value)} placeholder={`${manual.redirectUri}?code=…`} />
          <div className="bb-dialog__acts">
            <button type="button" className="bb-pill" disabled={busy} onClick={manual.onCancel}>Zrušit</button>
            <button type="button" className="bb-pill bb-pill--primary" disabled={busy || !manual.url.trim()} onClick={manual.onFinish}><BusyLabel busy={busy} during="Dokončuju">Dokončit</BusyLabel></button>
          </div>
        </div>
      )}

      {open && (
        <div className="bb-cn__more bb-enter">
          <p className="bb-cn__url">{isRemote ? c.url : `${c.command} ${c.args.join(' ')}`.trim()}</p>
          {c.status === 'error' && c.lastError && <p className="bb-sg__err">{c.lastError}</p>}
          <div className="bb-cn__acts">
            {c.enabled && <button type="button" className="bb-pill bb-pill--sm" disabled={busy} onClick={onApply}>Použít v otevřeném chatu</button>}
            {c.auth === 'oauth' && !needsConnect && <button type="button" className="bb-pill bb-pill--sm" disabled={busy} onClick={onConnect}>Přihlásit znovu</button>}
            {isRemote && <button type="button" className="bb-pill bb-pill--sm" disabled={busy} onClick={onTest}><BusyLabel busy={busy} during="Zkouším" done="Vyzkoušeno" failed={c.status === 'error'}>Vyzkoušet spojení</BusyLabel></button>}
            <HoldToDelete onDelete={onRemove} disabled={busy} doneLabel="Odebráno">Podrž a odeber</HoldToDelete>
          </div>
        </div>
      )}
    </div>
  );
}
