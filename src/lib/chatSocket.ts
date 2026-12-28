/**
 * The one connection of a window to the server, shared by the web and the phone.
 *
 * Two promises: a message handed to `send` reaches the server exactly once, and
 * a dead connection is noticed within seconds, not when somebody reloads. A
 * socket cannot be trusted with either. After sleep or a network switch it may
 * look open for minutes and swallow everything written into it.
 */

export type SocketMessage = Record<string, unknown>;

type Options = {
  /** Null while nobody is logged in. */
  url: () => string | null;
  onMessage: (message: SocketMessage) => void;
  onStatus?: (open: boolean) => void;
  /** Away longer than this, take a fresh socket instead of testing the old one. */
  freshAfterMs?: number;
};

type Waiting = { message: SocketMessage; payload: string; mid: string | null };

const BEAT_MS = 20_000;
const REPLY_MS = 6_000;
const WAKE_REPLY_MS = 2_500;
const ACK_MS = 4_000;
// A big attachment needs time to get out of a slow connection before anyone can confirm it.
const SLOW_BYTES_PER_MS = 40;

/** What the person did. Losing one of these is losing their words or their click. */
const CONFIRMED = new Set(['claude-command', 'claude-permission-response', 'abort-session', 'set-model']);
/** Questions about the present. Only the newest one of a kind is worth asking. */
const PASSING = new Set(['ping', 'warm-chat', 'check-session-status', 'adopt-run']);

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

export class ChatSocket {
  private ws: WebSocket | null = null;
  private waiting: Waiting[] = [];
  private questions = new Map<string, SocketMessage>();
  private confirms = false;
  private stopped = true;
  private everOpen = false;
  private attempts = 0;
  private lastSeen = 0;
  private hiddenAt = 0;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private probe: ReturnType<typeof setTimeout> | null = null;
  private ackTimer: ReturnType<typeof setTimeout> | null = null;
  private beat: ReturnType<typeof setInterval> | null = null;
  private readonly options: Options;

  constructor(options: Options) {
    this.options = options;
  }

