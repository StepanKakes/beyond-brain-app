/**
 * Claude SDK Integration
 *
 * This module provides SDK-based integration with Claude using the @anthropic-ai/claude-agent-sdk.
 * It mirrors the interface of claude-cli.js but uses the SDK internally for better performance
 * and maintainability.
 *
 * Key features:
 * - Direct SDK integration without child processes
 * - Session management with abort capability
 * - Options mapping between CLI and SDK formats
 * - WebSocket message streaming
 */

import { query } from '@anthropic-ai/claude-agent-sdk';
import crypto from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import os from 'os';
import { CLAUDE_MODELS } from '../shared/modelConstants.js';
import { resolveClaudeCodeExecutablePath } from './shared/claude-cli-path.js';
import {
  createNotificationEvent,
  notifyRunFailed,
  notifyRunStopped,
  notifyUserIfEnabled
} from './services/notification-orchestrator.js';
import { sessionsService } from './modules/providers/services/sessions.service.js';
import { providerAuthService } from './modules/providers/services/provider-auth.service.js';
import { createNormalizedMessage } from './shared/utils.js';
import {
  listConnectors as listBeyondConnectors,
  updateConnector as updateBeyondConnector,
} from './services/beyond-mcp-connectors-store.js';
import { refreshIfNeeded as refreshBeyondConnectorToken } from './services/beyond-mcp-oauth.js';
import { resolveSpawnCwd } from './utils/brain-path.js';
import { safeSegment, unpackZip, zipNote } from './utils/zip-attachment.js';
import { buildBeyondToolsServer, BEYOND_TOOL_NAMES } from './services/beyond-agent-tools.js';
import { promptBlock as memoryPromptBlock } from './services/beyond-memory.js';
import { record as recordHistory, touchSession as touchHistorySession } from './services/beyond-history.js';
import { recordUsage } from './services/beyond-usage.js';
import { altCost, altEnv, usesAlt } from './services/beyond-alt-model.js';
import {
  detachEverywhere,
  findHubByRunId,
  hubFor,
  markIdle,
  markRunning,
  pruneHubs,
  wasInterrupted,
} from './services/chat-hub.js';

const activeSessions = new Map();
const pendingToolApprovals = new Map();

// Cached list of models the installed Claude Code actually offers (value +
// version-bearing displayName/description), fetched once via the SDK's
// `supportedModels()` control request. Lets the Beyond model picker show real
// version numbers ("Opus 4.7", "Sonnet 4.6") instead of bare aliases.
let cachedSupportedModels = null;

const TOOL_APPROVAL_TIMEOUT_MS = parseInt(process.env.CLAUDE_TOOL_APPROVAL_TIMEOUT_MS, 10) || 55000;

const TOOLS_REQUIRING_INTERACTION = new Set(['AskUserQuestion', 'ExitPlanMode']);

// Beyond Brain treats a chat as a 200k-token window by default even though
// Opus's raw context is 1M. The smaller cap keeps the per-turn cache cost
// bounded and makes long chats summarise themselves instead of growing ever
// heavier and slower. The UI chip and the SDK's auto-compact both key off
// these. Set from the Agent screen (tokenBudgetTotal(), e.g. 1000000
// for the whole window); read at call time so a change applies to the next
// chat without a restart.
function tokenBudgetTotal() {
  return parseInt(process.env.BEYOND_TOKEN_BUDGET_TOTAL, 10) || 200000;
}
function autoCompactThreshold() {
  return parseInt(process.env.BEYOND_AUTO_COMPACT_THRESHOLD, 10) || Math.floor(tokenBudgetTotal() * 0.8);
}

// ---------------------------------------------------------------------------
// Persistent streaming SDK sessions (Beyond Brain).
// ---------------------------------------------------------------------------
//
// In Beyond Brain we re-use the same claude.exe subprocess for every user
// turn of a given chat session, instead of spawning a fresh process per
// WebSocket message. That keeps Anthropic's prompt cache warm across turns
// (process churn would shift cache boundaries → cache_creation per turn),
// keeps MCP servers connected (no reconnect cycle invalidating the tools
// listing), and removes per-turn spawn latency.
//
// The SDK is told `prompt: <AsyncIterable<SDKUserMessage>>`. We control the
// iterable via `pushInput()`/`endInput()`. Each user message becomes one
// `{type:'user', message:{role:'user', content:...}}` yielded value.
//
// Session entries live in `beyondStreamSessions`, keyed by the SDK-assigned
// session UUID (or a temp key during the very first turn before the UUID is
// known). A chat has one process, whoever has it open and in how many windows.
// Entries never depend on a window: idle ones are ended by `sweepBeyondStreams`.
const beyondStreamSessions = new Map();
const BEYOND_SESSION_IDLE_MS = parseInt(process.env.BEYOND_SESSION_IDLE_MS, 10) || 30 * 60 * 1000;
// Nobody has the chat open: the next message can wait for a fresh process.
const BEYOND_UNWATCHED_IDLE_MS = 10 * 60 * 1000;
// Each process holds hundreds of MB on the box.
const BEYOND_MAX_IDLE = parseInt(process.env.BEYOND_MAX_IDLE_CHATS, 10) || 6;
// An approval nobody answered. Long enough to come back from lunch to it.
const BEYOND_APPROVAL_TIMEOUT_MS = parseInt(process.env.BEYOND_APPROVAL_TIMEOUT_MS, 10) || 2 * 60 * 60 * 1000;
let beyondTempKeyCounter = 0;

/** Tiny manual AsyncIterable. `push` enqueues a value; `end` closes the
 *  iterator. Used to feed the streaming-input prompt of `query()` over the
 *  lifetime of a chat session. */
function createBeyondMessageQueue() {
  const queue = [];
  const resolvers = [];
  let closed = false;

  const queueObj = {
    push(value) {
      if (closed) return false;
      const resolver = resolvers.shift();
      if (resolver) {
        resolver({ value, done: false });
      } else {
        queue.push(value);
      }
      return true;
    },
    end() {
      if (closed) return;
      closed = true;
      while (resolvers.length) {
        resolvers.shift()({ value: undefined, done: true });
      }
    },
    get closed() {
      return closed;
    },
    [Symbol.asyncIterator]() {
      return {
        next() {
          if (queue.length) {
            return Promise.resolve({ value: queue.shift(), done: false });
          }
          if (closed) {
            return Promise.resolve({ value: undefined, done: true });
          }
          return new Promise((resolve) => resolvers.push(resolve));
        },
        return() {
          closed = true;
          return Promise.resolve({ value: undefined, done: true });
        },
      };
    },
  };
  return queueObj;
}

function createRequestId() {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return crypto.randomBytes(16).toString('hex');
}

function waitForToolApproval(requestId, options = {}) {
  const { timeoutMs = TOOL_APPROVAL_TIMEOUT_MS, signal, onCancel, metadata } = options;

  return new Promise(resolve => {
    let settled = false;

    const finalize = (decision) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(decision);
    };

    let timeout;

    const cleanup = () => {
      pendingToolApprovals.delete(requestId);
      if (timeout) clearTimeout(timeout);
      if (signal && abortHandler) {
        signal.removeEventListener('abort', abortHandler);
      }
    };

    // timeoutMs 0 = wait indefinitely (interactive tools)
    if (timeoutMs > 0) {
      timeout = setTimeout(() => {
        onCancel?.('timeout');
        finalize(null);
      }, timeoutMs);
    }

    const abortHandler = () => {
      onCancel?.('cancelled');
      finalize({ cancelled: true });
    };

    if (signal) {
      if (signal.aborted) {
        onCancel?.('cancelled');
        finalize({ cancelled: true });
        return;
      }
      signal.addEventListener('abort', abortHandler, { once: true });
    }

    const resolver = (decision) => {
      finalize(decision);
    };
    // Attach metadata for getPendingApprovalsForSession lookup
    if (metadata) {
      Object.assign(resolver, metadata);
    }
    pendingToolApprovals.set(requestId, resolver);
  });
}

function resolveToolApproval(requestId, decision) {
  const resolver = pendingToolApprovals.get(requestId);
  if (resolver) {
    resolver(decision);
  }
}

// Match stored permission entries against a tool + input combo.
// This only supports exact tool names and the Bash(command:*) shorthand
// used by the UI; it intentionally does not implement full glob semantics,
// introduced to stay consistent with the UI's "Allow rule" format.
function matchesToolPermission(entry, toolName, input) {
  if (!entry || !toolName) {
    return false;
  }

  if (entry === toolName) {
    return true;
  }

  const bashMatch = entry.match(/^Bash\((.+):\*\)$/);
  if (toolName === 'Bash' && bashMatch) {
    const allowedPrefix = bashMatch[1];
    let command = '';

    if (typeof input === 'string') {
      command = input.trim();
    } else if (input && typeof input === 'object' && typeof input.command === 'string') {
      command = input.command.trim();
    }

    if (!command) {
      return false;
    }

    return command.startsWith(allowedPrefix);
  }

  return false;
}

/**
 * Maps CLI options to SDK-compatible options format
 * @param {Object} options - CLI options
 * @returns {Object} SDK-compatible options
 */
function mapCliOptionsToSDK(options = {}) {
  const { sessionId, cwd, toolsSettings, permissionMode } = options;

  const sdkOptions = {};

  // Forward all host env vars (e.g. ANTHROPIC_BASE_URL) to the subprocess.
  // Since SDK 0.2.113, options.env replaces process.env instead of overlaying it.
  sdkOptions.env = { ...process.env };

  // Resolve the executable eagerly on Windows because the SDK uses raw child_process.spawn,
  // which does not reliably follow npm's shell wrappers like cross-spawn does.
  sdkOptions.pathToClaudeCodeExecutable = resolveClaudeCodeExecutablePath(process.env.CLAUDE_CLI_PATH);

  // Map working directory. If the requested cwd does not exist on disk (e.g. Beyond
  // Brain frontend hardcodes a macOS path from the upstream author), fall back to the
  // local brain repo via BEYOND_BRAIN_PATH so spawn does not fail with ENOENT and
  // surface as the misleading "native binary exists but failed to launch".
  const resolvedCwd = resolveSpawnCwd(cwd);
  if (resolvedCwd) {
    sdkOptions.cwd = resolvedCwd;
  }

  // Map permission mode
  if (permissionMode && permissionMode !== 'default') {
    sdkOptions.permissionMode = permissionMode;
  }

  // Map tool settings
  const settings = toolsSettings || {
    allowedTools: [],
    disallowedTools: [],
    skipPermissions: false
  };

  // Handle tool permissions
  if (settings.skipPermissions && permissionMode !== 'plan') {
    // When skipping permissions, use bypassPermissions mode
    sdkOptions.permissionMode = 'bypassPermissions';
  }

  let allowedTools = [...(settings.allowedTools || [])];

  // Add plan mode default tools
  if (permissionMode === 'plan') {
    const planModeTools = ['Read', 'Task', 'exit_plan_mode', 'TodoRead', 'TodoWrite', 'WebFetch', 'WebSearch'];
    for (const tool of planModeTools) {
      if (!allowedTools.includes(tool)) {
        allowedTools.push(tool);
      }
    }
  }

  sdkOptions.allowedTools = allowedTools;

  // Use the tools preset to make all default built-in tools available (including AskUserQuestion).
  // This was introduced in SDK 0.1.57. Omitting this preserves existing behavior (all tools available),
  // but being explicit ensures forward compatibility and clarity.
  sdkOptions.tools = { type: 'preset', preset: 'claude_code' };

  // Monitor re-wakes the agent every time a watched command expires, and each
  // wake-up is a full model turn that nobody asked for (a chat kept answering
  // "expired monitor, nothing new" for hours). The brain does not need it.
  sdkOptions.disallowedTools = [...new Set([...(settings.disallowedTools || []), 'Monitor'])];

  // Map model (default to sonnet)
  // Valid models: sonnet, opus, haiku, opusplan, sonnet[1m]
  sdkOptions.model = options.model || CLAUDE_MODELS.DEFAULT;
  // Model logged at query start below

  // Map system prompt configuration
  sdkOptions.systemPrompt = {
    type: 'preset',
    preset: 'claude_code'  // Required to use CLAUDE.md
  };

  // Map setting sources for CLAUDE.md loading
  // This loads CLAUDE.md from project, user (~/.config/claude/CLAUDE.md), and local directories
  sdkOptions.settingSources = ['project', 'user', 'local'];

  // Force auto-compact ON so long-running sessions automatically summarize the
  // conversation when the model's context fills up. Without this, the SDK
  // could either error or silently truncate; with it, Claude emits a
  // `compact_boundary` system message and continues seamlessly.
  // `BEYOND_AUTO_COMPACT=0` opts out (e.g. for debugging).
  //
  // We also override `autoCompactThreshold` to ~80% of the token budget
  // (default 200k → compact at 160k) instead of letting the SDK pick a
  // threshold based on the model's full context window (1M would compact at
  // ~800k, late for a chat that should stay snappy and predictable in cost).
  if (process.env.BEYOND_AUTO_COMPACT !== '0') {
    sdkOptions.settings = {
      ...(typeof sdkOptions.settings === 'object' && sdkOptions.settings ? sdkOptions.settings : {}),
      autoCompactEnabled: true,
      autoCompactThreshold: autoCompactThreshold(),
    };
  }

  // Map resume session
  if (sessionId) {
    sdkOptions.resume = sessionId;
  }

  // Stream raw content_block_delta events so the UI can render text as it's
  // produced (the Claude provider normalizer maps them to `stream_delta`).
  if (options.includePartialMessages !== false) {
    sdkOptions.includePartialMessages = true;
  }

  return sdkOptions;
}

