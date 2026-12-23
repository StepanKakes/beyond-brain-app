import assert from 'node:assert/strict';
import test from 'node:test';

import { connectStartingMcp, rememberEndedChatMcp, runTurnOnBeyondStream, startingMcpAllow } from './claude-sdk.js';

/** A live chat whose process answers at once and logs what reached it. */
function liveEntry(over: Record<string, unknown> = {}) {
  const log: string[] = [];
  const entry: any = {
    model: 'opus',
    mcpAllow: ['notion'],
    mcpAuthFingerprint: '',
    pendingTurnResolves: [],
    pendingHistoryUser: [],
    tempImagePaths: [],
    queryInstance: {
      setModel: async (model: string) => { log.push(`model:${model}`); },
      setMcpServers: async () => ({}),
    },
    inputQueue: {
      push: (msg: any) => {
        log.push(`msg:${msg.message.content}`);
        entry.pendingTurnResolves.shift()?.();
        return true;
      },
    },
    ...over,
  };
  return { entry, log };
}

test('a model picked mid-chat is switched before the message goes in, once', async () => {
  const { entry, log } = liveEntry();
  await runTurnOnBeyondStream(entry, 'a', { model: 'sonnet' }, null);
  await runTurnOnBeyondStream(entry, 'b', { model: 'sonnet' }, null);
  await runTurnOnBeyondStream(entry, 'c', {}, null);
  assert.deepEqual(log, ['model:sonnet', 'msg:a', 'msg:b', 'msg:c']);
});

test('a failed model switch does not swallow the message', async () => {
  const { entry, log } = liveEntry();
  entry.queryInstance.setModel = async () => { throw new Error('no'); };
  await runTurnOnBeyondStream(entry, 'a', { model: 'sonnet' }, null);
  assert.deepEqual(log, ['msg:a']);
  assert.equal(entry.model, 'opus');
});

test('a message without a connector list keeps the chat connectors, an explicit list replaces them', async () => {
  const { entry } = liveEntry();
  await runTurnOnBeyondStream(entry, 'a', {}, null);
  assert.deepEqual(entry.mcpAllow, ['notion']);
  await runTurnOnBeyondStream(entry, 'b', { connectors: [] }, null);
  assert.deepEqual(entry.mcpAllow, []);
});

test('a resumed chat starts with the connectors it had, a new one with the default', () => {
  delete process.env.BEYOND_CHAT_MCP;
  rememberEndedChatMcp({ chatKey: 'u:s1', sdkSessionId: 's1', mcpAllow: ['notion'] });
  assert.deepEqual(startingMcpAllow({}, 'u:s1'), ['notion']);
  assert.deepEqual(startingMcpAllow({ connectors: [] }, 'u:s1'), []);
  assert.deepEqual(startingMcpAllow({}, 'temp:1'), []);
});

test('starting connectors join the brain tools, a failure is retried on the next turn', async () => {
  const { entry } = liveEntry({ mcpAuthFingerprint: 'x', keptServers: { beyond: {} } });
  let given: string[] = [];
  entry.queryInstance.setMcpServers = async (servers: object) => { given = Object.keys(servers); };
  await connectStartingMcp(entry, { notion: {} });
  assert.deepEqual(given, ['notion', 'beyond']);
  assert.equal(entry.mcpAuthFingerprint, 'x');
  entry.queryInstance.setMcpServers = async () => { throw new Error('no'); };
  await connectStartingMcp(entry, { notion: {} });
  assert.equal(entry.mcpAuthFingerprint, null);
});
