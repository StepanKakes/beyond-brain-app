import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import express from 'express';

// The whole path an app takes, over real HTTP, on a throwaway database and
// brain. Both paths are set before anything that reads them is imported.
const dir = mkdtempSync(path.join(tmpdir(), 'brain-mcp-'));
const brain = path.join(dir, 'brain');
mkdirSync(path.join(brain, 'workspace'), { recursive: true });
mkdirSync(path.join(brain, 'clients', 'aktivni'), { recursive: true });
Object.assign(process.env, { DATABASE_PATH: path.join(dir, 'auth.db'), BEYOND_BRAIN_PATH: brain, JWT_SECRET: 'test', BEYOND_PEOPLE: '' });

const REDIRECT = 'https://claude.example/callback';
const s256 = (v: string) => createHash('sha256').update(v).digest('base64url');

let base = '';
let stop: () => Promise<void>;
let jwtFor: (username: string) => string;
let deactivate: (username: string) => void;
let expireAccess: () => void;

before(async () => {
  const { initializeDatabase, userDb } = await import('@/modules/database/index.js');
  const { closeConnection, getConnection } = await import('@/modules/database/connection.js');
  await initializeDatabase();
  const ids = new Map(['tim', 'stepan', 'jirka', 'cizinec'].map((u) => [u, Number(userDb.createUser(u, 'x').id)]));
  const { generateToken } = await import('@/middleware/auth.js');
  const { default: router } = await import('@/routes/beyond-mcp-server.js');
  jwtFor = (username) => generateToken({ id: ids.get(username), username });
  deactivate = (username) => void getConnection().prepare('UPDATE users SET is_active = 0 WHERE username = ?').run(username);
  expireAccess = () => void getConnection().prepare('UPDATE mcp_oauth_tokens SET access_expires_at = 1').run();

  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.BEYOND_PUBLIC_URL = base;
  stop = async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    closeConnection();
    rmSync(dir, { recursive: true, force: true });
  };
});
after(() => stop());

const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const form = (url: string, body: Record<string, string>) => fetch(base + url, { method: 'POST', body: new URLSearchParams(body) });

async function register(extra: object = {}) {
  const res = await post('/oauth/register', { client_name: 'Claude', redirect_uris: [REDIRECT], ...extra });
  assert.equal(res.status, 201);
  return (await res.json()) as { client_id: string; client_secret?: string };
}

async function approve(username: string, clientId: string) {
  const verifier = randomBytes(32).toString('base64url');
  const request = {
    client_id: clientId, redirect_uri: REDIRECT, state: 's1', response_type: 'code',
    code_challenge: s256(verifier), code_challenge_method: 'S256',
  };
  const res = await post('/oauth/approve', request, { Authorization: `Bearer ${jwtFor(username)}` });
  return { res, verifier, request };
}

async function login(username: string) {
  const { client_id } = await register();
  const { res, verifier } = await approve(username, client_id);
  const back = new URL(((await res.json()) as { redirect: string }).redirect);
  assert.equal(back.searchParams.get('state'), 's1');
  const exchange = { grant_type: 'authorization_code', client_id, code: back.searchParams.get('code')!, redirect_uri: REDIRECT, code_verifier: verifier };
  const tokens = (await (await form('/oauth/token', exchange)).json()) as { access_token: string; refresh_token: string };
  assert.ok(tokens.access_token);
  return { ...tokens, client_id, exchange };
}

async function connect(token: string) {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    return { error: Boolean(r.isError), text: r.content[0].text, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  return { client, call };
}

const mcpStatus = async (token?: string) =>
  (await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, {
    Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}),
  })).status;

test('a stranger gets a 401 that leads to the login', async () => {
  const res = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(res.status, 401);
  const url = /resource_metadata="([^"]+)"/.exec(res.headers.get('www-authenticate') || '')![1];
  const resource = (await (await fetch(url)).json()) as { resource: string; authorization_servers: string[] };
  assert.equal(resource.resource, `${base}/mcp`);
  const as = (await (await fetch(`${resource.authorization_servers[0]}/.well-known/oauth-authorization-server`)).json()) as Record<string, string>;
  assert.equal(as.token_endpoint, `${base}/oauth/token`);
  assert.equal(await mcpStatus(jwtFor('tim')), 401, 'the app login is not an MCP token');
});

