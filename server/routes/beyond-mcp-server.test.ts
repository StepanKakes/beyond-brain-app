import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
const doc = (rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(brain, rel)), { recursive: true });
  writeFileSync(path.join(brain, rel), text);
};
const ukolyFile = path.join(brain, 'workspace', 'ukoly.json');
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
doc('clients/aktivni/pavel-novak/profil.md', '# Pavel Novák\n\n**Stav:** Aktivní\n');
doc('clients/aktivni/pavel-novak/_action-items.md', '# Action items\n\n## Dlužíme my (Tim → Pavel)\n- [ ] Poslat Pavlovi šablonu nabídky\n\n## Dluží klient (Pavel → Tim)\n- [ ] Natočit tři reely\n');
doc('clients/aktivni/pavel-novak/cally.md', '# Cally\n\n## 2026-12-10 — Pavel, Tim\n\nŘešili jsme cenu programu a námitky na hovoru.\n');
doc('clients/aktivni/pavel-novak/smlouva/2026-01-01-podpis.md', 'Tajná smlouva o ceně programu');
doc('second-brain/_raw/cally/2026-12-10-pavel-novak-1.md', `${'Úvod hovoru. '.repeat(200)}Klient se bál zvednout cenu svého programu.`);
doc('system/provoz.md', 'Interní provoz a cena programu');
symlinkSync(path.join(brain, 'system', 'provoz.md'), path.join(brain, 'clients', 'aktivni', 'pavel-novak', 'odkaz.md'));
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

async function approve(username: string, clientId: string, cteni = false, klientum = false) {
  const verifier = randomBytes(32).toString('base64url');
  const request = {
    client_id: clientId, redirect_uri: REDIRECT, state: 's1', response_type: 'code',
    code_challenge: s256(verifier), code_challenge_method: 'S256', cteni, klientum,
  };
  const res = await post('/oauth/approve', request, { Authorization: `Bearer ${jwtFor(username)}` });
  return { res, verifier, request };
}

