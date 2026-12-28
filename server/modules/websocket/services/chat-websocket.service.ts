import type { WebSocket } from 'ws';

import { connectedClients } from '@/modules/websocket/services/websocket-state.service.js';
import { WebSocketWriter } from '@/modules/websocket/services/websocket-writer.service.js';
import type {
  AnyRecord,
  AuthenticatedWebSocketRequest,
  LLMProvider,
} from '@/shared/types.js';
import { createNormalizedMessage, parseIncomingJsonObject } from '@/shared/utils.js';

type ChatIncomingMessage = AnyRecord & {
  type?: string;
  command?: string;
  options?: AnyRecord;
  provider?: string;
  sessionId?: string;
  model?: string;
  cwd?: string;
  requestId?: string;
  allow?: unknown;
  updatedInput?: unknown;
  message?: unknown;
  rememberEntry?: unknown;
};

const DEFAULT_PROVIDER: LLMProvider = 'claude';

type ChatWebSocketDependencies = {
  queryClaudeSDK: (command: string, options: unknown, writer: WebSocketWriter) => Promise<unknown>;
  spawnCursor: (command: string, options: unknown, writer: WebSocketWriter) => Promise<unknown>;
  queryCodex: (command: string, options: unknown, writer: WebSocketWriter) => Promise<unknown>;
  spawnGemini: (command: string, options: unknown, writer: WebSocketWriter) => Promise<unknown>;
  abortClaudeSDKSession: (sessionId: string) => Promise<boolean>;
  setClaudeSDKSessionModel?: (sessionId: string, model: string) => Promise<boolean>;
  setClaudeSDKSessionMcpServers?: (
    sessionId: string,
    cwd: string,
  ) => Promise<{ added: string[]; removed: string[]; errors: Record<string, string> } | null>;
  abortCursorSession: (sessionId: string) => boolean;
  abortCodexSession: (sessionId: string) => boolean;
  abortGeminiSession: (sessionId: string) => boolean;
  resolveToolApproval: (
    requestId: string,
    payload: {
      allow: boolean;
      updatedInput?: unknown;
      message?: string;
      rememberEntry?: unknown;
    }
  ) => void;
  isClaudeSDKSessionActive: (sessionId: string) => boolean;
  isCursorSessionActive: (sessionId: string) => boolean;
  isCodexSessionActive: (sessionId: string) => boolean;
  isGeminiSessionActive: (sessionId: string) => boolean;
  reconnectSessionWriter: (sessionId: string, ws: WebSocket) => boolean;
  isBeyondTurnActive: (sessionId: string) => boolean;
  getBeyondTurnLive: (sessionId: string) => { partial: string; activity: unknown };
  watchBeyondChat: (viewer: WebSocketWriter, sessionId: string, have: { run?: unknown; seq?: unknown }) => AnyRecord;
  warmBeyondChat: (options: AnyRecord, writer: WebSocketWriter) => Promise<void>;
  adoptBeyondRun: (viewer: WebSocketWriter, clientRunId: string) => string | null;
  detachChatViewer: (viewer: WebSocketWriter) => void;
  firstTimeSeen: (mid: string) => boolean;
  getPendingApprovalsForSession: (sessionId: string) => unknown[];
  getActiveClaudeSDKSessions: () => unknown;
  getActiveCursorSessions: () => unknown;
  getActiveCodexSessions: () => unknown;
  getActiveGeminiSessions: () => unknown;
};

/**
 * Normalizes potentially invalid provider names coming from websocket payloads.
 */
function readProvider(value: unknown): LLMProvider {
  if (value === 'claude' || value === 'cursor' || value === 'codex' || value === 'gemini') {
    return value;
  }

  return DEFAULT_PROVIDER;
}

/**
 * Extracts the authenticated request user id in the formats currently produced
 * by platform and OSS auth code paths.
 */
function readRequestUserId(
  request: AuthenticatedWebSocketRequest | undefined
): string | number | null {
  const user = request?.user;
  if (!user) {
    return null;
  }

  if (typeof user.id === 'string' || typeof user.id === 'number') {
    return user.id;
  }

  if (typeof user.userId === 'string' || typeof user.userId === 'number') {
    return user.userId;
  }

  return null;
}

/**
 * Handles authenticated chat websocket messages used by the main chat panel.
 */