test('each person works with their own tasks', async () => {
  const tim = await connect((await login('tim')).access_token);
  const stepan = await connect((await login('stepan')).access_token);
  assert.equal((await tim.client.listTools()).tools.length, 6);

  const made = (await tim.call('create_task', { text: 'po hovoru poslat smlouvu', due: '2020-01-01', priority: 1 })).data.task;
  assert.equal(made.owner, 'tim');
  assert.equal(made.created_by, 'tim');
  assert.equal(made.text, 'po hovoru poslat smlouvu', 'text is kept as given, not parsed for day words');
  assert.equal(made.overdue, true);

  await stepan.call('create_task', { text: 'Moje věc' });
  const handed = (await stepan.call('create_task', { text: 'Pro Tima', owner: 'Tim' })).data.task;
  assert.equal(handed.owner, 'tim');
  assert.equal(handed.created_by, 'stepan');

  assert.deepEqual((await stepan.call('list_tasks')).data.tasks.map((t: { text: string }) => t.text), ['Moje věc']);
  assert.equal((await tim.call('list_tasks')).data.total, 2);
  assert.equal((await tim.call('list_tasks', { owner: 'all' })).data.total, 3);
  assert.equal((await tim.call('list_tasks', { when: 'today' })).data.total, 1);
  assert.equal((await tim.call('list_tasks', { search: 'SMLOUVU' })).data.total, 1);

  const moved = (await tim.call('update_task', { id: made.id, due: null, state: 'in_progress' })).data.task;
  assert.equal(moved.due, null);
  assert.equal(moved.state, 'in_progress');
  assert.equal(moved.priority, 1, 'what was not sent stays');
  assert.equal((await tim.call('complete_task', { id: made.id })).data.task.state, 'done');
  assert.equal((await tim.call('list_tasks', { state: 'done' })).data.total, 1);
  assert.equal((await tim.call('delete_task', { id: made.id })).data.ok, true);

  const stored = JSON.parse(readFileSync(path.join(brain, 'workspace', 'ukoly.json'), 'utf8'));
  assert.equal(stored.ukoly.length, 2);

  for (const [name, args] of [
    ['create_task', { text: 'x', owner: 'nikdo' }],
    ['create_task', { text: 'x', client: 'neznamy' }],
    ['create_task', { text: 'x', due: '2026-02-30' }],
    ['update_task', { id: 'u-neni', text: 'x' }],
    ['update_task', { id: handed.id }],
  ] as const) {
    assert.equal((await tim.call(name, args)).error, true, `${name} ${JSON.stringify(args)}`);
  }
  assert.equal(JSON.parse(readFileSync(path.join(brain, 'workspace', 'ukoly.json'), 'utf8')).ukoly.length, 2);
});

test('a code works once and only with its own verifier', async () => {
  const { exchange } = await login('tim');
  assert.equal((await form('/oauth/token', exchange)).status, 400);

  const { client_id } = await register();
  const { res, verifier } = await approve('tim', client_id);
  const code = new URL(((await res.json()) as { redirect: string }).redirect).searchParams.get('code')!;
  const wrong = { grant_type: 'authorization_code', client_id, code, redirect_uri: REDIRECT, code_verifier: 'spatny' };
  assert.equal((await form('/oauth/token', wrong)).status, 400);
  assert.equal((await form('/oauth/token', { ...wrong, code_verifier: verifier })).status, 400, 'a failed try burns the code');
});

test('refresh replaces both tokens and an expired access token stops working', async () => {
  const first = await login('tim');
  expireAccess();
  assert.equal(await mcpStatus(first.access_token), 401);
  const refresh = { grant_type: 'refresh_token', client_id: first.client_id, refresh_token: first.refresh_token };
  const other = await register();
  assert.equal((await form('/oauth/token', { ...refresh, client_id: other.client_id })).status, 400);
  const second = (await (await form('/oauth/token', refresh)).json()) as { access_token: string };
  assert.equal(await mcpStatus(second.access_token), 200);
  assert.equal((await form('/oauth/token', refresh)).status, 400);
});

test('an app with a secret has to send it', async () => {
  const c = await register({ token_endpoint_auth_method: 'client_secret_post' });
  const body = { grant_type: 'refresh_token', client_id: c.client_id, refresh_token: 'x' };
  assert.equal((await form('/oauth/token', body)).status, 401);
  assert.equal((await form('/oauth/token', { ...body, client_secret: c.client_secret! })).status, 400);
});

test('consent holds only for a known app, its own address and someone from the team', async () => {
  for (const uri of ['http://evil.example/cb', 'javascript:alert(1)', 'https://a@b.example/', 'nic']) {
    assert.equal((await post('/oauth/register', { redirect_uris: [uri] })).status, 400, uri);
  }
  const { client_id } = await register({ client_name: '<img src=x>' });
  assert.equal((await approve('cizinec', client_id)).res.status, 403);
  const { request } = await approve('tim', client_id);
  assert.equal((await post('/oauth/approve', request)).status, 401, 'no login');
  assert.equal((await post('/oauth/approve', { ...request, redirect_uri: 'https://evil.example/' }, { Authorization: `Bearer ${jwtFor('tim')}` })).status, 400);

  const open = (q: Record<string, string>) => fetch(`${base}/oauth/authorize?${new URLSearchParams(q)}`, { redirect: 'manual' });
  assert.equal((await open({ ...request, redirect_uri: 'https://evil.example/' })).status, 400);
  const noPkce = await open({ ...request, code_challenge: '' });
  assert.equal(new URL(noPkce.headers.get('location')!).searchParams.get('error'), 'invalid_request');
  const page = await open({ ...request, state: '</script><script>alert(1)' });
  const html = await page.text();
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.ok(html.includes('&lt;img src=x&gt;') && !html.includes('<img src=x>'));
  assert.equal(html.match(/<script/g)!.length, 1);
});

test('disconnecting an app and switching an account off both end access', async () => {
  const { mcpOauthDb } = await import('@/modules/database/index.js');
  const { userDb } = await import('@/modules/database/index.js');
  const tim = await login('tim');
  const timId = userDb.getUserByUsername('tim')!.id;
  assert.ok(mcpOauthDb.listForUser(timId).some((a) => a.clientId === tim.client_id && a.name === 'Claude'));
  mcpOauthDb.disconnect(userDb.getUserByUsername('stepan')!.id, tim.client_id);
  assert.equal(await mcpStatus(tim.access_token), 200, "someone else's disconnect does nothing");
  mcpOauthDb.disconnect(timId, tim.client_id);
  assert.equal(await mcpStatus(tim.access_token), 401);

  const jirka = await login('jirka');
  assert.equal(await mcpStatus(jirka.access_token), 200);
  deactivate('jirka');
  assert.equal(await mcpStatus(jirka.access_token), 401);
});
