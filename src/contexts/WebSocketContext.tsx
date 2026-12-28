import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../components/auth/context/AuthContext';
import { IS_PLATFORM } from '../constants/config';
import { ChatSocket } from '../lib/chatSocket';

type WebSocketContextType = {
  ws: WebSocket | null;
  sendMessage: (message: any) => void;
  latestMessage: any | null;
  isConnected: boolean;
  // Subscribe to every incoming WS message synchronously, bypassing the React
  // state batching that drops intermediate messages (e.g. a `token_budget`
  // event arriving microseconds before a `complete` event would be coalesced
  // into one render where only `complete` survives). Returns unsubscribe.
  subscribeMessages: (handler: (data: any) => void) => () => void;
};

const WebSocketContext = createContext<WebSocketContextType | null>(null);

export const useWebSocket = () => {
  const context = useContext(WebSocketContext);
  if (!context) {
    throw new Error('useWebSocket must be used within a WebSocketProvider');
  }
  return context;
};

const buildWebSocketUrl = (token: string | null) => {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  if (IS_PLATFORM) return `${protocol}//${window.location.host}/ws`; // Platform mode: Use same domain as the page (goes through proxy)
  if (!token) return null;
  return `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token)}`; // OSS mode: Use same host:port that served the page
};

/** React around `ChatSocket`, which owns delivery, dead line detection and reconnects. */
const useWebSocketProviderState = (): WebSocketContextType => {
  const { token } = useAuth();
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const [latestMessage, setLatestMessage] = useState<any>(null);
  const [isConnected, setIsConnected] = useState(false);
  const subscribersRef = useRef<Set<(data: any) => void>>(new Set());
  const socketRef = useRef<ChatSocket | null>(null);
  if (!socketRef.current) {
    socketRef.current = new ChatSocket({
      url: () => buildWebSocketUrl(tokenRef.current),
      onStatus: setIsConnected,
      onMessage: (data) => {
        if (data.type === 'sessions-changed') {
          // Another window or device started, renamed or deleted a chat.
          window.dispatchEvent(new CustomEvent('beyond:sessions-changed', { detail: { slug: data.slug } }));
          return;
        }
        // Lists may have changed while nobody was listening.
        if (data.type === 'websocket-reconnected') window.dispatchEvent(new CustomEvent('beyond:sessions-changed'));
        // Notify direct subscribers synchronously FIRST so they see every
        // message even when React would batch the latestMessage state
        // updates and drop intermediate ones.
        for (const handler of subscribersRef.current) {
          try { handler(data); } catch (e) { console.error('WS subscriber error:', e); }
        }
        setLatestMessage(data);
      },
    });
  }
  const socket = socketRef.current;

  useEffect(() => {
    socket.start();
    return () => socket.stop();
  }, [socket, token]); // everytime token changes, we reconnect

  const sendMessage = useCallback((message: any) => socket.send(message), [socket]);

  const subscribeMessages = useCallback((handler: (data: any) => void) => {
    subscribersRef.current.add(handler);
    return () => {
      subscribersRef.current.delete(handler);
    };
  }, []);

  const value: WebSocketContextType = useMemo(() =>
  ({
    ws: isConnected ? socket.current : null,
    sendMessage,
    latestMessage,
    isConnected,
    subscribeMessages,
  }), [socket, sendMessage, latestMessage, isConnected, subscribeMessages]);

  return value;
};

export const WebSocketProvider = ({ children }: { children: React.ReactNode }) => {
  const webSocketData = useWebSocketProviderState();
  
  return (
    <WebSocketContext.Provider value={webSocketData}>
      {children}
    </WebSocketContext.Provider>
  );
};

export default WebSocketContext;