/**
 * Adds a session to the active sessions map
 * @param {string} sessionId - Session identifier
 * @param {Object} queryInstance - SDK query instance
 * @param {Array<string>} tempImagePaths - Temp image file paths for cleanup
 * @param {string} tempDir - Temp directory for cleanup
 */
function addSession(sessionId, queryInstance, tempImagePaths = [], tempDir = null, writer = null, beyondEntry = null) {
  activeSessions.set(sessionId, {
    instance: queryInstance,
    startTime: Date.now(),
    status: 'active',
    tempImagePaths,
    tempDir,
    writer,
    // The live Beyond stream behind this session, when there is one: the
    // connectors panel swaps servers through it so the brain's own tools and
    // the chat's chosen connectors survive the swap.
    beyond: beyondEntry,
  });
}

/**
 * Removes a session from the active sessions map
 * @param {string} sessionId - Session identifier
 */
function removeSession(sessionId) {
  activeSessions.delete(sessionId);
}

/**
 * Gets a session from the active sessions map
 * @param {string} sessionId - Session identifier
 * @returns {Object|undefined} Session data or undefined
 */
function getSession(sessionId) {
  return activeSessions.get(sessionId);
}

/**
 * Gets all active session IDs
 * @returns {Array<string>} Array of active session IDs
 */
function getAllSessions() {
  return Array.from(activeSessions.keys());
}

/**
 * Transforms SDK messages to WebSocket format expected by frontend
 * @param {Object} sdkMessage - SDK message object
 * @returns {Object} Transformed message ready for WebSocket
 */
function transformMessage(sdkMessage) {
  // Extract parent_tool_use_id for subagent tool grouping
  if (sdkMessage.parent_tool_use_id) {
    return {
      ...sdkMessage,
      parentToolUseId: sdkMessage.parent_tool_use_id
    };
  }
  return sdkMessage;
}

/**
 * What the browser gets for one SDK message. With partial messages on, the
 * SDK wraps each API stream event as `{ type: 'stream_event', event }`; the
 * normalizer reads the inner event, so the text reaches the screen word by
 * word instead of only when the whole reply is done. Sub-agent output stays
 * out of the main bubble; it is summarised by its tool step.
 */
function normalizeForBrowser(message, sessionId) {
  const transformed = transformMessage(message);
  let raw = transformed;
  if (message.type === 'stream_event') {
    if (message.parent_tool_use_id) return [];
    raw = message.event;
    if (!raw || typeof raw !== 'object') return [];
  }
  const normalized = sessionsService.normalizeMessage('claude', raw, sessionId);
  for (const msg of normalized) {
    // Preserve parentToolUseId from the SDK wrapper for subagent tool grouping.
    if (transformed.parentToolUseId && !msg.parentToolUseId) {
      msg.parentToolUseId = transformed.parentToolUseId;
    }
  }
  return normalized;
}

/**
 * Extracts token usage from SDK result messages
 * @param {Object} resultMessage - SDK result message
 * @returns {Object|null} Token budget object or null
 */
function extractTokenBudget(resultMessage) {
  if (resultMessage.type !== 'result' || !resultMessage.modelUsage) {
    return null;
  }

  // Get the first model's usage data
  const modelKey = Object.keys(resultMessage.modelUsage)[0];
  const modelData = resultMessage.modelUsage[modelKey];

  if (!modelData) {
    return null;
  }

  // Use cumulative tokens if available (tracks total for the session)
  // Otherwise fall back to per-request tokens
  const inputTokens = modelData.cumulativeInputTokens || modelData.inputTokens || 0;
  const outputTokens = modelData.cumulativeOutputTokens || modelData.outputTokens || 0;
  const cacheReadTokens = modelData.cumulativeCacheReadInputTokens || modelData.cacheReadInputTokens || 0;
  const cacheCreationTokens = modelData.cumulativeCacheCreationInputTokens || modelData.cacheCreationInputTokens || 0;

  // Total used = input + output + cache tokens
  const totalUsed = inputTokens + outputTokens + cacheReadTokens + cacheCreationTokens;

  return {
    used: totalUsed,
    total: tokenBudgetTotal(),
    autoCompactThreshold: autoCompactThreshold(),
    isAutoCompactEnabled: true,
  };
}

/**
 * Handles image processing for SDK queries
 * Saves base64 images and PDFs to temporary files, unpacks zips, and returns
 * modified prompt with file paths
 * @param {string} command - Original user prompt
 * @param {Array} images - Array of image objects with base64 data
 * @param {string} cwd - Working directory for temp file creation
 * @returns {Promise<Object>} {modifiedCommand, tempImagePaths, tempDir}
 */
async function handleImages(command, images, cwd) {
  const tempImagePaths = [];
  let tempDir = null;

  if (!images || images.length === 0) {
    return { modifiedCommand: command, tempImagePaths, tempDir };
  }

  try {
    // Create temp directory in the project directory. Apply resolveSpawnCwd so that
    // a non-existent frontend-supplied cwd (e.g. the upstream macOS hardcode) does not
    // cause LocalSystem to materialize a phantom user folder under C:\Users\<authorname>.
    const workingDir = resolveSpawnCwd(cwd) || process.cwd();
    tempDir = path.join(workingDir, '.tmp', 'images', Date.now().toString());
    await fs.mkdir(tempDir, { recursive: true });

    const singleFiles = [];
    const zipNotes = [];

    // Save each image to a temp file
    for (const [index, image] of images.entries()) {
      // Extract base64 data and mime type
      const matches = image.data.match(/^data:([^;]+);base64,(.+)$/);
      if (!matches) {
        console.error('Invalid image data format');
        continue;
      }

      const [, mimeType, base64Data] = matches;

      if (mimeType === 'application/zip') {
        const name = safeSegment(String(image.name || '')) || 'archiv.zip';
        const dir = path.join(tempDir, `zip_${index}`);
        try {
          const files = await unpackZip(Buffer.from(base64Data, 'base64'), dir);
          tempImagePaths.push(...files.map((file) => path.join(dir, file)));
          zipNotes.push(zipNote(name, dir, files));
        } catch (error) {
          console.error(`Failed to unpack zip ${name}:`, error);
          zipNotes.push(`[The attached zip "${name}" could not be opened: ${error.message}. Tell the user.]`);
        }
        continue;
      }

      const extension = mimeType.split('/')[1] || 'png';
      const filename = `${mimeType === 'application/pdf' ? 'priloha' : 'image'}_${index}.${extension}`;
      const filepath = path.join(tempDir, filename);

      // Write base64 data to file
      await fs.writeFile(filepath, Buffer.from(base64Data, 'base64'));
      tempImagePaths.push(filepath);
      singleFiles.push(filepath);
    }

    // Include the full image paths in the prompt
    let modifiedCommand = command;
    if (command && command.trim()) {
      if (singleFiles.length > 0) {
        modifiedCommand += `\n\n[Attached files at the following paths, read them with the Read tool:]\n${singleFiles.map((p, i) => `${i + 1}. ${p}`).join('\n')}`;
      }
      for (const note of zipNotes) modifiedCommand += `\n\n${note}`;
    }

    // Images processed
    return { modifiedCommand, tempImagePaths, tempDir };
  } catch (error) {
    console.error('Error processing images for SDK:', error);
    return { modifiedCommand: command, tempImagePaths, tempDir };
  }
}

/**
 * Cleans up temporary image files
 * @param {Array<string>} tempImagePaths - Array of temp file paths to delete
 * @param {string} tempDir - Temp directory to remove
 */
async function cleanupTempFiles(tempImagePaths, tempDir) {
  if (!tempImagePaths || tempImagePaths.length === 0) {
    return;
  }

  try {
    // Delete individual temp files
    for (const imagePath of tempImagePaths) {
      await fs.unlink(imagePath).catch(err =>
        console.error(`Failed to delete temp image ${imagePath}:`, err)
      );
    }

    // Delete temp directory
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(err =>
        console.error(`Failed to delete temp directory ${tempDir}:`, err)
      );
    }

    // Temp files cleaned
  } catch (error) {
    console.error('Error during temp file cleanup:', error);
  }
}

/**
 * Loads MCP server configurations from ~/.claude.json
 * @param {string} cwd - Current working directory for project-specific configs
 * @returns {Object|null} MCP servers object or null if none found
 */
/**
 * Keep only the servers a caller asked for, by connector key. Every server's
 * tool schemas ride along on every single turn, so this is the difference
 * between a chat that starts at 20k tokens and one that starts at 150k.
 * `want` empty means none; `null`/undefined means no opinion, keep them all.
 */
function pickMcpServers(servers, want) {
  if (!servers || !Array.isArray(want)) return servers;
  const wanted = want.map((k) => String(k).toLowerCase()).filter(Boolean);
  if (!wanted.length) return null;
  const picked = {};
  for (const [key, val] of Object.entries(servers)) {
    const k = key.toLowerCase();
    if (wanted.some((w) => k === w || k.startsWith(`${w}-`) || k.replace(/[-_]/g, '') === w.replace(/[-_]/g, ''))) picked[key] = val;
  }
  return Object.keys(picked).length ? picked : null;
}

