import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Button, Glass } from 'glisse';

import { czechNote, modelName, sortModels, type ModelInfo } from '../modely';
import { toolTitle } from '../nastroje';
import BeyondBrainMark from '../components/beyond/BeyondBrainMark';
import BeyondLoader from '../components/beyond/BeyondLoader';
import PixelSend from '../components/beyond/bits/PixelSend';
import { MAX_ZIP_BYTES, isZipFile } from '../components/beyond/chat/attachments';
import {
  CUT_OFF_ID,
  CUT_OFF_TEXT,
  foldRun,
  followRun,
  knowsBefore,
  layHistory,
  layRun,
  noPosition,
  readSnapshot,
} from '../components/beyond/chat/runSync';
import { mergeHistory, rebuildHistory, statusLabel, uid } from '../components/beyond/chat/transcript';
import ThreadWaiting from '../components/beyond/chat/ThreadWaiting';
import { useRevealPhase } from '../components/beyond/chat/useRevealPhase';
import type { ChatMessage, ToolStep } from '../components/beyond/chat/types';
import { UKAZKA, api } from './api';
import { Icon } from './icons';
import { UNIVERSAL, replaceTop } from './router';
import { onSocket, sendSocket, type SocketMessage } from './socket';
import { mutate, readCache, useResource, writeCache } from './store';
import { TASKS_KEY, TASKS_PATH } from './Today';
import type { ChatSession, SessionIndex, TasksResponse } from './types';
import { HoldButton, Markdown, Picker, PushedBar, Sheet, plural, toast } from './ui';
import { flyBrain } from '../components/beyond/motion/brainFlight';
import { popIn } from '../components/beyond/motion/rows';

export const CHATS_KEY = 'chaty';

const ALLOWED_KEY = 'bm.allowed-tools';
const allowedTools = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(ALLOWED_KEY) || '[]') as string[];
  } catch {
    return [];
  }
};

const MODEL_KEY = 'bm.model';
const savedModel = (): string => {
  try {
    return localStorage.getItem(MODEL_KEY) || 'opus';
  } catch {
    return 'opus';
  }
};

const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const MAX_TEXT_BYTES = 256 * 1024;
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const TEXT_FILE = /\.(md|txt|json|ya?ml|csv|tsv|log|html?|css|js|ts|tsx|jsx|py|sh|toml|ini|env|jsonl)$/i;

type Attachment = { id: string; kind: 'image' | 'pdf' | 'zip' | 'text'; name: string; mimeType: string; data: string };

function readAttachment(file: File): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const image = file.type.startsWith('image/');
    // Soubory z iCloudu někdy přijdou bez typu, proto i podle přípony.
    const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    const zip = isZipFile(file);
    if (!image && !pdf && !zip && !file.type.startsWith('text/') && !TEXT_FILE.test(file.name)) {
      reject(new Error(`${file.name}: tenhle typ souboru chat neumí`));
      return;
    }
    if (file.size > (zip ? MAX_ZIP_BYTES : pdf ? MAX_PDF_BYTES : image ? MAX_IMAGE_BYTES : MAX_TEXT_BYTES)) {
      reject(new Error(`${file.name}: soubor je moc velký`));
      return;
    }
    const binaryType = zip ? 'application/zip' : pdf ? 'application/pdf' : null;
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`${file.name}: nejde přečíst`));
    reader.onload = () =>
      resolve({
        id: uid(),
        kind: zip ? 'zip' : pdf ? 'pdf' : image ? 'image' : 'text',
        name: file.name || 'Fotka',
        mimeType: binaryType ?? file.type,
        data: binaryType ? String(reader.result).replace(/^data:[^;]*;/, `data:${binaryType};`) : String(reader.result),
      });
    if (image || binaryType) reader.readAsDataURL(file);
    else reader.readAsText(file);
  });
}

/** Název nástroje bez technické předpony. */
const toolLabel = (name: string): string => {
  const { title, sub } = toolTitle(name);
  return sub ? `${title}, ${sub}` : title;
};

const PROMPTS = [
  'Co mám dnes nejdůležitějšího?',
  'Kdo z klientů potřebuje pozornost?',
  'Připrav mě na další hovor',
];

type Question = {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options?: { label: string; description?: string }[];
};
type AskRequest = { requestId: string; input: { questions: Question[] } & Record<string, unknown> };
type PermissionRequest = { requestId: string; toolName: string; input: unknown };

// Markdown se chce mít hned, jinak první věty blikají jako prostý text.
void import('./Markdown');

function Answer({ text, arriving }: { text: string; arriving: boolean }) {
  return (
    <div className="m-answer">
      <Markdown text={text} arriving={arriving} />
    </div>
  );
}

const Row = memo(function Row({ message, arriving }: { message: ChatMessage; arriving: boolean }) {
  if (message.kind === 'steps') return <Steps steps={message.steps} />;
  if (message.role === 'user') {
    return <div className="m-msg-user">{message.text}</div>;
  }
  return (
    <div className="m-msg-ai">
      <Answer text={message.text} arriving={arriving} />
      <button
        type="button"
        className="m-msg-copy"
        aria-label="Kopírovat odpověď"
        onClick={() =>
          void navigator.clipboard
            .writeText(message.text)
            .then(() => toast('Zkopírováno'))
            .catch(() => toast('Kopírování se nepovedlo'))
        }
      >
        <Icon name="copy" size={17} />
      </button>
    </div>
  );
});

