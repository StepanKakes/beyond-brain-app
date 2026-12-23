/**
 * Apps let into the brain's own MCP server (OAuth 2.1).
 *
 * Codes and tokens are kept only as sha256 hashes. A code works once. A token
 * row is one connection of one person; refreshing rewrites it in place, so the
 * previous pair stops working at that moment.
 */

import { createHash, randomBytes } from 'node:crypto';

import { getConnection } from '@/modules/database/connection.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CODE_TTL = 10 * MINUTE;
const ACCESS_TTL = 12 * 60 * MINUTE;
const REFRESH_TTL = 90 * DAY;
/** Registration is open to anyone, so what nobody approved goes away. */
const UNAPPROVED_TTL = 7 * DAY;

export type McpOauthClient = {
  clientId: string;
  secretHash: string | null;
  name: string;
  redirectUris: string[];
  authMethod: string;
};

export type McpOauthTokens = { accessToken: string; refreshToken: string; expiresIn: number; scope: string };

const hashOf = (value: string): string => createHash('sha256').update(value).digest('hex');
const secretWith = (prefix: string): string => `${prefix}${randomBytes(32).toString('base64url')}`;

function newPair(): { tokens: Omit<McpOauthTokens, 'scope'>; row: [string, string, number, number] } {
  const now = Date.now();
  const tokens = {
    accessToken: secretWith('bbat_'),
    refreshToken: secretWith('bbrt_'),
    expiresIn: ACCESS_TTL / 1000,
  };
  return { tokens, row: [hashOf(tokens.accessToken), hashOf(tokens.refreshToken), now + ACCESS_TTL, now + REFRESH_TTL] };
}

