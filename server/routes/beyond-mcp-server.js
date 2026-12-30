/**
 * Beyond Brain as an MCP server, the public side (`/mcp`) and its OAuth 2.1.
 *
 * What Claude or ChatGPT does when a person adds the address as a connector:
 * a 401 from /mcp points it at the metadata, it registers itself, opens
 * /oauth/authorize in the browser, the person allows it under their own login,
 * and /oauth/token trades the code (with PKCE) for tokens bound to that person.
 *
 * Not to be confused with `beyond-mcp.js`, which is the other direction: the
 * connectors the brain itself uses.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';

import express from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

import { authenticateToken } from '../middleware/auth.js';
import { mcpOauthDb, userDb } from '../modules/database/index.js';
import { personForUser } from '../services/beyond-people.js';
import { consentPage } from '../services/beyond-mcp-consent.js';
import { createBrainMcpServer } from '../services/beyond-mcp-server.js';
import { attemptLimit, callerIp } from '../utils/attempt-limit.js';
import { findAppRoot, getModuleDir } from '../utils/runtime-paths.js';

const router = express.Router();
const APP_ROOT = findAppRoot(getModuleDir(import.meta.url));
/** Tasks come with every connection; reading clients, calls and documents is the person's choice. */
const TASKS = 'ukoly';
const READING = 'cteni';
/** Writing to a client's own app reaches them at once, so it is asked for separately. */
const ASSIGNING = 'klientum';
const SCOPES = [TASKS, READING, ASSIGNING];
const registrations = attemptLimit({ max: 60, windowMs: 60 * 60 * 1000 });
const AUTH_METHODS = ['none', 'client_secret_post', 'client_secret_basic'];

/** Read per call: .env is loaded by then, and tests run on their own port. */
export const mcpBase = () => (process.env.BEYOND_PUBLIC_URL || 'https://brain.growbeyond.cz').replace(/\/+$/, '');

const oauthError = (res, status, error, description) =>
  res.status(status).json({ error, error_description: description });

/** One string, or nothing. A repeated parameter arrives as an array. */
const str = (v) => (typeof v === 'string' ? v : '');

function isAllowedRedirect(uri) {
  if (typeof uri !== 'string' || uri.length > 2000) return false;
  try {
    const u = new URL(uri);
    if (u.username || u.password || u.hash) return false;
    return u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname));
  } catch {
    return false;
  }
}

function backTo(redirectUri, params) {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
  u.searchParams.set('iss', mcpBase());
  return u.toString();
}

/* ---- discovery ---- */

router.get(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'], (_req, res) => {
  res.json({
    resource: `${mcpBase()}/mcp`,
    authorization_servers: [mcpBase()],
    bearer_methods_supported: ['header'],
    scopes_supported: SCOPES,
    resource_name: 'Beyond Brain',
  });
});

