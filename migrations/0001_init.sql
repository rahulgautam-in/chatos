-- ChatOS schema (Cloudflare D1 / SQLite). All times are unix milliseconds.

-- Team members and their sessions -----------------------------------------------------------------
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'agent' CHECK (role IN ('owner','admin','manager','agent','viewer')),
  totp_secret_enc TEXT,
  totp_enabled INTEGER NOT NULL DEFAULT 0,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER
);

CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,               -- SHA-256 of the cookie value; the raw token is never stored
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  ip TEXT,
  user_agent TEXT,
  pending_2fa INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL,                      -- "ip:<ip>" or "email:<email>"
  at INTEGER NOT NULL
);
CREATE INDEX login_attempts_key ON login_attempts(key, at);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT,
  ip TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX audit_at ON audit_log(at);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE oauth_states (
  state_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- Instagram -------------------------------------------------------------------------------------
CREATE TABLE ig_accounts (
  id TEXT PRIMARY KEY,                    -- Instagram professional account id (the webhook entry.id)
  app_user_id TEXT,                       -- user id returned by OAuth (app-scoped)
  username TEXT,
  name TEXT,
  picture TEXT,
  followers INTEGER,
  token_enc TEXT NOT NULL,                -- AES-256-GCM encrypted long-lived token
  token_expires_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  connected_by INTEGER,
  connected_at INTEGER NOT NULL,
  last_webhook_at INTEGER
);

CREATE TABLE contacts (
  id TEXT PRIMARY KEY,                    -- IGSID of the person
  account_id TEXT NOT NULL,
  username TEXT,
  name TEXT,
  picture TEXT,
  follows_me INTEGER,
  follower_count INTEGER,
  is_verified INTEGER,
  status TEXT NOT NULL DEFAULT 'subscribed' CHECK (status IN ('subscribed','unsubscribed','blocked')),
  source TEXT,                            -- comment | dm | story_reply | story_mention | ref | broadcast
  first_seen_at INTEGER NOT NULL,
  last_inbound_at INTEGER,                -- opens the 24h messaging window
  last_outbound_at INTEGER,
  last_interaction_at INTEGER,
  last_message_preview TEXT,
  unread INTEGER NOT NULL DEFAULT 0,
  message_count INTEGER NOT NULL DEFAULT 0,
  automation_paused_until INTEGER,        -- live chat takeover
  ai_enabled INTEGER NOT NULL DEFAULT 1,
  ai_summary TEXT,                        -- rolling memory the AI keeps about this person
  ai_summary_at INTEGER,
  assigned_to INTEGER,
  email TEXT,
  phone TEXT,
  notes TEXT,
  conversation_status TEXT NOT NULL DEFAULT 'open' CHECK (conversation_status IN ('open','done')),
  profile_fetched_at INTEGER
);
CREATE INDEX contacts_interaction ON contacts(last_interaction_at DESC);
CREATE INDEX contacts_inbound ON contacts(last_inbound_at);
CREATE INDEX contacts_username ON contacts(username);

CREATE TABLE tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  color TEXT NOT NULL DEFAULT '#8b5cf6',
  created_at INTEGER NOT NULL
);

CREATE TABLE contact_tags (
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  PRIMARY KEY (contact_id, tag_id)
);
CREATE INDEX contact_tags_tag ON contact_tags(tag_id);

CREATE TABLE custom_fields (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'text' CHECK (type IN ('text','number','email','phone','date','boolean')),
  created_at INTEGER NOT NULL
);

CREATE TABLE contact_fields (
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  field_id INTEGER NOT NULL REFERENCES custom_fields(id) ON DELETE CASCADE,
  value TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (contact_id, field_id)
);

CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id TEXT NOT NULL,
  mid TEXT UNIQUE,
  direction TEXT NOT NULL CHECK (direction IN ('in','out')),
  text TEXT,
  attachments TEXT,                       -- JSON
  source TEXT NOT NULL DEFAULT 'user',    -- user | automation | ai | manual | echo | broadcast | comment
  automation_id INTEGER,
  sent_by INTEGER,
  status TEXT NOT NULL DEFAULT 'sent',
  error TEXT,
  read_at INTEGER,
  reaction TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX messages_contact ON messages(contact_id, created_at);