export const mcpOauthDb = {
  registerClient(input: { name: string; redirectUris: string[]; authMethod: string }): { clientId: string; secret: string | null } {
    const db = getConnection();
    const now = Date.now();
    db.prepare('DELETE FROM mcp_oauth_clients WHERE approved_at IS NULL AND created_at < ?').run(now - UNAPPROVED_TTL);
    const clientId = `bbcl_${randomBytes(16).toString('hex')}`;
    const secret = input.authMethod === 'none' ? null : secretWith('bbcs_');
    db.prepare(
      `INSERT INTO mcp_oauth_clients (client_id, secret_hash, client_name, redirect_uris, auth_method, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(clientId, secret ? hashOf(secret) : null, input.name, JSON.stringify(input.redirectUris), input.authMethod, now);
    return { clientId, secret };
  },

  getClient(clientId: string): McpOauthClient | null {
    const row = getConnection().prepare('SELECT * FROM mcp_oauth_clients WHERE client_id = ?').get(clientId) as
      | { client_id: string; secret_hash: string | null; client_name: string; redirect_uris: string; auth_method: string }
      | undefined;
    if (!row) return null;
    return {
      clientId: row.client_id,
      secretHash: row.secret_hash,
      name: row.client_name,
      redirectUris: JSON.parse(row.redirect_uris) as string[],
      authMethod: row.auth_method,
    };
  },

  /** A public client has no secret; one that registered with a secret must send it. */
  clientSecretMatches(client: McpOauthClient, secret: string | undefined): boolean {
    if (!client.secretHash) return true;
    return Boolean(secret) && hashOf(String(secret)) === client.secretHash;
  },

  issueCode(input: { clientId: string; userId: number; redirectUri: string; codeChallenge: string; scope: string }): string {
    const db = getConnection();
    const now = Date.now();
    const code = secretWith('bbac_');
    db.prepare('DELETE FROM mcp_oauth_codes WHERE expires_at < ?').run(now);
    db.prepare('UPDATE mcp_oauth_clients SET approved_at = ? WHERE client_id = ?').run(now, input.clientId);
    db.prepare(
      `INSERT INTO mcp_oauth_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, expires_at, scope)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(hashOf(code), input.clientId, input.userId, input.redirectUri, input.codeChallenge, now + CODE_TTL, input.scope);
    return code;
  },

  /** Takes the code out for good, whatever the caller then finds wrong with it. */
  consumeCode(code: string): { clientId: string; userId: number; redirectUri: string; codeChallenge: string; scope: string } | null {
    const row = getConnection()
      .prepare('DELETE FROM mcp_oauth_codes WHERE code_hash = ? RETURNING *')
      .get(hashOf(code)) as
      | { client_id: string; user_id: number; redirect_uri: string; code_challenge: string; expires_at: number; scope: string }
      | undefined;
    if (!row || row.expires_at < Date.now()) return null;
    return { clientId: row.client_id, userId: row.user_id, redirectUri: row.redirect_uri, codeChallenge: row.code_challenge, scope: row.scope };
  },

  issueTokens(clientId: string, userId: number, scope: string): McpOauthTokens {
    const db = getConnection();
    const now = Date.now();
    const { tokens, row } = newPair();
    db.prepare('DELETE FROM mcp_oauth_tokens WHERE refresh_expires_at < ?').run(now);
    db.prepare(
      `INSERT INTO mcp_oauth_tokens
         (access_hash, refresh_hash, access_expires_at, refresh_expires_at, client_id, user_id, created_at, scope)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(...row, clientId, userId, now, scope);
    return { ...tokens, scope };
  },

  /** New pair for the same connection, or null when the refresh token is not (or no longer) good. */
  rotate(refreshToken: string, clientId: string): McpOauthTokens | null {
    const { tokens, row } = newPair();
    const done = getConnection()
      .prepare(
        `UPDATE mcp_oauth_tokens
            SET access_hash = ?, refresh_hash = ?, access_expires_at = ?, refresh_expires_at = ?
          WHERE refresh_hash = ? AND client_id = ? AND refresh_expires_at > ? RETURNING scope`
      )
      .get(...row, hashOf(refreshToken), clientId, Date.now()) as { scope: string } | undefined;
    return done ? { ...tokens, scope: done.scope } : null;
  },

  /** Whose access token this is and what it opens, or null. Marks the connection as used. */
  accessFor(accessToken: string): { userId: number; scope: string } | null {
    const now = Date.now();
    const row = getConnection()
      .prepare(
        `UPDATE mcp_oauth_tokens SET last_used_at = ?
          WHERE access_hash = ? AND access_expires_at > ? RETURNING user_id, scope`
      )
      .get(now, hashOf(accessToken), now) as { user_id: number; scope: string } | undefined;
    return row ? { userId: row.user_id, scope: row.scope } : null;
  },

  /** The app hands a token back (RFC 7009). Either of the pair ends the connection. */
  revokeToken(token: string): void {
    const hash = hashOf(token);
    getConnection().prepare('DELETE FROM mcp_oauth_tokens WHERE access_hash = ? OR refresh_hash = ?').run(hash, hash);
  },

  /** Apps a person has connected, the newest first. */
  listForUser(userId: number): { clientId: string; name: string; connectedAt: number; lastUsedAt: number | null }[] {
    return getConnection()
      .prepare(
        `SELECT t.client_id AS clientId, c.client_name AS name,
                MIN(t.created_at) AS connectedAt, MAX(t.last_used_at) AS lastUsedAt
           FROM mcp_oauth_tokens t JOIN mcp_oauth_clients c ON c.client_id = t.client_id
          WHERE t.user_id = ? AND t.refresh_expires_at > ?
          GROUP BY t.client_id ORDER BY connectedAt DESC`
      )
      .all(userId, Date.now()) as { clientId: string; name: string; connectedAt: number; lastUsedAt: number | null }[];
  },

  disconnect(userId: number, clientId: string): void {
    const db = getConnection();
    db.prepare('DELETE FROM mcp_oauth_tokens WHERE user_id = ? AND client_id = ?').run(userId, clientId);
    db.prepare('DELETE FROM mcp_oauth_codes WHERE user_id = ? AND client_id = ?').run(userId, clientId);
  },
};