router.get(
  ['/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/mcp', '/.well-known/openid-configuration'],
  (_req, res) => {
    const base = mcpBase();
    res.json({
      issuer: base,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      revocation_endpoint: `${base}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: AUTH_METHODS,
      scopes_supported: SCOPES,
      authorization_response_iss_parameter_supported: true,
    });
  },
);

// Apps show the domain's icon next to the connector.
router.get('/favicon.ico', (_req, res) => res.sendFile(path.join(APP_ROOT, 'public', 'favicon.png')));

/* ---- registration ---- */

router.post('/oauth/register', (req, res) => {
  const body = req.body || {};
  const uris = body.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(isAllowedRedirect)) {
    return oauthError(res, 400, 'invalid_redirect_uri', 'redirect_uris must be https, or http on localhost');
  }
  const ip = callerIp(req);
  if (registrations.wait(ip)) return oauthError(res, 429, 'temporarily_unavailable', 'Too many registrations, try again later');
  registrations.add(ip);
  const authMethod = AUTH_METHODS.includes(body.token_endpoint_auth_method) ? body.token_endpoint_auth_method : 'none';
  const name = str(body.client_name).trim().slice(0, 80) || new URL(uris[0]).hostname;
  const { clientId, secret } = mcpOauthDb.registerClient({ name, redirectUris: uris, authMethod });
  res.set('Cache-Control', 'no-store').status(201).json({
    client_id: clientId,
    ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: name,
    redirect_uris: uris,
    token_endpoint_auth_method: authMethod,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    scope: SCOPES.join(' '),
  });
});

/* ---- consent ---- */

/**
 * The same check for showing the page and for the click on it, since the click
 * brings the request back through the browser. `fatal` means the redirect
 * address cannot be trusted, so nothing may be sent there.
 */
function checkRequest(q) {
  const client = mcpOauthDb.getClient(str(q.client_id));
  if (!client) return { fatal: 'Tuhle aplikaci brain nezná, odeber konektor a přidej ho znovu' };
  const redirectUri = str(q.redirect_uri);
  if (!client.redirectUris.includes(redirectUri)) return { fatal: 'Adresa pro návrat neodpovídá té, kterou aplikace zaregistrovala' };
  const ok = { client, redirectUri, state: str(q.state), codeChallenge: str(q.code_challenge) };
  if (q.response_type !== 'code') return { ...ok, error: 'unsupported_response_type', description: 'Only response_type=code is supported' };
  if (!/^[A-Za-z0-9_-]{43}$/.test(ok.codeChallenge) || q.code_challenge_method !== 'S256') {
    return { ...ok, error: 'invalid_request', description: 'PKCE with code_challenge_method=S256 is required' };
  }
  if (!isOurResource(q.resource)) return { ...ok, error: 'invalid_target', description: `resource must be ${mcpBase()}/mcp` };
  return ok;
}

/** RFC 8707: older apps leave it out, but a token for somewhere else is never issued. */
function isOurResource(resource) {
  if (resource === undefined || resource === '') return true;
  return [`${mcpBase()}/mcp`, mcpBase()].includes(str(resource).replace(/\/+$/, ''));
}

router.get('/oauth/authorize', (req, res) => {
  const r = checkRequest(req.query);
  res.set('Cache-Control', 'no-store');
  if (r.fatal) return res.status(400).type('text/plain').send(r.fatal);
  if (r.error) return res.redirect(302, backTo(r.redirectUri, { error: r.error, error_description: r.description, state: r.state }));

  const nonce = randomBytes(16).toString('base64');
  res.set({
    'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
  });
  res.type('html').send(consentPage({
    clientName: r.client.name,
    redirectHost: new URL(r.redirectUri).host,
    request: {
      client_id: r.client.clientId,
      redirect_uri: r.redirectUri,
      state: r.state,
      code_challenge: r.codeChallenge,
      code_challenge_method: 'S256',
      response_type: 'code',
    },
    deny: backTo(r.redirectUri, { error: 'access_denied', error_description: 'The user denied the request', state: r.state }),
    nonce,
    // An app that asks for tasks alone gets the box unticked.
    read: !str(req.query.scope) || str(req.query.scope).split(' ').includes(READING),
  }));
});

/** Needs the app's own login in a header, so another site cannot click it for you. */
router.post('/oauth/approve', authenticateToken, (req, res) => {
  const r = checkRequest(req.body || {});
  if (r.fatal || r.error) return oauthError(res, 400, r.error || 'invalid_request', r.fatal || r.description);
  if (!personForUser(req.user)) return oauthError(res, 403, 'access_denied', 'Tenhle účet není přiřazený k nikomu z týmu');
  const code = mcpOauthDb.issueCode({
    clientId: r.client.clientId,
    userId: req.user.id,
    redirectUri: r.redirectUri,
    codeChallenge: r.codeChallenge,
    scope: [TASKS, req.body?.cteni === true && READING, req.body?.klientum === true && ASSIGNING].filter(Boolean).join(' '),
  });
  res.set('Cache-Control', 'no-store').json({ redirect: backTo(r.redirectUri, { code, state: r.state }) });
});

/* ---- tokens ---- */

/** The calling app, from the body or a Basic header, with its secret checked. */
function callingClient(req) {
  let id = str(req.body?.client_id);
  let secret = str(req.body?.client_secret);
  const basic = /^Basic (.+)$/i.exec(req.headers.authorization || '');
  if (basic) {
    const [u, ...p] = Buffer.from(basic[1], 'base64').toString('utf8').split(':');
    try {
      id = decodeURIComponent(u);
      secret = decodeURIComponent(p.join(':'));
    } catch {
      return null;
    }
  }
  const client = id ? mcpOauthDb.getClient(id) : null;
  return client && mcpOauthDb.clientSecretMatches(client, secret) ? client : null;
}

function verifierMatches(verifier, challenge) {
  const made = Buffer.from(createHash('sha256').update(verifier).digest('base64url'));
  const kept = Buffer.from(challenge);
  return made.length === kept.length && timingSafeEqual(made, kept);
}

router.post('/oauth/token', (req, res) => {
  res.set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' });
  const body = req.body || {};
  const client = callingClient(req);
  if (!client) return oauthError(res, 401, 'invalid_client', 'Unknown client or wrong secret');
  if (!isOurResource(body.resource)) return oauthError(res, 400, 'invalid_target', `resource must be ${mcpBase()}/mcp`);

  let tokens = null;
  if (body.grant_type === 'authorization_code') {
    const code = mcpOauthDb.consumeCode(str(body.code));
    if (
      !code ||
      code.clientId !== client.clientId ||
      code.redirectUri !== str(body.redirect_uri) ||
      !verifierMatches(str(body.code_verifier), code.codeChallenge)
    ) {
      return oauthError(res, 400, 'invalid_grant', 'The code is not valid');
    }
    tokens = mcpOauthDb.issueTokens(client.clientId, code.userId, code.scope);
  } else if (body.grant_type === 'refresh_token') {
    tokens = mcpOauthDb.rotate(str(body.refresh_token), client.clientId);
    if (!tokens) return oauthError(res, 400, 'invalid_grant', 'The refresh token is not valid');
  } else {
    return oauthError(res, 400, 'unsupported_grant_type', 'Use authorization_code or refresh_token');
  }
  res.json({
    access_token: tokens.accessToken,
    token_type: 'Bearer',
    expires_in: tokens.expiresIn,
    refresh_token: tokens.refreshToken,
    scope: tokens.scope,
  });
});

router.post('/oauth/revoke', (req, res) => {
  mcpOauthDb.revokeToken(str(req.body?.token));
  res.status(200).end();
});

/* ---- the server itself ---- */

router.all('/mcp', async (req, res) => {
  const token = /^Bearer (.+)$/i.exec(req.headers.authorization || '')?.[1];
  const access = token ? mcpOauthDb.accessFor(token) : null;
  const user = access ? userDb.getUserById(access.userId) : null;
  const person = personForUser(user);
  if (!user || !person) {
    const error = token ? ', error="invalid_token"' : '';
    res.set({
      'WWW-Authenticate': `Bearer resource_metadata="${mcpBase()}/.well-known/oauth-protected-resource/mcp", scope="${SCOPES.join(' ')}"${error}`,
      'Access-Control-Expose-Headers': 'WWW-Authenticate',
    });
    return oauthError(res, 401, 'invalid_token', 'Log in to Beyond Brain first');
  }
  // Every request stands alone, so there is no stream to open or session to end.
  if (req.method !== 'POST') {
    return res.set('Allow', 'POST').status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null });
  }
  const server = createBrainMcpServer({
    username: user.username,
    person,
    appUrl: mcpBase(),
    canRead: access.scope.split(' ').includes(READING),
    canAssign: access.scope.split(' ').includes(ASSIGNING),
  });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error('[mcp] request failed', err);
    if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
  }
});

export default router;
