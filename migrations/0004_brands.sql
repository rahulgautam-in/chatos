-- Multiple brands: every connected Instagram account is a brand. Automations, broadcasts, cached
-- posts, conversation starters and AI knowledge belong to one brand. Contacts already carry account_id
-- (an Instagram-scoped id is unique per account, so the same person in two brands is two contacts).
ALTER TABLE ig_accounts ADD COLUMN label TEXT;                 -- brand name shown in the switcher
ALTER TABLE ig_accounts ADD COLUMN ice_breakers TEXT;          -- JSON: conversation starters for this brand
ALTER TABLE ig_accounts ADD COLUMN media_fetched_at INTEGER;   -- last refresh of this brand's posts
ALTER TABLE ig_accounts ADD COLUMN sort INTEGER NOT NULL DEFAULT 0;
ALTER TABLE automations ADD COLUMN account_id TEXT;
ALTER TABLE broadcasts ADD COLUMN account_id TEXT;
ALTER TABLE media_cache ADD COLUMN account_id TEXT;
ALTER TABLE knowledge ADD COLUMN account_id TEXT;              -- NULL = shared by every brand

-- Everything that exists today belongs to the account that is connected today.
UPDATE automations SET account_id = (SELECT id FROM ig_accounts ORDER BY status = 'active' DESC, connected_at DESC LIMIT 1) WHERE account_id IS NULL;
UPDATE broadcasts SET account_id = (SELECT id FROM ig_accounts ORDER BY status = 'active' DESC, connected_at DESC LIMIT 1) WHERE account_id IS NULL;
UPDATE media_cache SET account_id = (SELECT id FROM ig_accounts ORDER BY status = 'active' DESC, connected_at DESC LIMIT 1) WHERE account_id IS NULL;
UPDATE ig_accounts SET
  ice_breakers = (SELECT value FROM settings WHERE key = 'ice_breakers'),
  media_fetched_at = (SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'media_fetched_at')
WHERE id = (SELECT id FROM ig_accounts ORDER BY status = 'active' DESC, connected_at DESC LIMIT 1);

CREATE INDEX automations_account ON automations(account_id, status);
CREATE INDEX contacts_account ON contacts(account_id, last_interaction_at DESC);
CREATE INDEX media_cache_account ON media_cache(account_id, posted_at DESC);
CREATE INDEX broadcasts_account ON broadcasts(account_id, created_at DESC);
