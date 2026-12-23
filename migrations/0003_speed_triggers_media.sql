-- The trigger type that is actually live, so the draft trigger can be changed after publishing
-- without affecting what runs until the next publish.
ALTER TABLE automations ADD COLUMN published_trigger_type TEXT;
UPDATE automations SET published_trigger_type = trigger_type WHERE published_flow IS NOT NULL;
CREATE INDEX automations_live_trigger ON automations(status, published_trigger_type);

-- Cached list of the account's posts and reels, so the trigger picker and the automations list can
-- show thumbnails instantly instead of calling Instagram every time.
CREATE TABLE media_cache (
  id TEXT PRIMARY KEY,
  caption TEXT,
  media_type TEXT,
  product_type TEXT,
  media_url TEXT,
  thumbnail_url TEXT,
  permalink TEXT,
  posted_at INTEGER,
  like_count INTEGER,
  comments_count INTEGER,
  fetched_at INTEGER NOT NULL
);
CREATE INDEX media_cache_posted ON media_cache(posted_at DESC);

CREATE INDEX comments_contact ON comments(contact_id, created_at);
CREATE INDEX contacts_first_seen ON contacts(first_seen_at DESC);