function Steps({ steps }: { steps: ToolStep[] }) {
  const [open, setOpen] = useState(false);
  const failed = steps.some((s) => s.status === 'error');
  const n = steps.length;
  return (
    <div className="m-steps">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span>
          {`${n} ${plural(n, 'krok', 'kroky', 'kroků')}`}
          {failed ? ', něco selhalo' : ''}
        </span>
        <Icon name={open ? 'down' : 'right'} size={14} />
      </button>
      {open ? (
        <ul>
          {steps.map((step) => (
            <li key={step.id} className={step.isError ? 'is-error' : undefined} title={step.name}>
              {toolLabel(step.name)}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function AskSheet({ request, onAnswer }: { request: AskRequest; onAnswer: (answers: Record<string, string>) => void }) {
  const questions = request.input.questions || [];
  const [picks, setPicks] = useState<Record<number, string[]>>({});
  const [custom, setCustom] = useState<Record<number, string>>({});

  const toggle = (index: number, label: string, multi?: boolean) =>
    setPicks((current) => {
      const list = current[index] || [];
      if (multi) {
        return { ...current, [index]: list.includes(label) ? list.filter((l) => l !== label) : [...list, label] };
      }
      return { ...current, [index]: list.includes(label) ? [] : [label] };
    });

  const submit = () => {
    const answers: Record<string, string> = {};
    questions.forEach((question, index) => {
      const chosen = (picks[index] || []).join(', ');
      const own = (custom[index] || '').trim();
      const value = chosen && own ? `${chosen}, ${own}` : chosen || own;
      if (value) answers[question.question] = value;
    });
    onAnswer(answers);
  };

  return (
    <Sheet title="Brain se ptá" onClose={() => onAnswer({})} dismissable={false}>
      {questions.map((question, index) => (
        <div className="m-ask" key={question.question}>
          <p className="m-ask-q">{question.question}</p>
          <div className="m-ask-options">
            {(question.options || []).map((option) => (
              <button
                key={option.label}
                type="button"
                className={(picks[index] || []).includes(option.label) ? 'is-on' : undefined}
                aria-pressed={(picks[index] || []).includes(option.label)}
                onClick={() => toggle(index, option.label, question.multiSelect)}
              >
                <span>{option.label}</span>
                {option.description ? <small>{option.description}</small> : null}
              </button>
            ))}
          </div>
          <input
            className="m-input"
            placeholder="Nebo napiš vlastní odpověď"
            aria-label="Vlastní odpověď"
            value={custom[index] || ''}
            onChange={(event) => setCustom((c) => ({ ...c, [index]: event.target.value }))}
          />
        </div>
      ))}
      <div className="m-sheet-actions">
        <Button onClick={() => onAnswer({})}>Přeskočit</Button>
        <Button variant="filled" onClick={submit}>
          Odpovědět
        </Button>
      </div>
    </Sheet>
  );
}

function PermissionSheet({
  request,
  onDecide,
}: {
  request: PermissionRequest;
  onDecide: (decision: 'deny' | 'once' | 'always', input?: unknown) => void;
}) {
  const original = (request.input || {}) as Record<string, unknown>;
  const whatsapp = request.toolName.startsWith('mcp__waha__send-');
  const hasText = request.toolName === 'mcp__waha__send-text';
  const [body, setBody] = useState(typeof original.text === 'string' ? original.text : '');

  // Zpráva skutečnému člověku: vidět komu a co, odeslání podržením a nikdy "vždy".
  if (whatsapp) {
    const chat = typeof original.chatId === 'string' ? original.chatId : '';
    const who = chat.replace(/@c\.us$/, '').replace(/@g\.us$/, ' (skupina)') || 'Příjemce neznámý';
    return (
      <Sheet title="Poslat přes WhatsApp" onClose={() => onDecide('deny')} dismissable={false}>
        <p className="m-detail-label">Pro</p>
        <p className="m-detail-who" title={who}>
          {who}
        </p>
        {hasText ? (
          <textarea
            className="m-textarea"
            value={body}
            aria-label="Text zprávy"
            onChange={(event) => setBody(event.target.value)}
          />
        ) : (
          <pre className="m-pre">{JSON.stringify(original, null, 2).slice(0, 800)}</pre>
        )}
        <div className="m-sheet-actions">
          <Button destructive onClick={() => onDecide('deny')}>
            Neposílat
          </Button>
          <HoldButton
            label="Podrž a odešli"
            disabled={hasText && !body.trim()}
            onConfirm={() => onDecide('once', hasText ? { ...original, text: body } : original)}
          />
        </div>
      </Sheet>
    );
  }

  const detail = (() => {
    try {
      return JSON.stringify(request.input, null, 2).slice(0, 800);
    } catch {
      return '';
    }
  })();
  return (
    <Sheet title="Brain chce použít nástroj" onClose={() => onDecide('deny')} dismissable={false}>
      <p className="m-ask-q" title={request.toolName}>
        {toolLabel(request.toolName)}
      </p>
      {detail ? <pre className="m-pre">{detail}</pre> : null}
      <div className="m-sheet-actions">
        <Button destructive onClick={() => onDecide('deny')}>
          Zamítnout
        </Button>
        <Button onClick={() => onDecide('always')}>Vždy</Button>
        <Button variant="filled" onClick={() => onDecide('once')}>
          Povolit
        </Button>
      </div>
    </Sheet>
  );
}

export function ChatScreen({
  uuid: initial,
  slug: initialSlug,
  draft = '',
  active,
}: {
  uuid: string | null;
  slug: string;
  draft?: string;
  active: boolean;
}) {
  const [slug, setSlug] = useState(initialSlug);
  const tasks = useResource<TasksResponse>(TASKS_KEY, TASKS_PATH);
  const clients = tasks.data?.clients || [];
  const clientName = clients.find((c) => c.slug === slug)?.name;
  const [model, setModel] = useState(savedModel);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [picking, setPicking] = useState<'model' | 'client' | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uuid, setUuid] = useState(initial);
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    initial ? readCache<ChatMessage[]>(`chat.${initial}`) || [] : [],
  );
  const [title, setTitle] = useState(() => {
    const known = readCache<ChatSession[]>(CHATS_KEY)?.find((s) => s.uuid === initial);
    return known?.title || 'Nový chat';
  });
  // Chat bez uložené kopie. Dokud nepřijde historie, čeká se na ni bublinami.
  const [opening, setOpening] = useState(Boolean(initial) && !messages.length);
  const emptyBrain = useRef<HTMLDivElement>(null);
  const brainFrom = useRef<DOMRect | null>(null);
  const [running, setRunning] = useState(false);
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [ask, setAsk] = useState<AskRequest | null>(null);
  const [permission, setPermission] = useState<PermissionRequest | null>(null);
  const [text, setText] = useState(draft);

  const uuidRef = useRef(initial);
  const adoptNext = useRef(!initial);
  const runId = useRef<string | null>(null);
  const adopting = useRef(false);
  const loadedAt = useRef(0);
  // Kam až tahle obrazovka v běhu došla a přepis, jak byl naposledy na disku.
  const position = useRef(noPosition());
  const raw = useRef<unknown[] | null>(null);
  const shown = useRef(messages);
  shown.current = messages;
  const sends = useRef(0);
  const askedAt = useRef(0);
  const [offline, setOffline] = useState(false);
  const [activity, setActivity] = useState<string | null>(null);
  const titleRef = useRef(title);
  // Z notifikace se chat otevře dřív, než se načte seznam. Název se doptá sám.
  useEffect(() => {
    if (!initial || readCache<ChatSession[]>(CHATS_KEY)?.some((s) => s.uuid === initial)) return undefined;
    let live = true;
    api<SessionIndex>(`/api/beyond/sessions/${encodeURIComponent(initialSlug)}`)
      .then((index) => {
        const found = index.sessions.find((s) => s.uuid === initial)?.title;
        if (!live || !found) return;
        titleRef.current = found;
        setTitle(found);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [initial, initialSlug]);
  const buffer = useRef('');
  const bubble = useRef<string | null>(null);
  const frame = useRef(0);
  const runningRef = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLFormElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const spacer = useRef<HTMLDivElement>(null);
  // Kolo začalo tady na obrazovce: dotaz pak drží nahoře a odpověď roste pod ním.
  const pinned = useRef(false);
  const seenUsers = useRef<number | null>(null);

  const setBusy = (value: boolean) => {
    runningRef.current = value;
    setRunning(value);
  };

  const flush = useCallback(() => {
    frame.current = 0;
    const chunk = buffer.current;
    if (!chunk) return;
    buffer.current = '';
    const id = bubble.current;
    if (!id) return;
    setMessages((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.id === id && last.kind === 'text') {
        return [...prev.slice(0, -1), { ...last, text: last.text + chunk }];
      }
      return [...prev, { id, role: 'assistant', kind: 'text', text: chunk }];
    });
  }, []);

  const reload = useCallback(async (id: string) => {
    if (UKAZKA && !id) return;
    try {
      const data = await api<{ messages: unknown[] }>(
        `/api/providers/sessions/${encodeURIComponent(id)}/messages?limit=120&offset=0&slim=1`,
      );
      flush();
      loadedAt.current = Date.now();
      raw.current = data.messages || [];
      const live = runningRef.current ? bubble.current : null;
      setMessages((prev) => mergeHistory(prev, rebuildHistory(data.messages || []), live));
      if (!runningRef.current) {
        bubble.current = null;
        setStreamingId(null);
      }
    } catch {
      /* zůstane, co je vidět z cache */
    }
  }, [flush]);

  /** Server odpoví tím, co obrazovce chybí, a od té chvíle posílá všechno, co se v chatu děje. */
  const askStatus = useCallback(() => {
    if (!uuidRef.current) return;
    askedAt.current = Date.now();
    sendSocket({
      type: 'check-session-status',
      sessionId: uuidRef.current,
      provider: 'claude',
      asked: sends.current,
      run: position.current.run,
      seq: position.current.seq,
    });
  }, []);

  useEffect(() => {
    if (!initial) return;
    // Nejdřív přepis, pak stav: běh se pokládá pod to, co bylo před ním.
    void reload(initial).finally(() => {
      setOpening(false);
      askStatus();
    });
    // jen při otevření obrazovky
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lastUser = messages.reduce((found, message, index) => (message.role === 'user' ? index : found), -1);
  const usersCount = messages.reduce((count, message) => (message.role === 'user' ? count + 1 : count), 0);
  const { phase, holding, statusVisible, leaving } = useRevealPhase(running);
  if (running) pinned.current = true;

  /** Místo pod dotazem, aby dotaz stál nahoře a při příchodu odpovědi se nehnul. */
  const fitTurn = useCallback(() => {
    const scroll = scroller.current;
    const space = spacer.current;
    const form = composer.current;
    const user = log.current?.querySelector('[data-last-user]');
    if (!scroll || !space || !form || !user || !pinned.current) {
      if (space) space.style.height = '0px';
      return;
    }
    const bar = scroll.parentElement?.querySelector('.m-bar')?.getBoundingClientRect().height ?? 0;
    const room = scroll.clientHeight - bar - form.offsetHeight - 22;
    const below = space.getBoundingClientRect().top - user.getBoundingClientRect().top;
    space.style.height = `${Math.max(0, room - below)}px`;
  }, []);

  useLayoutEffect(fitTurn, [fitTurn, messages, running, phase, lastUser]);

  // Nový dotaz vyjede od pole nahoru. Delší odpověď se otevře od začátku, ne od konce.
  useLayoutEffect(() => {
    const seen = seenUsers.current;
    seenUsers.current = usersCount;
    if (seen === null || usersCount <= seen || !pinned.current) return;
    const user = log.current?.querySelector<HTMLElement>('[data-last-user]');
    const form = composer.current;
    if (!user || !form || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    flyBrain(brainFrom.current, log.current?.querySelector<HTMLElement>('.bb-loader canvas') ?? null);
    brainFrom.current = null;
    popIn(user);
    const box = user.getBoundingClientRect();
    const distance = form.getBoundingClientRect().top - box.bottom;
    if (distance <= 0) return;
    log.current?.animate(
      [
        { transform: `translateY(${distance}px)` },
        { transform: 'translateY(-3px)', offset: 0.7 },
        { transform: 'none' },
      ],
      { duration: 450, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
  }, [usersCount]);

  useLayoutEffect(() => {
    if (phase !== 'reveal') return;
    const scroll = scroller.current;
    const user = log.current?.querySelector('[data-last-user]');
    if (!scroll || !user) return;
    const bar = scroll.parentElement?.querySelector('.m-bar')?.getBoundingClientRect().height ?? 0;
    const above = user.getBoundingClientRect().top - scroll.getBoundingClientRect().top - bar - 8;
    if (above < 0) scroll.scrollTop += above;
  }, [phase]);

  // Pole plave nad přepisem, poslední zpráva pod ním nesmí zůstat schovaná.
  useEffect(() => {
    const form = composer.current;
    const scroll = scroller.current;
    if (!form || !scroll) return undefined;
    const observer = new ResizeObserver(() => {
      scroll.style.setProperty('--m-composer-h', `${form.offsetHeight}px`);
      fitTurn();
    });
    observer.observe(form);
    observer.observe(scroll);
    return () => observer.disconnect();
  }, [fitTurn]);

  // Uspané spojení může události ztratit a nic o tom neví. Dokud kolo běží,
  // appka se sama ptá na stav, takže se nikdy nezasekne na staré obrazovce.
  useEffect(() => {
    if (!running || !uuid || UKAZKA) return undefined;
    const timer = setInterval(askStatus, 15000);
    return () => clearInterval(timer);
  }, [running, uuid, askStatus]);

  useEffect(() => {
    api<{ models?: ModelInfo[] }>('/api/beyond/models')
      .then((data) => setModels((data.models || []).filter((m) => typeof m.value === 'string')))
      .catch(() => undefined);
  }, []);

  // Cache přepisu, ne během streamu, a bez výstupů nástrojů.
  useEffect(() => {
    if (!uuid || streamingId) return;
    const slim = messages.slice(-60).map((m) =>
      m.kind === 'steps' ? { ...m, steps: m.steps.map((s) => ({ ...s, input: undefined, output: undefined })) } : m,
    );
    writeCache(`chat.${uuid}`, slim);
  }, [messages, uuid, streamingId]);

  const remember = useCallback((id: string) => {
    const session = { uuid: id, title: titleRef.current, lastUsedAt: Date.now() };
    mutate<ChatSession[]>(CHATS_KEY, (current) => {
      const rest = (current || []).filter((s) => s.uuid !== id);
      return [{ ...session, slug }, ...rest];
    });
    if (!UKAZKA) {
      void api(`/api/beyond/sessions/${encodeURIComponent(slug)}`, {
        method: 'PUT',
        body: { activeUuid: id, sessions: [session] },
      }).catch(() => undefined);
    }
  }, [slug]);

  const handleKind = useCallback((m: SocketMessage) => {
    const kind = String(m.kind);

    if (kind === 'session_created') {
      const id = String(m.newSessionId || m.sessionId || '');
      if (id && adoptNext.current) {
        adoptNext.current = false;
        uuidRef.current = id;
        setUuid(id);
        if (adopting.current) {
          adopting.current = false;
          askStatus();
        }
        if (active) replaceTop(`/m/chat/${id}?k=${encodeURIComponent(slug)}`);
        remember(id);
      }
      return;
    }

    if (kind === 'user_turn') {
      // Vlastní dotaz je na obrazovce od odeslání, tenhle mohl přijít z počítače.
      const id = String(m.mid || uid());
      const said = String(m.display || m.text || '');
      flush();
      bubble.current = null;
      setStreamingId(null);
      setMessages((prev) => (prev.some((x) => x.id === id) ? prev : [...prev, { id, role: 'user', kind: 'text', text: said }]));
      setBusy(true);
      return;
    }

    // Cokoli živého znamená, že se pracuje: i po hlášeném konci kola, když agenti
    // na pozadí model znovu probudí.
    if (kind === 'stream_delta' || kind === 'tool_use' || kind === 'tool_result' || kind === 'thinking') {
      setBusy(true);
    }

    if (kind === 'stream_delta') {
      setActivity(null);
      if (!bubble.current) {
        bubble.current = uid();
        setStreamingId(bubble.current);
      }
      buffer.current += String(m.content || '');
      if (!frame.current) frame.current = requestAnimationFrame(flush);
      return;
    }

    if (kind === 'text') {
      if (m.role && m.role !== 'assistant') return;
      const whole = String(m.content || '');
      if (!whole) return;
      flush();
      const id = bubble.current;
      bubble.current = null;
      setStreamingId(null);
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (id && last && last.id === id && last.kind === 'text') {
          return [...prev.slice(0, -1), { ...last, text: whole }];
        }
        return [...prev, { id: uid(), role: 'assistant', kind: 'text', text: whole }];
      });
      return;
    }

    if (kind === 'tool_use') {
      setActivity(String(m.toolName || 'Nástroj'));
      flush();
      bubble.current = null;
      setStreamingId(null);
      const step: ToolStep = {
        id: uid(),
        toolId: String(m.toolId || uid()),
        name: String(m.toolName || 'Nástroj'),
        status: 'running',
      };
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (last?.kind === 'steps') return [...prev.slice(0, -1), { ...last, steps: [...last.steps, step] }];
        return [...prev, { id: uid(), role: 'assistant', kind: 'steps', steps: [step] }];
      });
      return;
    }

    if (kind === 'tool_result') {
      setActivity(null);
      const failed = Boolean(m.isError);
      setMessages((prev) =>
        prev.map((message) =>
          message.kind !== 'steps'
            ? message
            : {
                ...message,
                steps: message.steps.map((s) =>
                  s.toolId === m.toolId ? { ...s, isError: failed, status: failed ? 'error' : 'done' } : s,
                ),
              },
        ),
      );
      return;
    }

    if (kind === 'permission_request') {
      const requestId = String(m.requestId || '');
      const toolName = String(m.toolName || '');
      if (!requestId) return;
      if (toolName === 'AskUserQuestion') {
        setAsk({ requestId, input: m.input as AskRequest['input'] });
        return;
      }
      // Zpráva skutečnému člověku se po návratu do chatu nikdy nepovolí sama.
      if (allowedTools().includes(toolName) && !(m.replayed && toolName.startsWith('mcp__waha__send-'))) {
        sendSocket({ type: 'claude-permission-response', requestId, allow: true, updatedInput: m.input });
        return;
      }
      setPermission({ requestId, toolName, input: m.input });
      return;
    }

    if (kind === 'permission_cancelled') {
      setAsk((current) => (current?.requestId === m.requestId ? null : current));
      setPermission((current) => (current?.requestId === m.requestId ? null : current));
      return;
    }

    if (kind === 'complete') {
      const background = Number(m.backgroundTasks || 0) > 0;
      setActivity(background ? 'background' : null);
      flush();
      bubble.current = null;
      setStreamingId(null);
      setBusy(background);
      return;
    }

    if (kind === 'error') {
      flush();
      bubble.current = null;
      setStreamingId(null);
      setBusy(false);
      toast(String(m.content || 'Chat se přerušil'));
    }
  }, [active, askStatus, flush, remember, slug]);

  const noteCutOff = () =>
    setMessages((prev) =>
      prev.some((x) => x.id === CUT_OFF_ID)
        ? prev
        : [...prev, { id: CUT_OFF_ID, role: 'assistant', kind: 'text', text: CUT_OFF_TEXT }],
    );

  // Krátký výpadek nikoho nezajímá, delší je potřeba říct.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = onSocket((m) => {
      if (m.type !== 'socket-status') return;
      clearTimeout(timer);
      if (m.open) setOffline(false);
      else timer = setTimeout(() => setOffline(true), 2500);
    });
    return () => {
      clearTimeout(timer);
      off();
    };
  }, []);

  useEffect(
    () =>
      onSocket((m) => {
        if (m.type === 'websocket-reconnected') {
          if (uuidRef.current) askStatus();
          else if (adoptNext.current && runId.current) {
            // Spojení spadlo dřív, než appka dostala id chatu.
            adopting.current = true;
            sendSocket({ type: 'adopt-run', clientRunId: runId.current });
          }
          return;
        }
        if (m.type === 'run-unknown') {
          if (uuidRef.current || m.clientRunId !== runId.current) return;
          adopting.current = false;
          setBusy(false);
          toast('Server se mezitím restartoval, pošli zprávu znovu');
          return;
        }
        if (m.type === 'session-status') {
          if (m.sessionId !== uuidRef.current) return;
          askedAt.current = 0;
          if (typeof m.asked === 'number' && m.asked !== sends.current) {
            // Starší než právě odeslaný dotaz, nic o něm neví.
            askStatus();
            return;
          }
          const pending = (m.pendingPermissions || []) as { requestId: string; toolName: string; input: unknown }[];
          const waiting = new Set(pending.map((p) => p.requestId));
          setAsk((current) => (current && !waiting.has(current.requestId) ? null : current));
          setPermission((current) => (current && !waiting.has(current.requestId) ? null : current));

          const snapshot = readSnapshot(m);
          position.current = typeof m.run === 'string' ? { run: m.run, seq: Number(m.seq) } : noPosition();
          if (snapshot || m.inSync) {
            const busy = Boolean(m.turnActive);
            flush();
            if (snapshot) {
              const saved = raw.current;
              const id = uuidRef.current || '';
              const { liveId } = foldRun(snapshot);
              bubble.current = busy ? liveId : null;
              setStreamingId(bubble.current);
              const known = knowsBefore(shown.current, saved, snapshot);
              setMessages((prev) => layRun(prev, saved, snapshot));
              if (!known) {
                void api<{ messages: unknown[] }>(
                  `/api/providers/sessions/${encodeURIComponent(id)}/messages?limit=120&offset=0&slim=1`,
                )
                  .then((data) => {
                    raw.current = data.messages || [];
                    setMessages((prev) => layHistory(prev, data.messages || [], snapshot));
                  })
                  .catch(() => undefined);
              }
            } else if (!busy) {
              bubble.current = null;
              setStreamingId(null);
            }
            setBusy(busy);
            setActivity(busy ? (m.activity as { name?: string } | null)?.name ?? null : null);
            pending.forEach((p) => handleKind({ kind: 'permission_request', replayed: true, ...p }));
            return;
          }
          // Doběhlo to, dokud appka spala: načítání zůstane, dokud není odpověď tady.
          const finishedAway = !m.turnActive && runningRef.current && Boolean(uuidRef.current);
          if (!finishedAway) setBusy(Boolean(m.turnActive));
          const tool = m.activity as { name?: string } | null | undefined;
          setActivity(m.turnActive && tool?.name ? tool.name : null);
          if (m.turnActive) {
            // Co se mezitím napsalo: tahle zpráva je přesný stav k tomuhle okamžiku.
            flush();
            const partial = String(m.partial || '');
            if (!partial && bubble.current) {
              // Zpráva se mezitím dopsala a její konec se k nám nedostal.
              bubble.current = null;
              setStreamingId(null);
            }
            if (partial) {
              const id = bubble.current || uid();
              bubble.current = id;
              setStreamingId(id);
              setMessages((prev) => {
                const at = prev.findIndex((x) => x.id === id);
                const row: ChatMessage = { id, role: 'assistant', kind: 'text', text: partial };
                return at >= 0 ? prev.map((x) => (x.id === id ? row : x)) : [...prev, row];
              });
            }
          }
          // Při otevření se přepis načetl před chvílí, podruhé nemá smysl.
          if (finishedAway) {
            flush();
            bubble.current = null;
            setStreamingId(null);
            const turn = sends.current;
            void reload(uuidRef.current || '').finally(() => {
              if (sends.current === turn) setBusy(false);
              if (sends.current === turn && m.interrupted) noteCutOff();
            });
          } else if (uuidRef.current && Date.now() - loadedAt.current > 2000) void reload(uuidRef.current);
          if (!finishedAway && m.interrupted) noteCutOff();
          pending.forEach((p) => handleKind({ kind: 'permission_request', replayed: true, ...p }));
          return;
        }
        if (m.type === 'error' && adoptNext.current) {
          setBusy(false);
          toast(String(m.error || 'Chat se nepodařilo spustit'));
          return;
        }
        if (typeof m.kind !== 'string') return;
        // Ostatní chaty běží vedle a do tohohle nepatří.
        const owner = uuidRef.current;
        const created = m.kind === 'session_created';
        // Bez id chatu chodí jen začátek nového, a ten už tenhle má za sebou.
        if (owner && (m.sessionId ? m.sessionId !== owner : m.clientRunId)) return;
        if (!owner && (!adoptNext.current || (m.sessionId && !created))) return;
        if (!owner && m.clientRunId && m.clientRunId !== runId.current) return;
        // Chybějící číslo znamená, že se cestou něco ztratilo. Server to doplní.
        const place = followRun(position.current, m);
        if (place === 'gap' && Date.now() - askedAt.current > 1500) askStatus();
        if (place !== 'next') return;
        if (created && !adoptNext.current) return;
        handleKind(m);
      }),
    [askStatus, flush, handleKind, reload],
  );

  // Návrat do popředí: stream mohl mezitím skončit, přepis se dotáhne.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') askStatus();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [askStatus]);

  const addFiles = async (files: FileList | null) => {
    if (!files) return;
    for (const file of Array.from(files)) {
      try {
        const attachment = await readAttachment(file);
        setAttachments((current) => [...current, attachment]);
      } catch (error) {
        toast((error as Error).message);
      }
    }
  };

  const nameChat = (command: string) => {
    if (UKAZKA) return;
    void api<{ title?: string } | string>('/api/beyond/sessions/suggest-title', {
      method: 'POST',
      body: { text: command },
    })
      .then((result) => {
        const suggested = typeof result === 'string' ? result : result?.title;
        if (!suggested) return;
        titleRef.current = suggested;
        setTitle(suggested);
        if (uuidRef.current) remember(uuidRef.current);
      })
      .catch(() => undefined);
  };

  const send = (preset?: string) => {
    const typed = (preset ?? text).trim();
    if (!typed && !attachments.length) return;
    const textFiles = attachments.filter((a) => a.kind === 'text');
    const images = attachments
      .filter((a) => a.kind !== 'text')
      .map((a) => ({ data: a.data, mimeType: a.mimeType, name: a.name }));
    const block = textFiles.map((f) => `\n\n=== Přiložený soubor: ${f.name} ===\n${f.data}\n=== /soubor ===`).join('');
    const command = (typed + block).trim() || 'Podívej se na přílohu';
    const typedRow = [typed, ...attachments.map((a) => `Příloha: ${a.name}`)].filter(Boolean).join('\n');

    setText('');
    setAttachments([]);
    brainFrom.current = emptyBrain.current?.getBoundingClientRect() ?? null;
    const mid = uid();
    setMessages((prev) => [...prev, { id: mid, role: 'user', kind: 'text', text: typedRow }]);
    setBusy(true);
    sends.current += 1;
    scroller.current?.scrollTo({ top: 0, behavior: 'smooth' });

    if (!uuidRef.current) {
      adoptNext.current = true;
      const seed = typed || 'Chat s přílohou';
      const short = seed.length > 60 ? `${seed.slice(0, 57)}...` : seed;
      titleRef.current = short;
      setTitle(short);
      if (typed) nameChat(typed);
    } else {
      remember(uuidRef.current);
    }
    sendSocket({
      type: 'claude-command',
      mid,
      command,
      options: {
        displayText: typedRow,
        model,
        // Pole connectors se neposílá: prázdné by vypnulo to, co je v chatu zapnuté na webu.
        ...(images.length ? { images } : {}),
        ...(uuidRef.current
          ? { sessionId: uuidRef.current, resume: true }
          : { clientRunId: (runId.current ??= uid()), chatSlug: slug, chatTitle: titleRef.current }),
        sessionSummary: 'Beyond · mobil',
        toolsSettings: { allowedTools: allowedTools(), disallowedTools: [], skipPermissions: false },
      },
    });
  };

  // První písmeno připraví proces, než se dopíše zbytek.
  const writing = Boolean(text.trim());
  useEffect(() => {
    if (!writing || UKAZKA || runningRef.current) return;
    sendSocket({
      type: 'warm-chat',
      options: {
        model,
        ...(uuidRef.current ? { sessionId: uuidRef.current, resume: true } : { clientRunId: (runId.current ??= uid()) }),
        sessionSummary: 'Beyond · mobil',
        toolsSettings: { allowedTools: allowedTools(), disallowedTools: [], skipPermissions: false },
      },
    });
    // Změna modelu za psaní se srovná při odeslání.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [writing]);

  const stop = () => {
    if (uuidRef.current) {
      sendSocket({ type: 'abort-session', sessionId: uuidRef.current, provider: 'claude' });
    }
  };

  const answer = (answers: Record<string, string>) => {
    if (!ask) return;
    sendSocket({
      type: 'claude-permission-response',
      requestId: ask.requestId,
      allow: true,
      updatedInput: { ...ask.input, answers },
    });
    setAsk(null);
  };

  const decide = (decision: 'deny' | 'once' | 'always', edited?: unknown) => {
    if (!permission) return;
    if (decision === 'always') {
      try {
        localStorage.setItem(ALLOWED_KEY, JSON.stringify([...new Set([...allowedTools(), permission.toolName])]));
      } catch {
        /* povolení platí aspoň teď */
      }
    }
    sendSocket({
      type: 'claude-permission-response',
      requestId: permission.requestId,
      allow: decision !== 'deny',
      ...(decision !== 'deny' ? { updatedInput: edited ?? permission.input } : { message: 'Uživatel zamítl' }),
    });
    setPermission(null);
  };

  const { now, chosen } = sortModels(models.length ? models : [{ value: 'opus', displayName: 'Opus' }, { value: 'sonnet', displayName: 'Sonnet' }], model);
  const modelLabel = chosen ? modelName(chosen) : model.replace(/^./, (c) => c.toUpperCase());
  const canSend = Boolean(text.trim() || attachments.length);
  const fresh = !messages.length && !uuid;

  return (
    <div className="m-chat">
      <PushedBar title={title} />
      {/* column-reverse: scroll drží spodek sám a bez JavaScriptu, i při klávesnici */}
      <div className="m-chat-scroll" ref={scroller}>
        <div className="m-chat-log" ref={log}>
          {fresh ? (
            <div className="m-chat-empty">
              <div ref={emptyBrain}><BeyondBrainMark size={64} side={0.76} animate="pulse" /></div>
              <h2>Co pro tebe můžu udělat</h2>
              <button type="button" className="m-pill" onClick={() => setPicking('client')}>
                <Icon name="person" size={15} />
                <span className="m-truncate">{clientName || 'Bez klienta'}</span>
                <Icon name="down" size={12} />
              </button>
              <div className="m-prompts">
                {PROMPTS.map((prompt) => (
                  <button key={prompt} type="button" onClick={() => send(prompt)}>
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {opening && !messages.length ? <ThreadWaiting /> : null}
          {messages.map((message, index) => {
            // Co model během práce píše, přijde až celé.
            if (holding && index > lastUser) return null;
            const arriving = phase === 'reveal' && index > lastUser;
            return (
              <div
                className={`m-chat-row${arriving ? ' bb-arriving' : ''}`}
                key={message.id}
                data-last-user={index === lastUser ? '' : undefined}
                style={arriving ? ({ '--bb-row': index - lastUser - 1 } as CSSProperties) : undefined}
              >
                <Row message={message} arriving={arriving} />
              </div>
            );
          })}
          {statusVisible ? (
            <div className="m-status-slot">
              <BeyondLoader label={offline ? 'Čekám na spojení' : activity ? statusLabel(activity) : 'Přemýšlím'} leaving={leaving} />
            </div>
          ) : null}
          <div ref={spacer} aria-hidden="true" />
        </div>
      </div>
      <form
        className="m-composer"
        ref={composer}
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <Glass className="m-composer-card">
        {attachments.length ? (
          <div className="m-attachments">
            {attachments.map((attachment) => (
              <span key={attachment.id} className="m-attachment" title={attachment.name}>
                {attachment.kind === 'image' ? <img src={attachment.data} alt="" /> : <Icon name="doc" size={18} />}
                <span className="m-truncate">{attachment.name}</span>
                <button
                  type="button"
                  aria-label={`Odebrat ${attachment.name}`}
                  onClick={() => setAttachments((list) => list.filter((a) => a.id !== attachment.id))}
                >
                  <Icon name="close" size={14} />
                </button>
              </span>
            ))}
          </div>
        ) : null}
          <textarea
            value={text}
            rows={1}
            placeholder="Napiš brainu"
            aria-label="Zpráva"
            onChange={(event) => setText(event.target.value)}
          />
          <div className="m-composer-tools">
            {/* Skutečné pole přes celé tlačítko. Programové click() iOS po zavření
                výběru polyká, takže reagovalo jen každé druhé klepnutí. */}
            <label className="m-composer-tool">
              <Icon name="plus" size={21} />
              <input
                type="file"
                multiple
                aria-label="Přidat přílohu"
                onChange={(event) => {
                  void addFiles(event.target.files);
                  event.target.value = '';
                }}
              />
            </label>
            <button
              type="button"
              className="m-composer-model"
              title={modelLabel}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => setPicking('model')}
            >
              <span className="m-truncate">{modelLabel}</span>
              <Icon name="down" size={12} />
            </button>
            {running && !canSend ? (
              <button type="button" className="m-send" aria-label="Zastavit" onClick={stop}>
                <PixelSend busy />
              </button>
            ) : (
              <button
                type="submit"
                className="m-send"
                aria-label="Odeslat"
                disabled={!canSend}
                // Klávesnice se při odeslání nesmí zavřít.
                onPointerDown={(event) => event.preventDefault()}
              >
                <PixelSend />
              </button>
            )}
          </div>
        </Glass>
      </form>
      {picking === 'model' ? (
        <Picker
          title="Model"
          value={chosen?.value ?? model}
          options={(chosen && !now.includes(chosen) ? [...now, chosen] : now).map((m) => ({
            value: m.value,
            label: modelName(m),
            sub: czechNote(m.description),
          }))}
          onPick={(value) => {
            setModel(value);
            try {
              localStorage.setItem(MODEL_KEY, value);
            } catch {
              /* volba platí aspoň v tomhle chatu */
            }
          }}
          onClose={() => setPicking(null)}
        />
      ) : null}
      {picking === 'client' ? (
        <Picker
          title="Ke kterému klientovi"
          value={slug}
          options={[{ value: UNIVERSAL, label: 'Bez klienta' }, ...clients.map((c) => ({ value: c.slug, label: c.name }))]}
          onPick={setSlug}
          onClose={() => setPicking(null)}
        />
      ) : null}
      {ask ? <AskSheet request={ask} onAnswer={answer} /> : null}
      {permission ? <PermissionSheet request={permission} onDecide={decide} /> : null}
    </div>
  );
}