async function loadMcpConfig(cwd) {
  try {
    // Normalize cwd through resolveSpawnCwd so the upstream-hardcoded macOS path
    // from BeyondChat.tsx still resolves to the real brain repo on disk; otherwise
    // projects[cwd] lookup and <cwd>/.mcp.json read would both miss and return 0 MCPs.
    cwd = resolveSpawnCwd(cwd) || cwd;
    const claudeConfigPath = path.join(os.homedir(), '.claude.json');

    // Check if config file exists
    try {
      await fs.access(claudeConfigPath);
    } catch (error) {
      // File doesn't exist, return null
      // No config file
      return null;
    }

    // Read and parse config file
    let claudeConfig;
    try {
      const configContent = await fs.readFile(claudeConfigPath, 'utf8');
      claudeConfig = JSON.parse(configContent);
    } catch (error) {
      console.error('Failed to parse ~/.claude.json:', error.message);
      return null;
    }

    // Extract MCP servers (merge global, per-project from ~/.claude.json,
    // and the project's own `.mcp.json` if present).
    let mcpServers = {};

    // Add global MCP servers
    if (claudeConfig.mcpServers && typeof claudeConfig.mcpServers === 'object') {
      mcpServers = { ...claudeConfig.mcpServers };
    }

    // Project-specific MCP servers under `projects[<cwd>].mcpServers` in
    // ~/.claude.json (upstream code looked under `claudeProjects` which does
    // not exist — the actual key is `projects`).
    if (cwd) {
      const projects = claudeConfig.projects || claudeConfig.claudeProjects;
      if (projects) {
        // Try the exact cwd first, then a normalized variant (forward slashes)
        // because Windows vs POSIX path styles are both used in the wild.
        const candidates = [cwd, cwd.replace(/\\/g, '/'), cwd.replace(/\//g, '\\')];
        for (const k of candidates) {
          const projectConfig = projects[k];
          if (projectConfig && projectConfig.mcpServers && typeof projectConfig.mcpServers === 'object') {
            mcpServers = { ...mcpServers, ...projectConfig.mcpServers };
            break;
          }
        }
      }
    }

    // Project's own `.mcp.json` (committed into the repo, shared via git)
    if (cwd) {
      try {
        const localMcpPath = path.join(cwd, '.mcp.json');
        const raw = await fs.readFile(localMcpPath, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && parsed.mcpServers && typeof parsed.mcpServers === 'object') {
          mcpServers = { ...mcpServers, ...parsed.mcpServers };
        }
      } catch {
        /* missing or unreadable .mcp.json is fine */
      }
    }

    // Merge Beyond-native connectors (the in-app "Konektory" panel). These live
    // in a dedicated store — NOT in ~/.claude.json — so OAuth tokens never touch
    // a config file. OAuth access tokens are refreshed here so every turn gets a
    // live `Authorization: Bearer`.
    mcpServers = await mergeBeyondConnectors(mcpServers);

    // Return null if no servers found
    if (Object.keys(mcpServers).length === 0) {
      return null;
    }
    return mcpServers;
  } catch (error) {
    console.error('Error loading MCP config:', error.message);
    return null;
  }
}

/**
 * Fingerprint the auth-bearing parts of an mcpServers map (URL + Authorization
 * header + stdio command/args, per server key). Changes when a token is
 * refreshed, a connector is (re)authorized, added, or removed — i.e. exactly
 * when a live session needs its MCP set re-injected. Order-independent.
 */
function mcpAuthFingerprint(servers) {
  if (!servers || typeof servers !== 'object') return '';
  return Object.keys(servers)
    .sort()
    .map((k) => {
      const s = servers[k] || {};
      const auth = s.headers?.Authorization || s.headers?.authorization || '';
      const cmd = s.command ? `${s.command} ${(s.args || []).join(' ')}` : '';
      return `${k}|${s.url || ''}|${auth}|${cmd}`;
    })
    .join('\n');
}

/**
 * Keep a LIVE streaming session's MCP tokens fresh. Streaming mode injects the
 * OAuth bearer once when claude.exe spawns and then reuses the process for the
 * whole chat — so a token that expires mid-session (or a connector the user
 * re-authorized in the Konektory panel) would otherwise keep failing with
 * "token expired" until a brand-new chat. Before each turn we rebuild the MCP
 * map (which refreshes OAuth tokens via `refreshIfNeeded`) and, only when the
 * auth fingerprint actually changed, re-inject it into the running session with
 * `setMcpServers`. No change → no reconnect churn.
 */
/**
 * Which connectors this chat asked for. `BEYOND_CHAT_MCP` sets what a chat
 * starts with when the screen says nothing (empty by default: the brain's own
 * tools are always there, everything else is a choice).
 */
function chatMcpAllow(options = {}) {
  if (Array.isArray(options.connectors)) return options.connectors.map((c) => String(c));
  const fromEnv = String(process.env.BEYOND_CHAT_MCP || '').trim();
  return fromEnv ? fromEnv.split(/[,\s]+/).filter(Boolean) : [];
}

// Connectors a chat had when its process ended. A screen without the connectors
// menu (the phone) sends no list, and its next message resumes the chat in a
// fresh process that would otherwise start with none.
const endedChatMcp = new Map();

function rememberEndedChatMcp(entry) {
  if (!entry.sdkSessionId) return;
  endedChatMcp.delete(entry.chatKey);
  endedChatMcp.set(entry.chatKey, entry.mcpAllow || []);
  if (endedChatMcp.size > 200) endedChatMcp.delete(endedChatMcp.keys().next().value);
}

/** What a fresh process of this chat starts with: the screen's own choice, or
 *  what the chat had before, or the default. */
function startingMcpAllow(options, chatKey) {
  if (Array.isArray(options.connectors)) return chatMcpAllow(options);
  return endedChatMcp.get(chatKey) || chatMcpAllow(options);
}

/**
 * `setMcpServers` replaces EVERY server the SDK added, and the brain's own
 * in-process tools (tasks, content, messages, memory, connectors) are one of
 * them. Any call that forgets them silently strips the session of its brain:
 * that is how switching on Meta Ads mid-chat once took the task tool away.
 * So every call goes through here and carries them along.
 */
async function applyMcpServers(inst, entry, servers) {
  const kept = entry?.keptServers
    || (entry?.sdkOptions?.mcpServers?.beyond ? { beyond: entry.sdkOptions.mcpServers.beyond } : {});
  return inst.setMcpServers({ ...(servers || {}), ...kept });
}

/**
 * Connect the connectors a fresh process starts with. They go in the same way
 * as ones added mid-chat, not through the spawn options: the SDK can take away
 * only servers it was given this way, so one from the options would stay with
 * the model even after the person switched it off.
 */
async function connectStartingMcp(entry, servers) {
  if (!servers || typeof entry.queryInstance?.setMcpServers !== 'function') return;
  try {
    await applyMcpServers(entry.queryInstance, entry, servers);
  } catch (err) {
    entry.mcpAuthFingerprint = null; // the next turn tries again
    console.warn('[beyond-mcp] starting connectors failed:', err?.message || err);
  }
}

async function refreshLiveMcpIfNeeded(entry) {
  try {
    const inst = entry?.queryInstance;
    if (!inst || typeof inst.setMcpServers !== 'function') return;
    const servers = pickMcpServers(await loadMcpConfig(entry.initialOptions?.cwd), entry.mcpAllow) || {};
    const fp = mcpAuthFingerprint(servers);
    if (fp === entry.mcpAuthFingerprint) return; // tokens + server set unchanged
    await applyMcpServers(inst, entry, servers);
    entry.mcpAuthFingerprint = fp;
    console.log('[beyond-mcp] re-injected refreshed MCP tokens into live session:', entry.sdkSessionId || entry.chatKey);
  } catch (err) {
    // Best-effort: a failed refresh just means the turn runs with the previous
    // (possibly stale) token — no worse than before.
    console.warn('[beyond-mcp] live MCP refresh failed:', err?.message || err);
  }
}


/* ------------------------------------------------------------------ */
/* connectors the agent reaches for itself                             */
/* ------------------------------------------------------------------ */

/**
 * The connectors that exist, as names and nothing else.
 *
 * A name costs a few tokens; a connector's tool list costs tens of thousands
 * and is re-sent every turn. So a run starts with the names only and asks for
 * the tools when it actually has a reason to.
 */
export async function listConnectorNames() {
  try {
    const all = await listBeyondConnectors();
    const taken = new Set();
    return all
      .filter((c) => c.enabled)
      .map((c) => {
        const key = connectorKey(c.name, c.id, taken);
        taken.add(key);
        return { key, name: c.name, url: c.url || null };
      });
  } catch (err) {
    console.warn('[beyond-mcp] connector names failed:', err?.message || err);
    return [];
  }
}

/**
 * Hand a live run the tools of one connector, now.
 *
 * `setMcpServers` on the running query adds the server to the session, so the
 * next request in this very turn carries its tools. Returns the tool prefix so
 * the agent knows what it just gained.
 */
export async function enableConnectorForRun(entry, wanted) {
  const inst = entry?.queryInstance;
  if (!inst || typeof inst.setMcpServers !== 'function') throw new Error('tenhle běh neumí konektory přidávat za chodu');
  const want = String(wanted || '').trim().toLowerCase();
  if (!want) throw new Error('název konektoru chybí');
  const all = await loadMcpConfig(entry.initialOptions?.cwd || entry.cwd);
  const match = pickMcpServers(all, [want]);
  if (!match) throw new Error(`konektor ${wanted} neznám nebo je vypnutý`);
  const current = pickMcpServers(all, entry.mcpAllow) || {};
  const servers = { ...current, ...match };
  await applyMcpServers(inst, entry, servers);
  entry.mcpAllow = [...new Set([...(entry.mcpAllow || []), ...Object.keys(match)])];
  entry.mcpAuthFingerprint = mcpAuthFingerprint(servers);
  const keys = Object.keys(match);
  console.log(`[beyond-mcp] běh si vyžádal konektor ${keys.join(', ')}`);
  return keys;
}

/**
 * Slugify a connector display name into a stable MCP server key (which becomes
 * the `mcp__<key>__<tool>` tool prefix). Keeps it URL/identifier-safe and
 * avoids collisions with keys already in the map.
 */
function connectorKey(name, id, taken) {
  const base = String(name || 'connector')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase() || 'connector';
  if (!taken.has(base)) return base;
  return `${base}-${String(id).slice(0, 4)}`;
}

/**
 * Fold the enabled Beyond connectors into an mcpServers map, injecting fresh
 * OAuth bearer tokens. Best-effort per connector: one broken connector (e.g. an
 * OAuth token that can't refresh) is skipped and marked `needs_auth` rather than
 * failing the whole query.
 */
async function mergeBeyondConnectors(mcpServers) {
  let connectors;
  try {
    connectors = await listBeyondConnectors();
  } catch (err) {
    console.error('[beyond-mcp] failed to load connectors:', err?.message);
    return mcpServers;
  }

  const taken = new Set(Object.keys(mcpServers));
  for (const c of connectors) {
    if (!c.enabled) continue;
    try {
      let entry = null;
      if (c.transport === 'stdio') {
        if (!c.command) continue;
        entry = { type: 'stdio', command: c.command, args: c.args || [], env: c.env || {} };
      } else {
        if (!c.url) continue;
        const headers = { ...(c.headers || {}) };
        if (c.auth === 'oauth') {
          const token = await refreshBeyondConnectorToken(c).catch(() => null);
          if (!token) {
            await updateBeyondConnector(c.id, { status: 'needs_auth' }).catch(() => {});
            continue;
          }
          headers.Authorization = `Bearer ${token}`;
        }
        entry = { type: c.transport, url: c.url, headers };
      }
      if (!entry) continue;
      const key = connectorKey(c.name, c.id, taken);
      taken.add(key);
      mcpServers[key] = entry;
    } catch (err) {
      console.error(`[beyond-mcp] skipping connector "${c.name}":`, err?.message);
    }
  }
  return mcpServers;
}

/**
 * Top-level dispatcher: routes to streaming-input mode when possible (keeps
 * claude.exe alive across turns → cache stays warm, MCPs stay connected, no
 * spawn churn), otherwise falls through to the legacy one-shot path.
 *
 * Opt out of streaming with `BEYOND_STREAMING_INPUT=0` env var (e.g. for
 * debugging the legacy path or comparing token usage A/B).
 */
async function queryClaudeSDK(command, options = {}, ws) {
  if (process.env.BEYOND_STREAMING_INPUT === '0') {
    return queryClaudeSDKOneShot(command, options, ws);
  }
  return queryClaudeSDKStreaming(command, options, ws);
}

/**
 * Streaming-input mode: a single long-running `query()` per (user, sessionId)
 * chat. The first message spawns the process; subsequent messages push into
 * the iterable that the SDK consumes as the conversation, so the process
 * never restarts and Anthropic's prompt cache stays warm across turns.
 */
// A turn with no message from the SDK for this long is treated as dead.
// Long tool calls send tool events, a retry sends api_retry, so silence of
// this length means the process is stuck.
const BEYOND_TURN_STALL_MS = parseInt(process.env.BEYOND_TURN_STALL_MS, 10) || 8 * 60 * 1000;

/** Is the person being asked something right now? Then silence is theirs, not the model's. */
function isWaitingForPerson(entry) {
  return Boolean(entry.sdkSessionId) && getPendingApprovalsForSession(entry.sdkSessionId).length > 0;
}

/** End processes of quiet chats. The chat itself loses nothing, its next
 *  message resumes the transcript in a new process. */
function sweepBeyondStreams(now = Date.now()) {
  const idle = [];
  for (const entry of beyondStreamSessions.values()) {
    if (entry.ended || entry.inputQueue.closed || isBeyondEntryBusy(entry)) continue;
    idle.push({ entry, quiet: now - Math.max(entry.lastMessageAt || 0, entry.lastActivity || 0) });
  }
  idle.sort((a, b) => a.quiet - b.quiet);
  idle.forEach(({ entry, quiet }, index) => {
    const limit = entry.ws?.watched ? BEYOND_SESSION_IDLE_MS : BEYOND_UNWATCHED_IDLE_MS;
    if (quiet < limit && index < BEYOND_MAX_IDLE) return;
    console.log('[beyond-stream] quiet chat, ending its process:', entry.sdkSessionId || entry.chatKey);
    entry.inputQueue.end();
  });
  pruneHubs((sessionId) => beyondStreamSessions.has(sessionId));
}

const beyondSweepTimer = setInterval(sweepBeyondStreams, 60_000);
if (typeof beyondSweepTimer.unref === 'function') beyondSweepTimer.unref();

// A background task that never reported back stops counting after this long.
const BEYOND_TASK_STALE_MS = 30 * 60 * 1000;

/** Is the agent still working here? A turn can report its result while its
 *  background agents run on, and they then wake the model with no pending turn
 *  on our side, so waiting for a `result` alone would call it finished too early. */
function isBeyondEntryBusy(entry) {
  if (!entry || entry.ended) return false;
  if (entry.pendingTurnResolves.length > 0 || isWaitingForPerson(entry)) return true;
  const silent = Date.now() - (entry.lastMessageAt || 0);
  if (entry.midTurn && silent < BEYOND_TURN_STALL_MS) return true;
  return Boolean(entry.runningTasks?.size) && silent < BEYOND_TASK_STALE_MS;
}

/** Is an answer still being worked on in this chat? Lets a window that comes
 *  back tell "still generating" from "finished while I was away". */
function isBeyondTurnActive(sessionId) {
  if (!sessionId) return false;
  return isBeyondEntryBusy(beyondStreamSessions.get(sessionId));
}

/** What a browser coming back mid-turn has missed: the message being written
 *  right now (finished ones are on disk) and the tool at work. */
function getBeyondTurnLive(sessionId) {
  const entry = sessionId ? beyondStreamSessions.get(sessionId) : null;
  if (!isBeyondEntryBusy(entry)) return { partial: '', activity: null };
  const activity = entry.activityTool || (entry.runningTasks?.size ? { name: 'background' } : null);
  return { partial: entry.partialText || '', activity };
}

/** A window opened this chat (or came back to it): from now on it gets
 *  everything, and right away whatever it does not have yet. */
function watchBeyondChat(viewer, sessionId, have = {}) {
  const hub = hubFor(sessionId);
  hub.attach(viewer);
  return { ...hub.snapshot(have), interrupted: wasInterrupted(sessionId) };
}

/** A window that lost its socket before `session_created` has no session id to
 *  come back to, only the run id it sent with the first message. Returns the
 *  session id, '' while the chat is still being created, null when unknown. */
function adoptBeyondRun(viewer, clientRunId) {
  const hub = clientRunId ? findHubByRunId(clientRunId) : null;
  if (!hub) return null;
  hub.attach(viewer);
  if (hub.getSessionId()) return hub.getSessionId();
  // Its process never came up, so no id will ever arrive.
  return findBeyondEntry(null, clientRunId) ? '' : null;
}

/** How many chat turns are in flight right now, across all people. A deploy
 *  asks this before restarting the service, so a restart never cuts a reply. */
/** The live streaming sessions, for /health and the diagnose workflow. */
function describeBeyondStreams() {
  const out = [];
  for (const entry of beyondStreamSessions.values()) {
    out.push({
      session: entry.sdkSessionId || entry.chatKey,
      turns: entry.pendingTurnResolves.length,
      ended: Boolean(entry.ended),
      windows: entry.ws?.watched ? entry.ws.viewers.size : 0,
      idleSec: Math.round((Date.now() - (entry.lastMessageAt || entry.lastActivity || Date.now())) / 1000),
    });
  }
  return out;
}

function countActiveBeyondTurns() {
  let n = 0;
  for (const entry of beyondStreamSessions.values()) {
    if (isBeyondEntryBusy(entry)) n += 1;
  }
  return n;
}

/** The live process of a chat. A new chat being warmed up has no session id yet. */
function findBeyondEntry(sessionId, clientRunId) {
  const known = sessionId || (clientRunId && findHubByRunId(clientRunId)?.getSessionId());
  const entry = beyondStreamSessions.get(known) || (clientRunId && beyondStreamSessions.get(`run:${clientRunId}`));
  return entry && !entry.ended && !entry.inputQueue.closed ? entry : null;
}

/** The person started writing: have the process ready, so that the answer does
 *  not wait for it. Costs no tokens, the model hears nothing until the prompt. */
async function warmBeyondChat(options = {}, ws) {
  const { sessionId, clientRunId } = options;
  if (process.env.BEYOND_STREAMING_INPUT === '0' || process.env.BEYOND_WARM_CHATS === '0') return;
  if ((!sessionId && !clientRunId) || findBeyondEntry(sessionId, clientRunId)) return;
  const hub = hubFor(sessionId, clientRunId);
  hub.attach(ws, { userId: ws?.userId ?? null, username: ws?.username ?? null });
  try {
    await startNewBeyondStream(null, options, hub);
  } catch (err) {
    // Only a head start. The prompt will try again and say what is wrong.
    console.warn('[beyond-stream] warm up failed:', err?.message || err);
  }
}

async function queryClaudeSDKStreaming(command, options = {}, ws) {
  const { sessionId, clientRunId } = options;
  // Everything the chat says goes to the hub, and from there to every window.
  const hub = hubFor(sessionId, clientRunId);
  hub.attach(ws, { userId: ws?.userId ?? null, username: ws?.username ?? null });

  try {
    // If we have an existing streaming entry for this chat, push the new user
    // message to its iterable and await the next `result` event. Otherwise
    // spawn the long-running process that later turns of the chat will reuse.
    const existing = findBeyondEntry(sessionId, clientRunId);
    if (existing) {
      return await runTurnOnBeyondStream(existing, command, options, hub);
    }
    return await startNewBeyondStream(command, options, hub);
  } catch (err) {
    console.error('[beyond-stream] turn failed to start:', err);
    markIdle(sessionId);
    hub.send(createNormalizedMessage({
      kind: 'error',
      content: err?.message || 'Zprávu se nepodařilo zpracovat',
      sessionId: hub.getSessionId(),
      clientRunId,
      provider: 'claude',
    }));
    return undefined;
  }
}

/**
 * Build the user-message payload that the SDK's streaming iterator consumes.
 * Also handles image attachments by writing them to a temp dir under the cwd
 * (legacy behavior); the resulting `tempImagePaths` are stashed on the entry
 * for later cleanup when the session ends.
 */
async function buildBeyondUserMessage(command, options, entry) {
  const imageResult = await handleImages(command, options.images, options.cwd);
  if (imageResult.tempImagePaths?.length) {
    entry.tempImagePaths.push(...imageResult.tempImagePaths);
  }
  if (imageResult.tempDir) {
    entry.tempDir = imageResult.tempDir;
  }
  return {
    type: 'user',
    message: {
      role: 'user',
      content: imageResult.modifiedCommand || command,
    },
  };
}

/**
 * Every message says which model the person has picked. The live process was
 * started with one, so a different pick has to be switched before the turn.
 */
async function applyTurnModel(entry, model) {
  if (!model || model === entry.model) return;
  if (typeof entry.queryInstance?.setModel !== 'function') return;
  try {
    await entry.queryInstance.setModel(model);
    entry.model = model;
  } catch (err) {
    // The turn still runs, only with the previous model.
    console.warn('[beyond-stream] model switch failed:', err?.message || err);
  }
}

/** Show the prompt in every window of the chat, and remember it is being answered. */
function announcePrompt(entry, command, options, hub, fresh) {
  if (!hub?.isChatHub) return;
  hub.prompt({ mid: options.clientMessageId, text: command, display: options.displayText, clientRunId: options.clientRunId, fresh });
  if (entry.sdkSessionId) markRunning(entry.sdkSessionId);
  entry.stopped = false;
  entry.prompted = true;
  // A process that slept may look stuck to the stall timer.
  entry.lastMessageAt = Date.now();
}

/**
 * What the person allows can change while the process lives (or since it was
 * warmed up), and what they took back must stop applying with the next prompt.
 */
async function applyTurnPermissions(entry, options) {
  const wanted = options.toolsSettings;
  if (!wanted || !entry.sdkOptions) return;
  const allowed = entry.sdkOptions.allowedTools || [];
  entry.sdkOptions.allowedTools = [...new Set([...allowed, ...(wanted.allowedTools || [])])];
  const mode = mapCliOptionsToSDK(options).permissionMode || 'default';
  const current = entry.sdkOptions.permissionMode || 'default';
  if (mode === current) return;
  // Loosening is decided in `canUseTool`; a process started without any checks
  // would never ask it, so tightening has to reach the process itself.
  if (current === 'bypassPermissions') await entry.queryInstance.setPermissionMode(mode);
  entry.sdkOptions.permissionMode = mode;
}

/**
 * Push a single user turn onto an already-running streaming session and
 * resolve when the SDK emits the `result` event marking the end of that turn.
 */
function runTurnOnBeyondStream(entry, command, options, ws) {
  return new Promise((resolve, reject) => {
    // The hub outlives processes, so an entry always speaks through the current
    // one. Same for sessionSummary in case the chat was renamed.
    if (ws) entry.ws = ws;
    entry.historyUser = ws?.username || entry.historyUser;
    entry.lastActivity = Date.now();
    announcePrompt(entry, command, options, ws, !isBeyondEntryBusy(entry));
    if (options.sessionSummary) entry.sessionSummary = options.sessionSummary;
    // A warmed up chat learns its name and place only with the first prompt.
    if (!entry.sessionCreatedSent) entry.initialOptions = { ...entry.initialOptions, ...options };

    // Track this turn's completion. The background iteration loop will pop
    // and resolve from `pendingTurnResolves` when the next `result` arrives.
    entry.pendingTurnResolves.push(resolve);

    // If the bg loop already exited (process died), reject this turn so
    // queryClaudeSDK falls back instead of hanging the WS.
    if (entry.ended) {
      entry.pendingTurnResolves = entry.pendingTurnResolves.filter((r) => r !== resolve);
      reject(new Error('Beyond stream session ended before turn ran'));
      return;
    }

    // Push the actual message. The async builder may resolve after we set up
    // the resolver above, which is fine — order to the SDK is preserved by
    // the inputQueue, not by call order. First refresh MCP OAuth tokens so a
    // long-lived session never sends an expired bearer (BEO/Notion/etc.).
    // The person can add or drop a connector mid-chat; the session picks it up
    // on the next turn instead of needing a new chat.
    const wantNow = chatMcpAllow(options);
    if (Array.isArray(options.connectors) && wantNow.join(',') !== (entry.mcpAllow || []).join(',')) {
      entry.mcpAllow = wantNow;
      entry.mcpAuthFingerprint = null;
    }
    Promise.resolve(entry.started)
      .then(() => refreshLiveMcpIfNeeded(entry))
      .then(() => applyTurnModel(entry, options.model))
      .then(() => applyTurnPermissions(entry, options))
      .then(() => buildBeyondUserMessage(command, options, entry))
      .then((msg) => {
        if (entry.sdkSessionId) recordSdkMessage(entry.sdkSessionId, msg);
        else entry.pendingHistoryUser?.push(msg);
        if (!entry.inputQueue.push(msg)) {
          entry.pendingTurnResolves = entry.pendingTurnResolves.filter((r) => r !== resolve);
          reject(new Error('Beyond stream input queue closed mid-turn'));
        }
      })
      .catch((err) => {
        entry.pendingTurnResolves = entry.pendingTurnResolves.filter((r) => r !== resolve);
        reject(err);
      });
  });
}

/* ------------------------------------------------------------------ */
/* Beyond layer: app tools, agent memory, searchable history           */
/* ------------------------------------------------------------------ */

/**
 * Give a run the tools it has over the app itself (schedule, history, memory,
 * skill proposals) and its own notes in the system prompt. Same for chat,
 * Telegram and scheduled runs; the context says who is asking and what they
 * may do. The memory block is read once here, so it is frozen for the session
 * and the prompt prefix stays cacheable.
 */
async function attachBeyondLayer(sdkOptions, ctx = {}) {
  let jobsApi = null;
  try {
    const mod = await import('./services/beyond-scheduler.js');
    jobsApi = mod.jobsApi();
  } catch (err) {
    console.warn('[beyond] jobsApi není k dispozici:', err?.message || err);
  }
  try {
    const server = buildBeyondToolsServer({ ...ctx, jobsApi });
    sdkOptions.mcpServers = { ...(sdkOptions.mcpServers || {}), beyond: server };
  } catch (err) {
    console.warn('[beyond] nástroje agenta se nepodařilo připojit:', err?.message || err);
  }
  let block = '';
  try {
    block = memoryPromptBlock();
  } catch (err) {
    console.warn('[beyond] paměť agenta se nedá načíst:', err?.message || err);
  }
  const extra = [ctx.systemPromptAppend, block].filter(Boolean).join('\n\n');
  if (extra) {
    const base = sdkOptions.systemPrompt && typeof sdkOptions.systemPrompt === 'object'
      ? sdkOptions.systemPrompt
      : { type: 'preset', preset: 'claude_code' };
    sdkOptions.systemPrompt = { ...base, append: [base.append, extra].filter(Boolean).join('\n\n') };
  }
  // Our own tools never need a permission prompt; they are the app talking to itself.
  const allowed = Array.isArray(sdkOptions.allowedTools) ? sdkOptions.allowedTools : [];
  for (const name of BEYOND_TOOL_NAMES) if (!allowed.includes(name)) allowed.push(name);
  sdkOptions.allowedTools = allowed;
}

/** Put one SDK message into the searchable history. Never throws. */
function recordSdkMessage(sessionId, message) {
  if (!sessionId || !message) return;
  try {
    if (message.type === 'assistant' && Array.isArray(message.message?.content)) {
      for (const block of message.message.content) {
        if (block.type === 'text' && block.text?.trim()) {
          recordHistory({ sessionId, role: 'assistant', content: block.text });
        } else if (block.type === 'tool_use' && block.name) {
          const input = block.input ? JSON.stringify(block.input).slice(0, 600) : '';
          recordHistory({ sessionId, role: 'tool', content: `${block.name} ${input}`.trim(), toolName: block.name });
        }
      }
    } else if (message.type === 'user' && message.message) {
      const c = message.message.content;
      if (typeof c === 'string') recordHistory({ sessionId, role: 'user', content: c });
      else if (Array.isArray(c)) {
        for (const block of c) {
          if (block.type === 'text' && block.text?.trim()) recordHistory({ sessionId, role: 'user', content: block.text });
        }
      }
    }
  } catch (err) {
    console.warn('[beyond] historie: zápis selhal', err?.message || err);
  }
}

/**
 * Start a brand-new streaming session for a chat. Spawns claude.exe via the
 * SDK in streaming-input mode, sets up hooks/canUseTool that close over the
 * entry (so they can reach the latest ws on every turn), and runs the SDK
 * message-iteration loop in the background until the iterator is closed.
 *
 * Returns a promise that resolves when the FIRST turn finishes (so the WS
 * `claude-command` handler unblocks at the same point as in legacy mode).
 */
async function startNewBeyondStream(command, options, ws) {
  const tempKey = `temp:${++beyondTempKeyCounter}:${Date.now()}`;
  let markStarted;

  const entry = {
    chatKey: options.sessionId || (options.clientRunId ? `run:${options.clientRunId}` : tempKey),
    inputQueue: createBeyondMessageQueue(),
    queryInstance: null,
    sdkSessionId: options.sessionId || null,
    sessionCreatedSent: Boolean(options.sessionId), // suppress dup `session_created` on resume
    sessionSummary: options.sessionSummary,
    ws,
    initialOptions: options,
    ended: false,
    lastActivity: Date.now(),
    tempImagePaths: [],
    tempDir: null,
    pendingTurnResolves: [],
    sdkOptions: null,
    iterationDone: null,
    // A second message sent while the process is starting waits for the first.
    started: new Promise((resolve) => { markStarted = resolve; }),
  };
  beyondStreamSessions.set(entry.chatKey, entry);
  if (command !== null) announcePrompt(entry, command, options, ws, true);
  try {
    return await spawnBeyondStream(entry, command, options, ws, tempKey, markStarted);
  } catch (err) {
    // Left in the registry, a chat that never started would swallow every later message.
    entry.ended = true;
    entry.inputQueue.end();
    if (entry.stallTimer) clearInterval(entry.stallTimer);
    forgetBeyondEntry(entry);
    markStarted();
    throw err;
  }
}

/** Only if the chat has not moved on to a newer process in the meantime. */
function forgetBeyondEntry(entry) {
  if (beyondStreamSessions.get(entry.chatKey) === entry) beyondStreamSessions.delete(entry.chatKey);
  if (entry.sdkSessionId && getSession(entry.sdkSessionId)?.beyond === entry) removeSession(entry.sdkSessionId);
}

async function spawnBeyondStream(entry, command, options, ws, tempKey, markStarted) {

  // Build sdkOptions. Hooks + canUseTool close over `entry` so they always
  // read the latest ws / sdkSessionId on each invocation.
  const sdkOptions = mapCliOptionsToSDK(options);
  entry.sdkOptions = sdkOptions;
  entry.model = sdkOptions.model;

  // MCP config + strict mode (same as one-shot path). A chat carries the list
  // of connectors it wants; the rest never reach the model, because their tool
  // schemas would be re-sent with every turn.
  entry.mcpAllow = startingMcpAllow(options, entry.chatKey);
  // They are connected right after the spawn (see connectStartingMcp).
  const mcpServers = pickMcpServers(await loadMcpConfig(options.cwd), entry.mcpAllow);
  // Remember what we injected so later turns only reconnect when a token was
  // refreshed / a connector re-authorized (see refreshLiveMcpIfNeeded).
  entry.mcpAuthFingerprint = mcpAuthFingerprint(mcpServers || {});
  if (process.env.BEYOND_STRICT_MCP !== '0') {
    sdkOptions.strictMcpConfig = true;
  }
  await attachBeyondLayer(sdkOptions, {
    source: 'chat',
    actor: ws?.username || (ws?.userId != null ? String(ws.userId) : 'chat'),
    label: options.sessionSummary || null,
    // The run can fetch a connector's tools itself, when it has a reason to.
    connectors: {
      list: () => listConnectorNames(),
      enable: (name) => enableConnectorForRun(entry, name),
      active: () => entry.mcpAllow || [],
    },
  });
  entry.historyUser = ws?.username || null;
  entry.pendingHistoryUser = [];

  sdkOptions.hooks = {
    Notification: [{
      matcher: '',
      hooks: [async (input) => {
        const message = typeof input?.message === 'string' ? input.message : 'Claude requires your attention.';
        notifyUserIfEnabled({
          userId: entry.ws?.userId || null,
          writer: entry.ws,
          event: createNotificationEvent({
            provider: 'claude',
            sessionId: entry.sdkSessionId,
            kind: 'action_required',
            code: 'agent.notification',
            meta: { message, sessionName: entry.sessionSummary },
            severity: 'warning',
            requiresUserAction: true,
            dedupeKey: `claude:hook:notification:${entry.sdkSessionId || 'none'}:${message}`,
          }),
        });
        return {};
      }],
    }],
  };

  sdkOptions.canUseTool = async (toolName, input, context) => {
    const requiresInteraction = TOOLS_REQUIRING_INTERACTION.has(toolName);
    if (!requiresInteraction) {
      if (sdkOptions.permissionMode === 'bypassPermissions') {
        return { behavior: 'allow', updatedInput: input };
      }
      const isDisallowed = (sdkOptions.disallowedTools || []).some((e) =>
        matchesToolPermission(e, toolName, input),
      );
      if (isDisallowed) return { behavior: 'deny', message: 'Tool disallowed by settings' };
      const isAllowed = (sdkOptions.allowedTools || []).some((e) =>
        matchesToolPermission(e, toolName, input),
      );
      if (isAllowed) return { behavior: 'allow', updatedInput: input };
    }
    const requestId = createRequestId();
    entry.ws?.send(createNormalizedMessage({
      kind: 'permission_request',
      requestId,
      toolName,
      input,
      sessionId: entry.sdkSessionId,
      provider: 'claude',
    }));
    const decision = await waitForToolApproval(requestId, {
      timeoutMs: requiresInteraction ? 0 : BEYOND_APPROVAL_TIMEOUT_MS,
      signal: context?.signal,
      // Lets a browser that comes back later ask for this prompt again; the
      // original permission_request may have gone to a socket that was dead.
      metadata: { _sessionId: entry.sdkSessionId, _toolName: toolName, _input: input, _receivedAt: new Date() },
      onCancel: (reason) => {
        entry.ws?.send(createNormalizedMessage({
          kind: 'permission_cancelled',
          requestId,
          reason,
          sessionId: entry.sdkSessionId,
          provider: 'claude',
        }));
      },
    });
    entry.lastMessageAt = Date.now();
    // Answered in one window: the question goes away in the others too.
    if (decision && !decision.cancelled) {
      entry.ws?.send(createNormalizedMessage({
        kind: 'permission_cancelled',
        requestId,
        reason: 'answered',
        sessionId: entry.sdkSessionId,
        provider: 'claude',
      }));
    }
    if (!decision) return { behavior: 'deny', message: 'Permission request timed out' };
    if (decision.cancelled) return { behavior: 'deny', message: 'Permission request cancelled' };
    if (decision.allow) {
      if (decision.rememberEntry && typeof decision.rememberEntry === 'string') {
        if (!sdkOptions.allowedTools.includes(decision.rememberEntry)) {
          sdkOptions.allowedTools.push(decision.rememberEntry);
        }
        if (Array.isArray(sdkOptions.disallowedTools)) {
          sdkOptions.disallowedTools = sdkOptions.disallowedTools.filter((e) => e !== decision.rememberEntry);
        }
      }
      return { behavior: 'allow', updatedInput: decision.updatedInput ?? input };
    }
    return { behavior: 'deny', message: decision.message ?? 'User denied tool use' };
  };

  const firstUserMsg = command === null ? null : await buildBeyondUserMessage(command, options, entry);
  if (firstUserMsg) entry.pendingHistoryUser.push(firstUserMsg);

  // Spawn the SDK in streaming-input mode by passing the iterable as prompt.
  const prevStreamTimeout = process.env.CLAUDE_CODE_STREAM_CLOSE_TIMEOUT;
  process.env.CLAUDE_CODE_STREAM_CLOSE_TIMEOUT = '300000';
  try {
    entry.queryInstance = query({ prompt: entry.inputQueue, options: sdkOptions });
  } catch (err) {
    console.warn('[beyond-stream] query() init failed, retrying without hooks:', err?.message || err);
    delete sdkOptions.hooks;
    entry.queryInstance = query({ prompt: entry.inputQueue, options: sdkOptions });
  } finally {
    if (prevStreamTimeout !== undefined) {
      process.env.CLAUDE_CODE_STREAM_CLOSE_TIMEOUT = prevStreamTimeout;
    } else {
      delete process.env.CLAUDE_CODE_STREAM_CLOSE_TIMEOUT;
    }
  }

  // Register in activeSessions so existing abort code (`abort-session` WS
  // message → abortClaudeSDKSession) still finds it.
  if (entry.sdkSessionId) {
    addSession(entry.sdkSessionId, entry.queryInstance, entry.tempImagePaths, entry.tempDir, ws, entry);
  }

  // The first turn's promise — resolves when SDK emits the first `result`.
  const firstTurnPromise = command === null ? undefined : new Promise((resolve) => {
    // Before anything a second window may have queued in the meantime.
    entry.pendingTurnResolves.unshift(resolve);
  });

  // A turn that stays silent for too long is over, whatever the process
  // thinks: tell the person, resolve the turn, and end this entry so the next
  // message starts a fresh process instead of queueing behind a stuck one.
  entry.lastMessageAt = Date.now();
  entry.stallTimer = setInterval(() => {
    if (entry.ended || entry.pendingTurnResolves.length === 0 || isWaitingForPerson(entry)) return;
    if (Date.now() - entry.lastMessageAt < BEYOND_TURN_STALL_MS) return;
    console.warn('[beyond-stream] turn stalled, ending session:', entry.sdkSessionId || entry.chatKey);
    try {
      entry.ws?.send(createNormalizedMessage({
        kind: 'error',
        content: `Model ${Math.round(BEYOND_TURN_STALL_MS / 60000)} minut nic neposlal, odpověď ukončuji. Pošli zprávu znovu.`,
        sessionId: entry.sdkSessionId,
        provider: 'claude',
      }));
    } catch { /* ws gone */ }
    const pending = entry.pendingTurnResolves.splice(0);
    pending.forEach((res) => res(undefined));
    try { entry.inputQueue.end(); } catch { /* already ended */ }
    entry.queryInstance?.interrupt?.().catch?.(() => {});
    // A process that ignores even that would hang on the box for ever.
    setTimeout(() => { if (!entry.ended) entry.queryInstance?.close?.(); }, 10_000).unref();
  }, 15_000);
  if (typeof entry.stallTimer.unref === 'function') entry.stallTimer.unref();

  // The first message waits for the connectors, so its turn already has them.
  void connectStartingMcp(entry, mcpServers).then(() => {
    if (firstUserMsg) entry.inputQueue.push(firstUserMsg);
    markStarted();
  });

  // Background iteration loop — runs for the lifetime of the chat session.
  entry.iterationDone = (async () => {
    console.log('[beyond-stream] starting iteration for session:', entry.sdkSessionId || tempKey);
    try {
      for await (const message of entry.queryInstance) {
        await handleBeyondStreamMessage(entry, message);
      }
    } catch (err) {
      console.error('[beyond-stream] iteration error:', err);
      try {
        entry.ws?.send(createNormalizedMessage({
          kind: 'error',
          content: /exited with code|terminated by signal/i.test(err?.message || '') ? CLAUDE_DIED_TEXT : err?.message || CLAUDE_DIED_TEXT,
          sessionId: entry.sdkSessionId,
          provider: 'claude',
        }));
      } catch { /* ws may be gone */ }
      // Reject any pending turn so the caller doesn't hang.
      const pending = entry.pendingTurnResolves.splice(0);
      const turnErr = err instanceof Error ? err : new Error(String(err));
      pending.forEach((res) => res(undefined)); // resolve undefined so WS handler unblocks
      void turnErr;
    } finally {
      // The process went away with a prompt still open and said nothing.
      const cutOff = !entry.ended && !entry.stopped && entry.pendingTurnResolves.length > 0;
      entry.ended = true;
      if (entry.stallTimer) { clearInterval(entry.stallTimer); entry.stallTimer = null; }
      forgetBeyondEntry(entry);
      rememberEndedChatMcp(entry);
      markIdle(entry.sdkSessionId);
      if (cutOff) {
        entry.ws?.send(createNormalizedMessage({
          kind: 'error',
          content: CLAUDE_DIED_TEXT,
          sessionId: entry.sdkSessionId,
          provider: 'claude',
        }));
      }
      entry.pendingTurnResolves.splice(0).forEach((res) => res(undefined));
      await cleanupTempFiles(entry.tempImagePaths, entry.tempDir);
      console.log('[beyond-stream] iteration ended for session:', entry.sdkSessionId || tempKey);
    }
  })();

  return firstTurnPromise;
}

const CLAUDE_DIED_TEXT = 'Claude na serveru skončil uprostřed odpovědi. Pošli zprávu znovu.';

/** What to tell the person when the model side failed, in their words. */
const SDK_ERROR_TEXT = {
  rate_limit: 'Účet Claude na stroji narazil na limit (rate limit). Zkus to za chvíli.',
  billing_error: 'Účet Claude hlásí problém s platbou nebo vyčerpaný limit.',
  authentication_failed: 'Přihlášení Claude na stroji vypršelo, je potřeba se znovu přihlásit (claude login).',
  oauth_org_not_allowed: 'Účet Claude na stroji nemá k tomuto modelu přístup.',
  server_error: 'Server Anthropic vrátil chybu. Pošli zprávu znovu.',
  max_output_tokens: 'Odpověď byla delší než povolený výstup, zkus ji rozdělit.',
  invalid_request: 'Server Anthropic požadavek odmítl (invalid request).',
  unknown: 'Model neodpověděl, důvod neznámý. Pošli zprávu znovu.',
};

/**
 * The messages that mean "nothing is coming, and here is why", turned into
 * something the person sees instead of a spinner that ends in silence:
 * a retry the CLI is doing on its own, an assistant turn that failed at
 * the API, or a result that carries an error (a spent session limit).
 * Returns the normalized messages to send, possibly none.
 */
function explainSdkTrouble(message, sessionId) {
  if (message.type === 'system' && message.subtype === 'api_retry') {
    const secs = Math.max(1, Math.round((message.retry_delay_ms || 0) / 1000));
    const what = message.error_status ? `API vrátila ${message.error_status}` : 'spojení k API selhalo';
    return [createNormalizedMessage({
      kind: 'status',
      text: 'api_retry',
      content: `${what}, pokus ${message.attempt} z ${message.max_retries}, znovu za ${secs} s`,
      sessionId,
      provider: 'claude',
    })];
  }
  if (message.type === 'assistant' && message.error) {
    return [createNormalizedMessage({
      kind: 'error',
      content: SDK_ERROR_TEXT[message.error] || `${SDK_ERROR_TEXT.unknown} (${message.error})`,
      sessionId,
      provider: 'claude',
    })];
  }
  if (message.type === 'result' && message.is_error) {
    const detail = Array.isArray(message.errors) && message.errors.length
      ? message.errors.join('; ')
      : typeof message.result === 'string' ? message.result : message.subtype || 'chyba';
    return [createNormalizedMessage({
      kind: 'error',
      content: detail,
      sessionId,
      provider: 'claude',
    })];
  }
  return [];
}

/**
 * Handle one SDK message in the background iteration loop of a streaming
 * session. Mirrors the message handling that the legacy one-shot path does
 * inside its `for await` loop, but with the extra plumbing for resolving
 * per-turn promises when `result` arrives.
 */
async function handleBeyondStreamMessage(entry, message) {
  // Capture SDK-assigned session UUID on first sight; emit session_created.
  if (message.session_id && !entry.sdkSessionId) {
    entry.sdkSessionId = message.session_id;
    // Re-key the registry under the SDK UUID (was a temp key).
    const newKey = entry.sdkSessionId;
    if (newKey !== entry.chatKey) {
      beyondStreamSessions.delete(entry.chatKey);
      entry.chatKey = newKey;
      beyondStreamSessions.set(newKey, entry);
    }
    addSession(entry.sdkSessionId, entry.queryInstance, entry.tempImagePaths, entry.tempDir, entry.ws, entry);
    if (entry.ws?.setSessionId && typeof entry.ws.setSessionId === 'function') {
      entry.ws.setSessionId(entry.sdkSessionId);
    }
  }
  // Not before the prompt: a warmed up process nobody wrote to is not a chat.
  if (entry.sdkSessionId && entry.prompted) {
    if (isBeyondEntryBusy(entry)) markRunning(entry.sdkSessionId);
    if (!entry.sessionCreatedSent) {
      entry.sessionCreatedSent = true;
      const { chatSlug, chatTitle } = entry.initialOptions || {};
      // The chat exists from now on, even if the person has already left.
      if (chatSlug) {
        import('./services/beyond-sessions-store.js')
          .then(({ mergeSessionIndex }) => mergeSessionIndex(chatSlug, {
            sessions: [{ uuid: entry.sdkSessionId, title: String(chatTitle || 'Nový chat').slice(0, 80), lastUsedAt: Date.now() }],
          }))
          .catch((err) => console.warn('[beyond-stream] chat index write failed:', err?.message || err));
      }
      entry.ws?.send(createNormalizedMessage({
        kind: 'session_created',
        newSessionId: entry.sdkSessionId,
        sessionId: entry.sdkSessionId,
        clientRunId: entry.initialOptions?.clientRunId,
        provider: 'claude',
      }));
    }
  }
  if (entry.sdkSessionId && entry.prompted && !entry.historyTouched) {
    entry.historyTouched = true;
    try {
      touchHistorySession({ id: entry.sdkSessionId, source: 'chat', label: entry.sessionSummary || null, user: entry.historyUser });
    } catch { /* derived data, never fatal */ }
    for (const m of entry.pendingHistoryUser?.splice(0) || []) recordSdkMessage(entry.sdkSessionId, m);
  }
  if (message.type === 'assistant') recordSdkMessage(entry.sdkSessionId, message);

  entry.lastMessageAt = Date.now();
  if (message.type === 'system' && message.subtype === 'task_started' && !message.skip_transcript) {
    (entry.runningTasks ||= new Set()).add(message.task_id);
  } else if (message.type === 'system' && message.subtype === 'task_notification') {
    entry.runningTasks?.delete(message.task_id);
  } else if (message.type === 'system' && message.subtype === 'session_state_changed' && message.state === 'idle') {
    // The SDK's own word that the turn and its background agents are over.
    entry.runningTasks?.clear();
    entry.midTurn = false;
    if (entry.backgroundOpen && !isBeyondEntryBusy(entry)) {
      entry.backgroundOpen = false;
      markIdle(entry.sdkSessionId);
      entry.ws?.send(createNormalizedMessage({ kind: 'complete', exitCode: 0, sessionId: entry.sdkSessionId, provider: 'claude' }));
    }
  }
  if (message.type === 'assistant' || message.type === 'stream_event') entry.midTurn = true;

  // Normalize + forward to client.
  for (const msg of [...normalizeForBrowser(message, entry.sdkSessionId), ...(entry.stopped ? [] : explainSdkTrouble(message, entry.sdkSessionId))]) {
    if (msg.kind === 'stream_delta') {
      entry.partialText = (entry.partialText || '') + (msg.content || '');
    } else if (msg.kind === 'text' && msg.role !== 'user') {
      entry.partialText = '';
    } else if (msg.kind === 'tool_use') {
      entry.partialText = '';
      entry.activityTool = { name: msg.toolName, input: msg.toolInput };
    } else if (msg.kind === 'tool_result') {
      entry.activityTool = null;
    }
    try {
      entry.ws?.send(msg);
    } catch { /* ws gone */ }
  }

  // On turn end: live context usage + resolve the oldest pending turn.
  if (message.type === 'result') {
    entry.midTurn = false;
    entry.partialText = '';
    entry.activityTool = null;
    recordUsage(message, { source: 'chat', label: entry.sessionSummary || null, actor: entry.historyUser || null, sessionId: entry.sdkSessionId });
    let liveCtx = null;
    try {
      if (typeof entry.queryInstance?.getContextUsage === 'function') {
        const usage = await entry.queryInstance.getContextUsage();
        if (usage && typeof usage.totalTokens === 'number') {
          liveCtx = {
            used: usage.totalTokens,
            // Pin the displayed total to our Beyond budget rather than the
            // model's raw maxTokens — the UI chip needs the same denominator
            // as autoCompactThreshold so the percentage is meaningful.
            total: tokenBudgetTotal(),
            autoCompactThreshold: autoCompactThreshold(),
            isAutoCompactEnabled: Boolean(usage.isAutoCompactEnabled),
          };
        }
      }
    } catch (e) {
      console.warn('[beyond-stream] getContextUsage failed:', e?.message || e);
    }
    const payload = liveCtx || extractTokenBudget(message);
    if (payload) {
      entry.ws?.send(createNormalizedMessage({
        kind: 'status',
        text: 'token_budget',
        tokenBudget: payload,
        sessionId: entry.sdkSessionId,
        provider: 'claude',
      }));
    }
    // Tell the SDK to flush before we return — `complete` is sent so the UI
    // can stop the spinner exactly like in one-shot mode.
    entry.ws?.send(createNormalizedMessage({
      kind: 'complete',
      exitCode: 0,
      isNewSession: false,
      // Still working in the background: the answer is not over for the person.
      backgroundTasks: entry.runningTasks?.size || 0,
      sessionId: entry.sdkSessionId,
      provider: 'claude',
    }));
    notifyRunStopped({
      userId: entry.ws?.userId || null,
      provider: 'claude',
      sessionId: entry.sdkSessionId,
      sessionName: entry.sessionSummary,
      stopReason: 'completed',
    });
    // Resolve the oldest pending turn — the corresponding WS handler can return.
    const resolver = entry.pendingTurnResolves.shift();
    if (resolver) resolver();
    entry.backgroundOpen = isBeyondEntryBusy(entry);
    if (!entry.backgroundOpen) markIdle(entry.sdkSessionId);
  }
}

/**
 * Legacy one-shot mode: each call spawns its own claude.exe, iterates to
 * completion, and cleans up. Kept as fallback under `BEYOND_STREAMING_INPUT=0`.
 */
async function queryClaudeSDKOneShot(command, options = {}, ws) {
  const { sessionId, sessionSummary } = options;
  let capturedSessionId = sessionId;
  let sessionCreatedSent = false;
  let tempImagePaths = [];
  let tempDir = null;

  const emitNotification = (event) => {
    notifyUserIfEnabled({
      userId: ws?.userId || null,
      writer: ws,
      event
    });
  };

  try {
    // Map CLI options to SDK format
    const sdkOptions = mapCliOptionsToSDK(options);

    // Load MCP configuration
    const mcpServers = await loadMcpConfig(options.cwd);
    if (mcpServers) {
      sdkOptions.mcpServers = mcpServers;
    }

    // Without `strictMcpConfig`, the SDK auto-loads every MCP server the user
    // has ever connected via claude.ai (Gmail, Drive, Notion, Supabase, Vercel,
    // Tally, Miro, Wix, Todoist, n8n MCP, …). Each one dumps a multi-KB tool
    // schema + instructions into the system prompt → tens of thousands of
    // tokens **every turn**, which Vlast hits as "session limit reached after
    // a few messages". With strict mode on, only the servers we explicitly
    // pass via `mcpServers` above (per-project user + .mcp.json) are loaded.
    // Opt out with `BEYOND_STRICT_MCP=0` if you ever need the full set back.
    if (process.env.BEYOND_STRICT_MCP !== '0') {
      sdkOptions.strictMcpConfig = true;
    }

    // Handle images - save to temp files and modify prompt
    const imageResult = await handleImages(command, options.images, options.cwd);
    const finalCommand = imageResult.modifiedCommand;
    tempImagePaths = imageResult.tempImagePaths;
    tempDir = imageResult.tempDir;

    sdkOptions.hooks = {
      Notification: [{
        matcher: '',
        hooks: [async (input) => {
          const message = typeof input?.message === 'string' ? input.message : 'Claude requires your attention.';
          emitNotification(createNotificationEvent({
            provider: 'claude',
            sessionId: capturedSessionId || sessionId || null,
            kind: 'action_required',
            code: 'agent.notification',
            meta: { message, sessionName: sessionSummary },
            severity: 'warning',
            requiresUserAction: true,
            dedupeKey: `claude:hook:notification:${capturedSessionId || sessionId || 'none'}:${message}`
          }));
          return {};
        }]
      }]
    };

    // Caveat: in 'auto' and 'bypassPermissions' modes the SDK resolves approval
    // at the permission-mode step and skips this callback, so interactive tools
    // (AskUserQuestion, ExitPlanMode) won't reach the UI — the classifier/bypass
    // auto-approves them and the model acts on a generated answer. Move these
    // tools to a PreToolUse hook (runs before the mode check) if we need them
    // to work in those modes.
    sdkOptions.canUseTool = async (toolName, input, context) => {
      const requiresInteraction = TOOLS_REQUIRING_INTERACTION.has(toolName);

      if (!requiresInteraction) {
        if (sdkOptions.permissionMode === 'bypassPermissions') {
          return { behavior: 'allow', updatedInput: input };
        }

        const isDisallowed = (sdkOptions.disallowedTools || []).some(entry =>
          matchesToolPermission(entry, toolName, input)
        );
        if (isDisallowed) {
          return { behavior: 'deny', message: 'Tool disallowed by settings' };
        }

        const isAllowed = (sdkOptions.allowedTools || []).some(entry =>
          matchesToolPermission(entry, toolName, input)
        );
        if (isAllowed) {
          return { behavior: 'allow', updatedInput: input };
        }
      }

      const requestId = createRequestId();
      ws.send(createNormalizedMessage({ kind: 'permission_request', requestId, toolName, input, sessionId: capturedSessionId || sessionId || null, provider: 'claude' }));
      emitNotification(createNotificationEvent({
        provider: 'claude',
        sessionId: capturedSessionId || sessionId || null,
        kind: 'action_required',
        code: 'permission.required',
        meta: { toolName, sessionName: sessionSummary },
        severity: 'warning',
        requiresUserAction: true,
        dedupeKey: `claude:permission:${capturedSessionId || sessionId || 'none'}:${requestId}`
      }));

      const decision = await waitForToolApproval(requestId, {
        timeoutMs: requiresInteraction ? 0 : undefined,
        signal: context?.signal,
        metadata: {
          _sessionId: capturedSessionId || sessionId || null,
          _toolName: toolName,
          _input: input,
          _receivedAt: new Date(),
        },
        onCancel: (reason) => {
          ws.send(createNormalizedMessage({ kind: 'permission_cancelled', requestId, reason, sessionId: capturedSessionId || sessionId || null, provider: 'claude' }));
        }
      });
      if (!decision) {
        return { behavior: 'deny', message: 'Permission request timed out' };
      }

      if (decision.cancelled) {
        return { behavior: 'deny', message: 'Permission request cancelled' };
      }

      if (decision.allow) {
        if (decision.rememberEntry && typeof decision.rememberEntry === 'string') {
          if (!sdkOptions.allowedTools.includes(decision.rememberEntry)) {
            sdkOptions.allowedTools.push(decision.rememberEntry);
          }
          if (Array.isArray(sdkOptions.disallowedTools)) {
            sdkOptions.disallowedTools = sdkOptions.disallowedTools.filter(entry => entry !== decision.rememberEntry);
          }
        }
        return { behavior: 'allow', updatedInput: decision.updatedInput ?? input };
      }

      return { behavior: 'deny', message: decision.message ?? 'User denied tool use' };
    };

    // Set stream-close timeout for interactive tools (Query constructor reads it synchronously). Claude Agent SDK has a default of 5s and this overrides it
    const prevStreamTimeout = process.env.CLAUDE_CODE_STREAM_CLOSE_TIMEOUT;
    process.env.CLAUDE_CODE_STREAM_CLOSE_TIMEOUT = '300000';

    let queryInstance;
    try {
      queryInstance = query({
        prompt: finalCommand,
        options: sdkOptions
      });
    } catch (hookError) {
      // Older/newer SDK versions may not accept hook shapes yet.
      // Keep notification behavior operational via runtime events even if hook registration fails.
      console.warn('Failed to initialize Claude query with hooks, retrying without hooks:', hookError?.message || hookError);
      delete sdkOptions.hooks;
      queryInstance = query({
        prompt: finalCommand,
        options: sdkOptions
      });
    }

    // Restore immediately — Query constructor already captured the value
    if (prevStreamTimeout !== undefined) {
      process.env.CLAUDE_CODE_STREAM_CLOSE_TIMEOUT = prevStreamTimeout;
    } else {
      delete process.env.CLAUDE_CODE_STREAM_CLOSE_TIMEOUT;
    }

    // Track the query instance for abort capability
    if (capturedSessionId) {
      addSession(capturedSessionId, queryInstance, tempImagePaths, tempDir, ws);
    }

    // Process streaming messages
    console.log('Starting async generator loop for session:', capturedSessionId || 'NEW');
    for await (const message of queryInstance) {
      // Capture session ID from first message
      if (message.session_id && !capturedSessionId) {

        capturedSessionId = message.session_id;
        addSession(capturedSessionId, queryInstance, tempImagePaths, tempDir, ws);

        // Set session ID on writer
        if (ws.setSessionId && typeof ws.setSessionId === 'function') {
          ws.setSessionId(capturedSessionId);
        }

        // Send session-created event only once for new sessions
        if (!sessionId && !sessionCreatedSent) {
          sessionCreatedSent = true;
          ws.send(createNormalizedMessage({ kind: 'session_created', newSessionId: capturedSessionId, sessionId: capturedSessionId, provider: 'claude' }));
        }
      } else {
        // session_id already captured
      }

      // Transform and normalize message via adapter
      const sid = capturedSessionId || sessionId || null;
      for (const msg of [...normalizeForBrowser(message, sid), ...explainSdkTrouble(message, sid)]) {
        ws.send(msg);
      }

      // After each turn finishes, ask the SDK for live context size — this is
      // what auto-compact actually thresholds against, not the cumulative
      // input+output sum from result.modelUsage (which double-counts every
      // resumed turn). Falls back to extractTokenBudget if the SDK doesn't
      // expose getContextUsage (older versions, non-streaming mode, etc).
      if (message.type === 'result') {
        recordUsage(message, { source: 'chat', label: sessionSummary || null, actor: ws?.username || null, sessionId: sid });
        let liveCtx = null;
        try {
          if (typeof queryInstance?.getContextUsage === 'function') {
            const usage = await queryInstance.getContextUsage();
            if (usage && typeof usage.totalTokens === 'number') {
              liveCtx = {
                used: usage.totalTokens,
                total: tokenBudgetTotal(),
                autoCompactThreshold: autoCompactThreshold(),
                isAutoCompactEnabled: Boolean(usage.isAutoCompactEnabled),
              };
            }
          }
        } catch (e) {
          console.warn('[claude-sdk] getContextUsage failed, falling back to result.modelUsage', e?.message || e);
        }
        const payload = liveCtx || extractTokenBudget(message);
        if (payload) {
          ws.send(createNormalizedMessage({
            kind: 'status',
            text: 'token_budget',
            tokenBudget: payload,
            sessionId: capturedSessionId || sessionId || null,
            provider: 'claude',
          }));
        }
      }
    }

    // Clean up session on completion
    if (capturedSessionId) {
      removeSession(capturedSessionId);
    }

    // Clean up temporary image files
    await cleanupTempFiles(tempImagePaths, tempDir);

    // Send completion event
    ws.send(createNormalizedMessage({ kind: 'complete', exitCode: 0, isNewSession: !sessionId && !!command, sessionId: capturedSessionId, provider: 'claude' }));
    notifyRunStopped({
      userId: ws?.userId || null,
      provider: 'claude',
      sessionId: capturedSessionId || sessionId || null,
      sessionName: sessionSummary,
      stopReason: 'completed'
    });
    // Complete

  } catch (error) {
    console.error('SDK query error:', error);

    // Clean up session on error
    if (capturedSessionId) {
      removeSession(capturedSessionId);
    }

    // Clean up temporary image files on error
    await cleanupTempFiles(tempImagePaths, tempDir);

    // Auto-fallback: some session transcripts (e.g. those with queue-operation
    // entries at the head, written by interactive `claude` runs) cause the SDK
    // to throw `No conversation found with session ID: <uuid>` on resume even
    // though the file is intact and resumable via direct CLI. Retry once
    // without `resume`, so the user's prompt at least lands in a fresh session
    // instead of dead-ending with an error.
    const isResumeLookupFailure =
      sessionId &&
      !options._beyondFallbackTried &&
      typeof error?.message === 'string' &&
      /No conversation found with session ID:/i.test(error.message);
    if (isResumeLookupFailure) {
      console.warn(`[claude-sdk] resume failed for ${sessionId} — retrying as a fresh session`);
      ws.send(createNormalizedMessage({
        kind: 'status',
        text: 'session_lookup_failed_fallback',
        sessionId,
        provider: 'claude',
      }));
      const retryOptions = { ...options, _beyondFallbackTried: true };
      delete retryOptions.sessionId;
      // queueing on next tick so error-cleanup state above settles first
      await new Promise((resolve) => setImmediate(resolve));
      // Stay in the one-shot path for the retry — we're already inside it
      // and avoid re-dispatching back through the streaming router.
      return queryClaudeSDKOneShot(command, retryOptions, ws);
    }

    // Check if Claude CLI is installed for a clearer error message
    const installed = await providerAuthService.isProviderInstalled('claude');
    const errorContent = !installed
      ? 'Claude Code is not installed. Please install it first: https://docs.anthropic.com/en/docs/claude-code'
      : error.message;

    // Send error to WebSocket
    ws.send(createNormalizedMessage({ kind: 'error', content: errorContent, sessionId: capturedSessionId || sessionId || null, provider: 'claude' }));
    notifyRunFailed({
      userId: ws?.userId || null,
      provider: 'claude',
      sessionId: capturedSessionId || sessionId || null,
      sessionName: sessionSummary,
      error
    });
  }
}

/** The CLI confirms a stop with a `result`. If it stays silent, the turn is
 *  closed here, so no window keeps waiting for it. */
function settleStoppedTurn(entry) {
  const stoppedAt = Date.now();
  const timer = setTimeout(() => {
    if (entry.ended || !entry.stopped || entry.lastMessageAt > stoppedAt) return;
    entry.pendingTurnResolves.splice(0).forEach((res) => res(undefined));
    markIdle(entry.sdkSessionId);
    entry.ws?.send(createNormalizedMessage({
      kind: 'complete',
      exitCode: 0,
      aborted: true,
      sessionId: entry.sdkSessionId,
      provider: 'claude',
    }));
  }, 3000);
  if (typeof timer.unref === 'function') timer.unref();
}

/**
 * Aborts an active SDK session
 * @param {string} sessionId - Session identifier
 * @returns {boolean} True if session was aborted, false if not found
 */
async function abortClaudeSDKSession(sessionId) {
  const session = getSession(sessionId);

  if (!session) {
    console.log(`Session ${sessionId} not found`);
    return false;
  }

  try {
    console.log(`Aborting SDK session: ${sessionId}`);

    // Stopped by the person: nothing should keep showing as running.
    for (const entry of beyondStreamSessions.values()) {
      if (entry.sdkSessionId !== sessionId) continue;
      entry.runningTasks?.clear();
      entry.midTurn = false;
      entry.stopped = true;
      settleStoppedTurn(entry);
    }

    // Call interrupt() on the query instance
    await session.instance.interrupt();

    // Update session status
    session.status = 'aborted';

    // Clean up temporary image files
    await cleanupTempFiles(session.tempImagePaths, session.tempDir);

    // A Beyond process lives on for the next message, which must be stoppable too.
    if (session.beyond) session.status = 'active';
    else removeSession(sessionId);

    return true;
  } catch (error) {
    console.error(`Error aborting session ${sessionId}:`, error);
    return false;
  }
}

/**
 * Switch the model of a live SDK session in place. The Beyond chat reuses one
 * long-running claude.exe per session, so a model picked mid-thread would
 * otherwise only take effect on the next fresh process; `query.setModel` lets
 * the running session swap models without losing context.
 * @param {string} sessionId - Session identifier
 * @param {string} model - SDK model id (e.g. 'opus', 'sonnet', 'haiku')
 * @returns {Promise<boolean>} True if applied to a live session
 */
async function setClaudeSDKSessionModel(sessionId, model) {
  const session = getSession(sessionId);
  if (!session?.instance || typeof session.instance.setModel !== 'function') {
    return false;
  }
  try {
    await session.instance.setModel(model);
    if (session.beyond) session.beyond.model = model;
    return true;
  } catch (error) {
    console.error(`Error setting model for session ${sessionId}:`, error);
    return false;
  }
}

/**
 * Apply the current MCP server set to a LIVE SDK session in place. Beyond reuses
 * one long-running claude.exe per session, so a connector added mid-thread would
 * otherwise only load on the next fresh process — forcing the user to start a new
 * chat and lose their context. `query.setMcpServers` connects the new servers
 * into the running session instead.
 * @param {string} sessionId - Session identifier
 * @param {string} cwd - Working directory (resolves project-scoped MCP config)
 * @returns {Promise<Object|null>} { added, removed, errors }, or null if the
 *   session isn't live (caller should fall back to "applies in a new chat")
 */
async function setClaudeSDKSessionMcpServers(sessionId, cwd) {
  const session = getSession(sessionId);
  if (!session?.instance || typeof session.instance.setMcpServers !== 'function') {
    return null;
  }
  // Send the FULL map a fresh spawn would get: setMcpServers *replaces* the
  // whole dynamic set, so passing only the new connector would disconnect the
  // ones already attached to this session.
  // Resolve the cwd the same way a fresh spawn would, so a caller passing a
  // stale or foreign path still reads the brain repo's .mcp.json instead of
  // silently finding nothing and detaching every connector.
  const live = session.beyond || session;
  const servers = pickMcpServers(await loadMcpConfig(resolveSpawnCwd(cwd)), live.mcpAllow) || {};
  const result = await applyMcpServers(session.instance, live, servers);
  return {
    added: result?.added || [],
    removed: result?.removed || [],
    errors: result?.errors || {},
  };
}

function normalizeModelInfos(models) {
  if (!Array.isArray(models)) return [];
  return models
    .filter((m) => m && typeof m.value === 'string')
    .map((m) => ({
      value: m.value,
      displayName: typeof m.displayName === 'string' ? m.displayName : m.value,
      description: typeof m.description === 'string' ? m.description : '',
    }));
}

/**
 * List the models the installed Claude Code offers, with their version-bearing
 * display names / descriptions (e.g. "Opus 4.7 with 1M context"). Cached after
 * the first successful fetch. Prefers an already-initialized session's query
 * instance; falls back to a short-lived throwaway spawn if none is active.
 * @returns {Promise<Array<{value: string, displayName: string, description: string}>>}
 */
async function getSupportedModels({ fresh = false } = {}) {
  if (cachedSupportedModels && !fresh) return cachedSupportedModels;

  // Reuse a live session if one exists — avoids spawning a throwaway process.
  for (const session of activeSessions.values()) {
    if (typeof session?.instance?.supportedModels === 'function') {
      try {
        const models = normalizeModelInfos(await session.instance.supportedModels());
        if (models.length) {
          cachedSupportedModels = models;
          return cachedSupportedModels;
        }
      } catch {
        /* fall through to a throwaway spawn */
      }
    }
  }

  // No live session — spawn a minimal query just to read the model list.
  // It must run the SAME Claude Code the chat runs. Left to itself the SDK
  // starts the copy bundled inside the npm package, which is older than the
  // installed CLI and answers with the model names of its own generation; the
  // picker then offered models nobody is actually served.
  const queue = createBeyondMessageQueue();
  let q;
  try {
    q = query({
      prompt: queue,
      options: { pathToClaudeCodeExecutable: resolveClaudeCodeExecutablePath(process.env.CLAUDE_CLI_PATH) },
    });
    const models = normalizeModelInfos(
      await Promise.race([
        q.supportedModels(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('supportedModels timeout')), 20000),
        ),
      ]),
    );
    if (models.length) {
      cachedSupportedModels = models;
      return cachedSupportedModels;
    }
    return [];
  } catch (err) {
    console.warn('[beyond] getSupportedModels failed:', err?.message || err);
    return [];
  } finally {
    try { queue.end(); } catch { /* ignore */ }
    try { await q?.interrupt?.(); } catch { /* ignore */ }
  }
}