  get open(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  get current(): WebSocket | null {
    return this.ws;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    document.addEventListener('visibilitychange', this.onVisible);
    window.addEventListener('focus', this.onWake);
    window.addEventListener('online', this.onOnline);
    this.beat = setInterval(() => this.check(REPLY_MS), BEAT_MS);
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    document.removeEventListener('visibilitychange', this.onVisible);
    window.removeEventListener('focus', this.onWake);
    window.removeEventListener('online', this.onOnline);
    if (this.beat) clearInterval(this.beat);
    if (this.retry) clearTimeout(this.retry);
    this.drop();
    this.everOpen = false;
  }

  send(input: SocketMessage): void {
    const type = String(input.type);
    if (PASSING.has(type)) {
      if (this.open) {
        this.ws?.send(JSON.stringify(input));
      } else if (type !== 'ping' && type !== 'warm-chat') {
        this.questions.set(type, input);
        this.reconnect();
      }
      return;
    }
    const mid = CONFIRMED.has(type) ? String(input.mid || newId()) : null;
    const message = mid ? { ...input, mid } : input;
    const item = { message, payload: JSON.stringify(message), mid };
    if (this.open) {
      this.ws?.send(item.payload);
      if (!mid) return;
      this.waiting.push(item);
      this.expectAck();
      return;
    }
    this.waiting.push(item);
    this.reconnect();
  }

  private connect(): void {
    if (this.stopped || this.ws) return;
    const url = this.options.url();
    if (!url) return;
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch (error) {
      console.error('WebSocket se nepodařilo otevřít:', error);
      this.scheduleRetry();
      return;
    }
    this.ws = socket;
    this.confirms = false;

    // A connection attempt can hang for minutes on a bad network.
    const opening = setTimeout(() => {
      if (this.ws === socket && socket.readyState === WebSocket.CONNECTING) this.fresh();
    }, 10_000);

    socket.onopen = () => {
      clearTimeout(opening);
      if (this.ws !== socket) return;
      this.attempts = 0;
      this.lastSeen = Date.now();
      this.options.onStatus?.(true);
      // In the order they were written. One confirmed late is sent twice, the server drops it.
      const queued = this.waiting;
      this.waiting = queued.filter((item) => item.mid);
      queued.forEach((item) => socket.send(item.payload));
      if (this.waiting.length) this.expectAck();
      // After the messages, so that the answers already know about them.
      this.questions.forEach((question) => socket.send(JSON.stringify(question)));
      this.questions.clear();
      if (this.everOpen) this.options.onMessage({ type: 'websocket-reconnected', timestamp: Date.now() });
      this.everOpen = true;
    };
    socket.onmessage = (event) => {
      if (this.ws !== socket) return;
      this.lastSeen = Date.now();
      let message: SocketMessage;
      try {
        message = JSON.parse(event.data as string) as SocketMessage;
      } catch {
        return;
      }
      if (message.type === 'pong') return;
      if (message.type === 'hello') {
        this.confirms = Boolean(message.acks);
        // An older server never confirms, so what was sent to it counts as delivered.
        if (this.confirms) this.expectAck();
        else this.waiting = [];
        return;
      }
      if (message.type === 'ack') {
        this.waiting = this.waiting.filter((item) => item.mid !== message.mid);
        if (this.ackTimer) clearTimeout(this.ackTimer);
        this.ackTimer = null;
        if (this.waiting.length) this.expectAck();
        return;
      }
      this.options.onMessage(message);
    };
    socket.onclose = () => {
      clearTimeout(opening);
      if (this.ws !== socket) return;
      this.drop();
      this.scheduleRetry();
    };
    socket.onerror = () => undefined; // `close` always follows
  }

  /** Forget the socket now, without waiting for a dead line to admit it is closed. */
  private drop(): void {
    const socket = this.ws;
    this.ws = null;
    if (this.probe) clearTimeout(this.probe);
    if (this.ackTimer) clearTimeout(this.ackTimer);
    this.probe = null;
    this.ackTimer = null;
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    try {
      socket.close();
    } catch {
      /* already gone */
    }
    this.options.onStatus?.(false);
  }

  private fresh(): void {
    this.drop();
    this.reconnect();
  }

  private reconnect(): void {
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.connect();
  }

  private scheduleRetry(): void {
    if (this.stopped) return;
    if (this.retry) clearTimeout(this.retry);
    // Quickly at first, then slower. A little chance, so that all windows do not
    // come at the same moment after a restart.
    const delay = Math.min(8000, 400 * 2 ** Math.min(this.attempts, 5)) * (0.8 + Math.random() * 0.4);
    this.attempts += 1;
    this.retry = setTimeout(() => this.reconnect(), delay);
  }

  /** Is anyone there? No answer in time means a new socket. */
  private check(replyMs: number): void {
    if (!this.open) {
      if (!this.ws && !this.retry) this.reconnect();
      return;
    }
    if (this.probe) return;
    const asked = Date.now();
    this.ws?.send(JSON.stringify({ type: 'ping', t: asked }));
    this.probe = setTimeout(() => {
      this.probe = null;
      // While a big attachment is leaving, the answer waits behind it.
      if (this.lastSeen < asked && !this.ws?.bufferedAmount) this.fresh();
    }, replyMs);
  }

  private expectAck(): void {
    if (this.ackTimer || !this.confirms) return;
    const first = this.waiting[0];
    if (!first) return;
    this.ackTimer = setTimeout(() => {
      this.ackTimer = null;
      if (this.waiting.some((item) => item === first)) this.fresh();
    }, ACK_MS + first.payload.length / SLOW_BYTES_PER_MS);
  }

  private wake(): void {
    this.attempts = 0;
    if (!this.open) {
      if (this.ws?.readyState !== WebSocket.CONNECTING) this.fresh();
      return;
    }
    const away = this.hiddenAt ? Date.now() - this.hiddenAt : 0;
    this.hiddenAt = 0;
    if (away > (this.options.freshAfterMs ?? 60_000)) this.fresh();
    else this.check(WAKE_REPLY_MS);
  }

  private onVisible = (): void => {
    if (document.visibilityState === 'hidden') this.hiddenAt = Date.now();
    else this.wake();
  };

  private onWake = (): void => this.wake();

  /** A new network never carries the old connection. */
  private onOnline = (): void => {
    this.attempts = 0;
    this.fresh();
  };
}
