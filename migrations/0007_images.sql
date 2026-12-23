-- Uploaded pictures: brand logos and team photos. Small square images (max 300 KB), so D1 holds them.
CREATE TABLE images (
  id TEXT PRIMARY KEY,                    -- random, so a new upload always has a new URL
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  created_at INTEGER NOT NULL
);
ALTER TABLE users ADD COLUMN avatar TEXT;          -- images.id
ALTER TABLE ig_accounts ADD COLUMN logo TEXT;      -- images.id; overrides the Instagram picture