/**
 * Checks if an SDK session is currently active
 * @param {string} sessionId - Session identifier
 * @returns {boolean} True if session is active
 */
function isClaudeSDKSessionActive(sessionId) {
  const session = getSession(sessionId);
  return session && session.status === 'active';
}

/**
 * Gets all active SDK session IDs
 * @returns {Array<string>} Array of active session IDs
 */
function getActiveClaudeSDKSessions() {
  return getAllSessions();
}

/**
 * Get pending tool approvals for a specific session.
 * @param {string} sessionId - The session ID
 * @returns {Array} Array of pending permission request objects
 */
function getPendingApprovalsForSession(sessionId) {
  const pending = [];
  for (const [requestId, resolver] of pendingToolApprovals.entries()) {
    if (resolver._sessionId === sessionId) {
      pending.push({
        requestId,
        toolName: resolver._toolName || 'UnknownTool',
        input: resolver._input,
        context: resolver._context,
        sessionId,
        receivedAt: resolver._receivedAt || new Date(),
      });
    }
  }
  return pending;
}

/**
 * Reconnect a session's WebSocketWriter to a new raw WebSocket.
 * Called when client reconnects (e.g. page refresh) while SDK is still running.
 * @param {string} sessionId - The session ID
 * @param {Object} newRawWs - The new raw WebSocket connection
 * @returns {boolean} True if writer was successfully reconnected
 */
