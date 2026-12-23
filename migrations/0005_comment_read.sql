-- Live Chat shows Instagram comments next to DMs, with read / unread like an email inbox.
-- Additive only: code that doesn't know about read_at keeps working.
ALTER TABLE comments ADD COLUMN read_at INTEGER;  -- NULL = unread
CREATE INDEX comments_unread ON comments(read_at, created_at DESC);