async function login(username: string, cteni = false) {
  const { client_id } = await register();
  const { res, verifier } = await approve(username, client_id, cteni);
  const back = new URL(((await res.json()) as { redirect: string }).redirect);
  assert.equal(back.searchParams.get('state'), 's1');
  const exchange = { grant_type: 'authorization_code', client_id, code: back.searchParams.get('code')!, redirect_uri: REDIRECT, code_verifier: verifier };
  const tokens = (await (await form('/oauth/token', exchange)).json()) as { access_token: string; refresh_token: string; scope: string };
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
  assert.equal((await tim.client.listTools()).tools.length, 7);

  const made = (await tim.call('create_task', { text: 'po hovoru poslat smlouvu', due: '2020-01-01', priority: 1 })).data.task;
  assert.equal(made.owner, 'tim');
  assert.equal(made.created_by, undefined, 'said only when someone else made it');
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
  assert.equal(moved.due, undefined);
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

  const { cteni: _cteni, klientum: _klientum, ...asked } = request;
  const open = (q: Record<string, string>) => fetch(`${base}/oauth/authorize?${new URLSearchParams(q)}`, { redirect: 'manual' });
  assert.equal((await open({ ...asked, redirect_uri: 'https://evil.example/' })).status, 400);
  const noPkce = await open({ ...asked, code_challenge: '' });
  assert.equal(new URL(noPkce.headers.get('location')!).searchParams.get('error'), 'invalid_request');
  const page = await open({ ...asked, state: '</script><script>alert(1)' });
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

test('team tasks, several at once and words in any order', async () => {
  const jan = await connect((await login('stepan')).access_token);
  const made = (await jan.call('create_tasks', { tasks: [{ text: 'Objednat kameru pro tým', owner: 'all' }, { text: 'Domluvit studio', client: 'Pavel Novák' }] })).data.tasks;
  assert.deepEqual(made.map((t: { owner: string }) => t.owner), ['all', 'stepan']);
  assert.equal(made[1].client, 'pavel-novak');
  const tim = await connect((await login('tim')).access_token);
  assert.equal((await tim.call('list_tasks', { search: 'tym kameru' })).data.total, 1, 'a team task is on everyone\'s list');
  const before = readFileSync(ukolyFile, 'utf8');
  const bad = await jan.call('create_tasks', { tasks: [{ text: 'Dobrý' }, { text: 'Špatný', client: 'nikdo' }] });
  assert.ok(bad.error && bad.text.includes('úkol 2'));
  assert.equal(readFileSync(ukolyFile, 'utf8'), before, 'all or none');
});

test('old finished tasks leave, and a damaged list is never overwritten', async () => {
  const stepan = await connect((await login('stepan')).access_token);
  const { isDebtHandled } = await import('@/services/beyond-ukoly.js');
  const data = JSON.parse(readFileSync(ukolyFile, 'utf8'));
  const old = { priority: 2, state: 'done', owner: 'tim', createdBy: 'agent', client: 'pavel-novak', doneAt: daysAgo(20) };
  data.ukoly.push(
    { ...old, id: 'u-stary', text: 'Sehnat podklad: šablona', prep: { kind: 'podklad' } },
    { ...old, id: 'u-novy', text: 'Nedávno hotový', doneAt: daysAgo(3) },
    { ...old, id: 'u-dlouho', text: 'Dlouho otevřený', state: 'none', doneAt: null, createdAt: daysAgo(90) },
  );
  writeFileSync(ukolyFile, JSON.stringify(data));
  await stepan.call('create_task', { text: 'Spouští úklid' });
  const ids = JSON.parse(readFileSync(ukolyFile, 'utf8')).ukoly.map((t: { id: string }) => t.id);
  assert.ok(!ids.includes('u-stary') && ids.includes('u-novy') && ids.includes('u-dlouho'));
  assert.equal(isDebtHandled('pavel-novak', 'šablona'), true, 'the debt does not come back as a new task');

  const good = readFileSync(ukolyFile, 'utf8');
  writeFileSync(ukolyFile, `<<<<<<< HEAD\n${good}`);
  assert.equal((await stepan.call('list_tasks')).error, true, 'says so instead of "no tasks"');
  assert.equal((await stepan.call('create_task', { text: 'Přepsal by všechno' })).error, true);
  assert.ok(readFileSync(ukolyFile, 'utf8').startsWith('<<<<<<<'));
  writeFileSync(ukolyFile, good);
  assert.equal((await stepan.call('list_tasks')).error, false);
});

test('reading needs its own yes and stays inside the open folders', async () => {
  const tasksOnly = await login('tim');
  assert.equal(tasksOnly.scope, 'ukoly');
  const closed = await connect(tasksOnly.access_token);
  assert.ok(!(await closed.client.listTools()).tools.some((t) => t.name === 'client_overview'));
  assert.equal((await closed.client.callTool({ name: 'client_overview', arguments: { client: 'pavel-novak' } })).isError, true);

  const first = await login('tim', true);
  assert.equal(first.scope, 'ukoly cteni');
  const next = (await (await form('/oauth/token', { grant_type: 'refresh_token', client_id: first.client_id, refresh_token: first.refresh_token })).json()) as { access_token: string; scope: string };
  assert.equal(next.scope, 'ukoly cteni', 'refreshing keeps what was allowed');
  const tim = await connect(next.access_token);
  assert.equal((await tim.client.listTools()).tools.length, 11);

  const c = (await tim.call('client_overview', { client: 'novák' })).data;
  assert.equal(c.slug, 'pavel-novak');
  assert.equal(c.we_owe.length, 1);
  assert.equal(c.client_owes.length, 1);
  assert.equal(c.recent_calls[0].date, '2026-12-10');
  assert.equal((await tim.call('list_calls', { days: 1 })).error, false);

  const found = (await tim.call('search_brain', { query: 'ceny programů' })).data;
  const paths = found.results.map((r: { path: string }) => r.path);
  assert.deepEqual([...paths].sort(), ['clients/aktivni/pavel-novak/cally.md', 'second-brain/_raw/cally/2026-12-10-pavel-novak-1.md']);
  const call = found.results.find((r: { path: string }) => r.path.startsWith('second-brain'));
  assert.ok(call.excerpt.includes('zvednout cenu'));
  const page = (await tim.call('read_document', { path: call.path, offset: call.offset, max_chars: 500 })).data;
  assert.ok(page.text.includes('zvednout cenu'), 'offset leads to the place found');

  for (const p of [
    'clients/aktivni/pavel-novak/smlouva/2026-01-01-podpis.md', 'clients/aktivni/pavel-novak/odkaz.md', 'system/provoz.md',
    'knowledge/../system/provoz.md', '../auth.db', 'workspace/ukoly.json', '/etc/passwd', 'clients\\aktivni\\..\\..\\system\\provoz.md',
  ]) assert.equal((await tim.call('read_document', { path: p })).error, true, p);
});

test('tasks for a client need their own yes and go to the client app under the person', async () => {
  const { refreshClientApp, clientAppState } = await import('@/services/beyond-klient-app.js');
  const { signalsForClient } = await import('@/services/brain-signals.js');
  const reader = await connect((await login('tim', true)).access_token);
  assert.ok(!(await reader.client.listTools()).tools.some((t) => t.name === 'assign_client_tasks'));

  const { client_id } = await register();
  const { res, verifier } = await approve('stepan', client_id, true, true);
  const code = new URL(((await res.json()) as { redirect: string }).redirect).searchParams.get('code')!;
  const got = (await (await form('/oauth/token', { grant_type: 'authorization_code', client_id, code, redirect_uri: REDIRECT, code_verifier: verifier })).json()) as { access_token: string; scope: string };
  assert.equal(got.scope, 'ukoly cteni klientum');
  const stepan = await connect(got.access_token);
  const args = { client: 'novák', tasks: [{ title: 'Nahrát VSL', description: 'Podle osnovy', week: 4 }] };
  assert.equal((await stepan.call('assign_client_tasks', args)).error, true, 'without the key it says so');

  const seen: { method?: string; key: unknown; body: unknown }[] = [];
  const app = express().use(express.json()).all('/api/brain', (req, answer) => {
    seen.push({ method: req.method, key: req.headers['x-beyond-klient'], body: req.body });
    if (req.method === 'POST') return void answer.json({ ok: true, zalozeno: [{ id: 'ukol-1', nazev: 'Nahrát VSL', tyden: 4, odkaz: 'https://appka.test/tim/pavel-novak/ukol/ukol-1' }], uzByly: [] });
    answer.json({ ok: true, chybi: [], klienti: [{ slug: 'pavel-novak', odkaz: 'https://appka.test/tim/pavel-novak', naposledy: daysAgo(9), otevrene: [{ nazev: 'Nahrát VSL', tyden: 4, poTerminu: false }], ceka: [{ id: 'u1', nazev: 'Ceník', duvod: 'nový komentář', odpoved: 'Hotovo' }] }] });
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  Object.assign(process.env, { BEYOND_KLIENT_KEY: 'zkouska', BEYOND_KLIENT_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
  try {
    const made = (await stepan.call('assign_client_tasks', args)).data;
    assert.equal(made.client, 'pavel-novak');
    assert.equal(made.created[0].id, 'ukol-1');
    assert.equal(seen[0].key, 'zkouska');
    assert.deepEqual(seen[0].body, { slug: 'pavel-novak', kdo: 'Štěpán', ukoly: [{ nazev: 'Nahrát VSL', popis: 'Podle osnovy', tyden: 4, druh: 'ukol' }] });
    assert.equal((await stepan.call('assign_client_tasks', { client: 'novák', tasks: [{ title: 'Pozdě', due: '2020-01-01' }] })).error, true);

    await refreshClientApp();
    assert.equal(clientAppState('nikdo'), null);
    assert.equal((await stepan.call('client_overview', { client: 'novák' })).data.client_app.waits_for_us[0].message, 'Hotovo');
    const { getBrainIndex } = await import('@/services/brain-index.js');
    const pavel = (await getBrainIndex()).clients.find((c: { slug: string }) => c.slug === 'pavel-novak');
    const types = signalsForClient(pavel).signals.map((s) => s.type);
    assert.ok(types.includes('app-waiting') && types.includes('app-away'), types.join());
  } finally {
    delete process.env.BEYOND_KLIENT_KEY;
    server.close();
  }
  assert.equal(clientAppState('pavel-novak'), null, 'without the key nothing is claimed');
});

test('guessing passwords stops after ten tries from one address', async () => {
  const { attemptLimit } = await import('@/utils/attempt-limit.js');
  let now = 0;
  const limit = attemptLimit({ max: 2, windowMs: 1000, now: () => now });
  limit.add('a');
  assert.equal(limit.wait('a'), 0);
  limit.add('a');
  assert.equal(limit.wait('a'), 1);
  assert.equal(limit.wait('b'), 0);
  now = 1001;
  assert.equal(limit.wait('a'), 0);

  const { default: auth } = await import('@/routes/auth.js');
  const app = express().use(express.json()).use(auth);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/login`;
  const tryIt = async (ip: string) =>
    (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip }, body: JSON.stringify({ username: 'nikdo', password: 'x' }) })).status;
  for (let i = 0; i < 10; i += 1) assert.equal(await tryIt('1.1.1.1'), 401);
  assert.equal(await tryIt('1.1.1.1'), 429);
  assert.equal(await tryIt('2.2.2.2'), 401);
  server.closeAllConnections();
  server.close();
});