function reconnectSessionWriter(sessionId, newRawWs) {
  const session = getSession(sessionId);
  if (!session?.writer?.updateWebSocket) return false;
  session.writer.updateWebSocket(newRawWs);
  return true;
}

/**
 * Single-shot Claude SDK invocation for non-interactive callers (Telegram
 * agent, scheduled briefs, future API consumers).
 *
 * Unlike `queryClaudeSDK`, this does not stream messages over a WebSocket —
 * it iterates the SDK output to completion, accumulates assistant text, and
 * resolves with a final `{text, sessionId, durationMs}`. Tool calls still
 * run inside the SDK (filesystem, web, etc.); only the conversation surface
 * is non-streaming. Bypass permissions is intended for trusted callers.
 *
 * @param {Object} params
 * @param {string} params.command - User prompt.
 * @param {string} [params.sessionId] - Resume a previous SDK session UUID.
 * @param {string} [params.cwd] - Working directory; falls back to BEYOND_BRAIN_PATH via resolveSpawnCwd.
 * @param {string} [params.model] - Override model (defaults to CLAUDE_MODELS.DEFAULT).
 * @param {string[]} [params.allowedTools] - Optional allow-list.
 * @param {string[]} [params.disallowedTools]
 * @param {boolean} [params.skipPermissions=true] - When true, runs in bypassPermissions mode (no human-in-loop prompts).
 * @param {AbortSignal} [params.signal] - External abort.
 * @param {Object} [params.onProgress] - Optional progress callbacks. Methods:
 *   `start()`, `toolUse(name, input)`. Called best-effort during the run so
 *   callers can stream status to Telegram, websockets, etc.
 * @returns {Promise<{text: string, sessionId: string|null, durationMs: number, model: string, finishReason: string|null, raw: object|null}>}
 */
