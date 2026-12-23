-- Instagram API with Unified Login (Facebook Login for Business) support.
ALTER TABLE ig_accounts ADD COLUMN api_mode TEXT NOT NULL DEFAULT 'unified';
ALTER TABLE ig_accounts ADD COLUMN business_id TEXT;
