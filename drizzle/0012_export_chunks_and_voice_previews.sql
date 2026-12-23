CREATE TABLE export_chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  total_bytes INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL,
  idx INTEGER NOT NULL,
  data_base64 TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX export_chunks_session_idx ON export_chunks (session_id, idx);
--> statement-breakpoint
CREATE TABLE voice_previews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cache_key TEXT NOT NULL,
  character_id INTEGER NOT NULL,
  voice_id TEXT NOT NULL,
  speed INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  blob_key TEXT,
  url TEXT,
  token TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX voice_previews_cache_key_idx ON voice_previews (cache_key);