async function runSdkOneShot({
  command,
  sessionId,
  cwd,
  model,
  allowedTools = [],
  disallowedTools = [],
  skipPermissions = true,
  signal,
  onProgress,
  loadMcp = true,
  beyond = null,
  effort,
  bare = false,
  bareTools = [],
  systemPrompt,
} = {}) {
  if (typeof command !== 'string' || !command.trim()) {
    throw new Error('runSdkOneShot: `command` is required.');
  }

  const resolvedCwd = resolveSpawnCwd(cwd);
  const resolvedExe = resolveClaudeCodeExecutablePath(process.env.CLAUDE_CLI_PATH);

  // A job on the cheap lane talks to another provider's Anthropic-shaped API.
  // Only the environment of this one spawn changes; the tools, the skills and
  // the brain are the same.
  const onAlt = usesAlt(beyond?.label || beyond?.job || null);
  const sdkOptions = {
    env: { ...process.env, ...(onAlt ? altEnv() || {} : {}) },
    pathToClaudeCodeExecutable: resolvedExe,
    model: model || CLAUDE_MODELS.DEFAULT,
    tools: { type: 'preset', preset: 'claude_code' },
    systemPrompt: { type: 'preset', preset: 'claude_code' },
    settingSources: ['project', 'user', 'local'],
    allowedTools,
    disallowedTools,
    includePartialMessages: false,
  };
  // How hard the model thinks. Jobs that transform text or follow a written
  // recipe do not need the default deep reasoning, and thinking is output.
  // Haiku takes no effort setting, and a run on the cheap lane may not either.
  if (effort && !onAlt && !/haiku/i.test(String(sdkOptions.model))) sdkOptions.effort = effort;
  // A bare run is text in, text out: only the built-in tools it names (often
  // none), no CLAUDE.md, no skills, no connectors, no Beyond layer. The prefix
  // shrinks from tens of thousands of tokens to the caller's own instructions.
  if (bare) {
    sdkOptions.tools = [...bareTools];
    sdkOptions.allowedTools = [...bareTools];
    sdkOptions.settingSources = [];
    sdkOptions.systemPrompt = systemPrompt || 'Odpovídáš česky. Drž se zadání a vrať jen požadovaný výstup.';
    // The account's claude.ai connectors would otherwise join on their own.
    sdkOptions.env = { ...sdkOptions.env, ENABLE_CLAUDEAI_MCP_SERVERS: 'false' };
    sdkOptions.mcpServers = {};
    sdkOptions.strictMcpConfig = true;
    loadMcp = false;
    beyond = beyond ? { ...beyond, bare: true } : null;
  } else if (systemPrompt) {
    sdkOptions.systemPrompt = { type: 'preset', preset: 'claude_code', append: systemPrompt };
  }
  // Match the streaming path: enable auto-compact so long Telegram threads
  // summarize themselves at ~200k instead of erroring out on context overflow.
  // `BEYOND_AUTO_COMPACT=0` opts out (same env as streaming).
  if (process.env.BEYOND_AUTO_COMPACT !== '0') {
    sdkOptions.settings = { autoCompactEnabled: true };
  }
  if (resolvedCwd) sdkOptions.cwd = resolvedCwd;
  if (sessionId) sdkOptions.resume = sessionId;
  if (skipPermissions) sdkOptions.permissionMode = 'bypassPermissions';

  // MCP config — same loader as the streaming path. Without this, Telegram
  // queries land in the brain repo with zero MCP tools available. Callers that
  // don't need tools (e.g. generating a short chat title) pass `loadMcp:false`
  // to skip the connector startup cost entirely.
  let mcpServers = loadMcp ? await loadMcpConfig(resolvedCwd) : null;
  // A job names the servers it needs (`beyond.mcp`, by connector key such as
  // 'story-studio' or 'notion'); every other server stays out. Each server's
  // tool schemas ride along on every turn, so forty Beo tools on a job that
  // reads a transcript is the difference between a cheap run and a dear one.
  if (mcpServers && Array.isArray(beyond?.mcp)) {
    mcpServers = pickMcpServers(mcpServers, beyond.mcp);
  }
  if (mcpServers) {
    sdkOptions.mcpServers = mcpServers;
    if (process.env.BEYOND_STRICT_MCP !== '0') {
      sdkOptions.strictMcpConfig = true;
    }
  }

  // The Beyond layer: app tools + agent memory + history. Callers that only
  // want a bare model turn (a chat title) pass nothing and get nothing.
  // `runEntry` is filled in below, once the query exists: the connector tool
  // closes over it so a job can reach for a connector mid-run, the same way a
  // chat does.
  const runEntry = { mcpAllow: Array.isArray(beyond?.mcp) ? [...beyond.mcp] : [], cwd: resolvedCwd, queryInstance: null };
  if (beyond && !beyond.bare) {
    await attachBeyondLayer(sdkOptions, {
      ...beyond,
      connectors: {
        list: () => listConnectorNames(),
        enable: (name) => enableConnectorForRun(runEntry, name),
        active: () => runEntry.mcpAllow,
      },
    });
  }

  const startedAt = Date.now();
  let capturedSessionId = sessionId || null;
  let textChunks = [];
  let finishReason = null;
  let resultRaw = null;
  let historyOpen = false;
  const remember = (message) => {
    if (!beyond || !capturedSessionId) return;
    if (!historyOpen) {
      historyOpen = true;
      try {
        touchHistorySession({ id: capturedSessionId, source: beyond.source || 'job', label: beyond.label || null, user: beyond.actor || null });
      } catch { /* derived data */ }
      recordHistory({ sessionId: capturedSessionId, role: 'user', content: command });
    }
    if (message) recordSdkMessage(capturedSessionId, message);
  };

  runEntry.keptServers = sdkOptions.mcpServers?.beyond ? { beyond: sdkOptions.mcpServers.beyond } : {};
  const queryInstance = query({ prompt: command, options: sdkOptions });
  runEntry.queryInstance = queryInstance;

  // Fire the progress "start" event right away — callers (Telegram emitter)
  // can immediately tell the user we're on it, well before the first SDK
  // message arrives.
  try {
    onProgress?.start?.();
  } catch (err) {
    console.warn('[runSdkOneShot] onProgress.start failed', err);
  }

  const abortHandler = () => {
    try {
      queryInstance.interrupt?.();
    } catch {
      /* ignore */
    }
  };
  if (signal) {
    if (signal.aborted) abortHandler();
    else signal.addEventListener('abort', abortHandler, { once: true });
  }

  try {
    for await (const message of queryInstance) {
      if (message.session_id && !capturedSessionId) {
        capturedSessionId = message.session_id;
      }
      if (message.type === 'assistant') remember(message);
      // SDK 0.2.x emits `assistant` messages with a content array of blocks
      // (text + tool_use). Collect text blocks; surface tool_use as a
      // progress event so streaming callers can show what Claude is doing.
      if (message.type === 'assistant' && message.message?.content) {
        for (const block of message.message.content) {
          if (block.type === 'text' && typeof block.text === 'string') {
            textChunks.push(block.text);
          } else if (block.type === 'tool_use' && block.name) {
            try {
              onProgress?.toolUse?.(block.name, block.input);
            } catch (err) {
              console.warn('[runSdkOneShot] onProgress.toolUse failed', err);
            }
          }
        }
      }
      if (message.type === 'result') {
        resultRaw = message;
        recordUsage(message, {
          source: beyond?.source || 'agent',
          label: beyond?.label || null,
          actor: beyond?.actor || null,
          sessionId: capturedSessionId,
          altCost: onAlt ? altCost(message?.modelUsage ? Object.keys(message.modelUsage)[0] : null, message.usage || {}) : null,
        });
        if (typeof message.stop_reason === 'string') finishReason = message.stop_reason;
        else if (typeof message.subtype === 'string') finishReason = message.subtype;
        // result is terminal — the loop will exit naturally on the next iteration
      }
    }
  } finally {
    if (signal) signal.removeEventListener('abort', abortHandler);
  }

  return {
    text: textChunks.join('').trim(),
    sessionId: capturedSessionId,
    durationMs: Date.now() - startedAt,
    model: sdkOptions.model,
    finishReason,
    raw: resultRaw,
  };
}

// Export public API
export {
  queryClaudeSDK,
  abortClaudeSDKSession,
  setClaudeSDKSessionModel,
  setClaudeSDKSessionMcpServers,
  getSupportedModels,
  isClaudeSDKSessionActive,
  getActiveClaudeSDKSessions,
  resolveToolApproval,
  getPendingApprovalsForSession,
  reconnectSessionWriter,
  isBeyondTurnActive,
  getBeyondTurnLive,
  warmBeyondChat,
  watchBeyondChat,
  adoptBeyondRun,
  detachEverywhere,
  sweepBeyondStreams,
  countActiveBeyondTurns,
  describeBeyondStreams,
  runSdkOneShot,
  resolveSpawnCwd,
  // For tests.
  connectStartingMcp,
  runTurnOnBeyondStream,
  rememberEndedChatMcp,
  startingMcpAllow,
};