export function handleChatConnection(
  ws: WebSocket,
  request: AuthenticatedWebSocketRequest,
  dependencies: ChatWebSocketDependencies
): void {
  console.log('[INFO] Chat WebSocket connected');
  connectedClients.add(ws);

  const writer = new WebSocketWriter(ws, readRequestUserId(request));

  // The browser repeats a message until it is confirmed, but only to a server
  // that says it confirms. During a deploy a new page can meet an old server.
  writer.send({ type: 'hello', acks: true });

  // A laptop that fell asleep never closes its socket. Browsers answer a ping
  // on their own, so one that does not is gone and must stop counting as a window.
  let alive = true;
  ws.on('pong', () => { alive = true; });
  const heartbeat = setInterval(() => {
    if (!alive) {
      ws.terminate();
      return;
    }
    alive = false;
    ws.ping();
  }, 30_000);

  ws.on('message', async (rawMessage) => {
    try {
      const parsed = parseIncomingJsonObject(rawMessage);
      if (!parsed) {
        throw new Error('Invalid websocket payload');
      }

      const data = parsed as ChatIncomingMessage;
      const messageType = data.type;
      if (!messageType) {
        throw new Error('Message type is required');
      }

      // Liveness probe from the browser; the answer is all it wants.
      if (messageType === 'ping') {
        writer.send({ type: 'pong', t: (data as { t?: number }).t ?? Date.now() });
        return;
      }

      if (typeof data.mid === 'string' && data.mid) {
        const first = dependencies.firstTimeSeen(data.mid);
        writer.send({ type: 'ack', mid: data.mid });
        if (!first) return;
      }

      if (messageType === 'claude-command') {
        await dependencies.queryClaudeSDK(
          data.command ?? '',
          { ...data.options, clientMessageId: data.mid },
          writer
        );
        return;
      }

      // Somebody began to write. No answer, nothing to confirm.
      if (messageType === 'warm-chat') {
        await dependencies.warmBeyondChat(data.options ?? {}, writer);
        return;
      }

      // Switch the model of a live Claude session in place (Beyond chat reuses
      // one process per session, so the picker can change models mid-thread).
      if (messageType === 'set-model') {
        const sessionId = typeof data.sessionId === 'string' ? data.sessionId : '';
        const model = typeof data.model === 'string' ? data.model : '';
        if (sessionId && model && dependencies.setClaudeSDKSessionModel) {
          await dependencies.setClaudeSDKSessionModel(sessionId, model);
        }
        return;
      }

      // Attach newly-added MCP connectors to a LIVE Claude session, so a
      // connector connected mid-thread works right away instead of forcing the
      // user into a new chat (which would drop their accumulated context).
      if (messageType === 'apply-mcp') {
        const sessionId = typeof data.sessionId === 'string' ? data.sessionId : '';
        const cwd = typeof data.cwd === 'string' ? data.cwd : '';
        if (!sessionId || !dependencies.setClaudeSDKSessionMcpServers) {
          writer.send({ type: 'mcp-applied', ok: false, live: false });
          return;
        }
        try {
          const result = await dependencies.setClaudeSDKSessionMcpServers(sessionId, cwd);
          writer.send({
            type: 'mcp-applied',
            ok: true,
            // null => no live process for this session; caller shows the
            // "applies in a new chat" hint instead.
            live: result !== null,
            added: result?.added || [],
            errors: result?.errors || {},
          });
        } catch (error) {
          writer.send({
            type: 'mcp-applied',
            ok: false,
            live: true,
            error: error instanceof Error ? error.message : String(error),
          });
        }
        return;
      }

      if (messageType === 'cursor-command') {
        await dependencies.spawnCursor(data.command ?? '', data.options, writer);
        return;
      }

      if (messageType === 'codex-command') {
        await dependencies.queryCodex(data.command ?? '', data.options, writer);
        return;
      }

      if (messageType === 'gemini-command') {
        await dependencies.spawnGemini(data.command ?? '', data.options, writer);
        return;
      }

      if (messageType === 'cursor-resume') {
        await dependencies.spawnCursor(
          '',
          {
            sessionId: data.sessionId,
            resume: true,
            cwd: data.options?.cwd,
          },
          writer
        );
        return;
      }

      if (messageType === 'abort-session') {
        const provider = readProvider(data.provider);
        const sessionId = typeof data.sessionId === 'string' ? data.sessionId : '';
        let success = false;

        if (provider === 'cursor') {
          success = dependencies.abortCursorSession(sessionId);
        } else if (provider === 'codex') {
          success = dependencies.abortCodexSession(sessionId);
        } else if (provider === 'gemini') {
          success = dependencies.abortGeminiSession(sessionId);
        } else {
          success = await dependencies.abortClaudeSDKSession(sessionId);
        }

        writer.send(
          createNormalizedMessage({
            kind: 'complete',
            exitCode: success ? 0 : 1,
            aborted: true,
            success,
            sessionId,
            provider,
          })
        );
        return;
      }

      if (messageType === 'claude-permission-response') {
        if (typeof data.requestId === 'string' && data.requestId.length > 0) {
          dependencies.resolveToolApproval(data.requestId, {
            allow: Boolean(data.allow),
            updatedInput: data.updatedInput,
            message: typeof data.message === 'string' ? data.message : undefined,
            rememberEntry: data.rememberEntry,
          });
        }
        return;
      }

      if (messageType === 'cursor-abort') {
        const sessionId = typeof data.sessionId === 'string' ? data.sessionId : '';
        const success = dependencies.abortCursorSession(sessionId);
        writer.send(
          createNormalizedMessage({
            kind: 'complete',
            exitCode: success ? 0 : 1,
            aborted: true,
            success,
            sessionId,
            provider: 'cursor',
          })
        );
        return;
      }

      if (messageType === 'adopt-run') {
        const runId = typeof data.clientRunId === 'string' ? data.clientRunId : '';
        const found = dependencies.adoptBeyondRun(writer, runId);
        if (found) {
          writer.send({ kind: 'session_created', newSessionId: found, sessionId: found, clientRunId: runId, provider: 'claude' });
        } else if (found === null) {
          // The server restarted before the chat got its id.
          writer.send({ type: 'run-unknown', clientRunId: runId });
        }
        return;
      }

      if (messageType === 'check-session-status') {
        const provider = readProvider(data.provider);
        const sessionId = typeof data.sessionId === 'string' ? data.sessionId : '';
        let isActive = false;

        if (provider === 'cursor') {
          isActive = dependencies.isCursorSessionActive(sessionId);
        } else if (provider === 'codex') {
          isActive = dependencies.isCodexSessionActive(sessionId);
        } else if (provider === 'gemini') {
          isActive = dependencies.isGeminiSessionActive(sessionId);
        } else {
          isActive = dependencies.isClaudeSDKSessionActive(sessionId);
          if (isActive) {
            dependencies.reconnectSessionWriter(sessionId, ws);
          }
        }

        // For Beyond streaming, report whether a TURN is still generating (vs a
        // live-but-idle session) so a reconnecting browser can tell "answer
        // still coming" from "finished while I was away" and clear its spinner.
        const turnActive =
          provider === 'claude'
            ? dependencies.isBeyondTurnActive(sessionId)
            : false;

        writer.send({
          type: 'session-status',
          // Lets the window recognise an answer older than its last prompt.
          asked: data.asked,
          sessionId,
          provider,
          isProcessing: isActive,
          turnActive,
          ...(turnActive
            ? dependencies.getBeyondTurnLive(sessionId)
            : { partial: '', activity: null }),
          ...(provider === 'claude' && sessionId
            ? dependencies.watchBeyondChat(writer, sessionId, { run: data.run, seq: data.seq })
            : {}),
          // Questions and approvals still waiting for an answer, so a browser
          // that was away when they were sent can show them again.
          pendingPermissions:
            provider === 'claude' && sessionId ? dependencies.getPendingApprovalsForSession(sessionId) : [],
        });
        return;
      }

      if (messageType === 'get-pending-permissions') {
        const sessionId = typeof data.sessionId === 'string' ? data.sessionId : '';
        if (sessionId && dependencies.isClaudeSDKSessionActive(sessionId)) {
          const pending = dependencies.getPendingApprovalsForSession(sessionId);
          writer.send({
            type: 'pending-permissions-response',
            sessionId,
            data: pending,
          });
        }
        return;
      }

      if (messageType === 'get-active-sessions') {
        writer.send({
          type: 'active-sessions',
          sessions: {
            claude: dependencies.getActiveClaudeSDKSessions(),
            cursor: dependencies.getActiveCursorSessions(),
            codex: dependencies.getActiveCodexSessions(),
            gemini: dependencies.getActiveGeminiSessions(),
          },
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[ERROR] Chat WebSocket error:', message);
      writer.send({
        type: 'error',
        error: message,
      });
    }
  });

  ws.on('close', () => {
    console.log('[INFO] Chat client disconnected');
    clearInterval(heartbeat);
    dependencies.detachChatViewer(writer);
    connectedClients.delete(ws);
  });
}
