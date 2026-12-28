import { ChatSocket, type SocketMessage } from '../lib/chatSocket';

import { UKAZKA, getToken } from './api';

// Jedno spojení na celou appku, stejné jako na webu (`lib/chatSocket.ts`).
// Posluchači se o obnově dozví zprávou `websocket-reconnected` a dotáhnou si,
// co zmeškali.

export type { SocketMessage };
type Handler = (message: SocketMessage) => void;

const handlers = new Set<Handler>();

function emit(message: SocketMessage): void {
  handlers.forEach((handler) => handler(message));
}

const socket = new ChatSocket({
  url: () => {
    const token = getToken();
    if (UKAZKA || !token) return null;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
  },
  onMessage: emit,
  onStatus: (open) => emit({ type: 'socket-status', open }),
  // iOS spojení na pozadí zabije bez jediného slova, nové je rychlejší než zkoušet staré.
  freshAfterMs: 3_000,
});

export function startSocket(): void {
  socket.start();
}

export function stopSocket(): void {
  socket.stop();
}

export function sendSocket(message: SocketMessage): void {
  if (UKAZKA) {
    void import('./ukazka').then(({ mockSocket }) => mockSocket(message, emit));
    return;
  }
  socket.send(message);
}

export function onSocket(handler: Handler): () => void {
  handlers.add(handler);
  return () => handlers.delete(handler);
}