CREATE INDEX messages_created ON messages(created_at);

CREATE TABLE comments (
  id TEXT PRIMARY KEY,                    -- comment id
  media_id TEXT,
  contact_id TEXT,
  username TEXT,
  text TEXT,
  parent_id TEXT,
  automation_id INTEGER,
  replied INTEGER NOT NULL DEFAULT 0,
  dm_sent INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX comments_media ON comments(media_id, created_at);
CREATE INDEX comments_created ON comments(created_at);

-- Automations ----------------------------------------------------------------------------------
CREATE TABLE folders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE automations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','live','paused','trash')),
  trigger_type TEXT NOT NULL,             -- comment | dm_keyword | story_reply | story_mention | welcome | default | ref_url | ice_breaker | live_comment | none
  trigger_config TEXT NOT NULL DEFAULT '{}',
  flow TEXT NOT NULL DEFAULT '{"nodes":[],"edges":[]}',          -- draft
  published_trigger_config TEXT,
  published_flow TEXT,                    -- what actually runs
  priority INTEGER NOT NULL DEFAULT 0,
  folder_id INTEGER,
  test_code TEXT,
  run_once INTEGER NOT NULL DEFAULT 1,    -- one run per person (comment triggers)
  created_by INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  published_at INTEGER
);
CREATE INDEX automations_status ON automations(status, trigger_type);

CREATE TABLE automation_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  automation_id INTEGER NOT NULL,
  contact_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','waiting','done','failed','cancelled')),
  node_id TEXT,                           -- node to resume at / waiting on
  wait_kind TEXT,                         -- delay | click | input | interaction | follow
  wait_until INTEGER,
  comment_id TEXT,                        -- comment-triggered runs: send the first message as a private reply
  is_test INTEGER NOT NULL DEFAULT 0,
  steps INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX runs_contact ON automation_runs(contact_id, status);
CREATE INDEX runs_wait ON automation_runs(status, wait_until);
CREATE INDEX runs_automation ON automation_runs(automation_id, created_at);

-- Analytics events: triggered, sent, clicked, completed, failed, input, ai_reply
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  automation_id INTEGER,
  node_id TEXT,
  item_id TEXT,
  contact_id TEXT,
  value TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX events_at ON events(at, type);
CREATE INDEX events_automation ON events(automation_id, type, at);

CREATE TABLE links (
  code TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  automation_id INTEGER,
  node_id TEXT,
  item_id TEXT,
  contact_id TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE link_clicks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  contact_id TEXT,
  automation_id INTEGER,
  country TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX link_clicks_at ON link_clicks(at);

-- Broadcasts -----------------------------------------------------------------------------------
CREATE TABLE broadcasts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  message TEXT NOT NULL,                  -- JSON: same shape as a flow message node
  audience TEXT NOT NULL DEFAULT '{}',    -- JSON: { includeTags, excludeTags }
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','scheduled','sending','sent','cancelled')),
  scheduled_at INTEGER,
  total INTEGER NOT NULL DEFAULT 0,
  sent INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER,
  created_at INTEGER NOT NULL,
  sent_at INTEGER
);

-- AI ---------------------------------------------------------------------------------------------
CREATE TABLE knowledge (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE ai_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  model TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  contact_id TEXT,
  at INTEGER NOT NULL
);

-- Delivery -------------------------------------------------------------------------------------
CREATE TABLE send_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                     -- dm | private_reply | comment_reply
  ok INTEGER NOT NULL,
  error TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX send_log_at ON send_log(at);

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'info',
  text TEXT NOT NULL,
  contact_id TEXT,
  read INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL
);
CREATE INDEX notifications_at ON notifications(read, at);

CREATE TABLE webhook_seen (
  key TEXT PRIMARY KEY,                   -- dedupe for comment ids / postback mids
  at INTEGER NOT NULL
);
