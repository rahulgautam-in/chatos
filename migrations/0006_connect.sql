-- One-click connect: other apps (Claude, any MCP client) link to ChatOS with OAuth 2.1 + PKCE,
-- and the owner approves on a consent screen. Hand-made API keys use the same token table.

-- Apps that registered themselves (OAuth dynamic client registration) or were added by hand.
CREATE TABLE oauth_clients (
  id TEXT PRIMARY KEY,                    -- client_id
  name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,            -- JSON array of exact redirect URLs
  website TEXT,
  created_at INTEGER NOT NULL
);

-- One-time authorization codes (10 minutes). Only the SHA-256 of the code is stored.
CREATE TABLE oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,           -- PKCE S256
  scope TEXT NOT NULL,
  brand_id TEXT,
  expires_at INTEGER NOT NULL
);

-- Access tokens for connected apps and API keys. Only the SHA-256 is stored; revoke any time.
CREATE TABLE api_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  client_id TEXT,                         -- NULL for API keys made by hand
  token_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,                   -- first characters, shown so keys can be told apart
  scope TEXT NOT NULL DEFAULT 'write' CHECK (scope IN ('read','write')),
  user_id INTEGER NOT NULL,               -- acts as this team member (capped at manager)
  brand_id TEXT,                          -- NULL = every brand
  app_url TEXT,                           -- the connected app's home, for an "Open" link
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX api_tokens_active ON api_tokens(revoked_at, created_at DESC);
