DROP TABLE IF EXISTS entries;
--> statement-breakpoint
DROP TABLE IF EXISTS entry_details;
--> statement-breakpoint
CREATE TABLE settings (
  id INTEGER PRIMARY KEY,
  foreign_friends INTEGER NOT NULL DEFAULT 0,
  proactive INTEGER NOT NULL DEFAULT 0,
  nickname TEXT NOT NULL DEFAULT '我',
  bootstrapped INTEGER NOT NULL DEFAULT 0,
  last_visit_at INTEGER
);
--> statement-breakpoint
CREATE TABLE characters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  age INTEGER NOT NULL,
  gender TEXT NOT NULL,
  city TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT '中国',
  occupation TEXT NOT NULL,
  intro TEXT NOT NULL,
  signature TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  avatar_blob_key TEXT,
  avatar_url TEXT,
  appearance TEXT NOT NULL DEFAULT '',
  profile_json TEXT NOT NULL DEFAULT '{}',
  memory_summary TEXT NOT NULL DEFAULT '',
  state_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  age INTEGER NOT NULL,
  gender TEXT NOT NULL,
  city TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT '中国',
  occupation TEXT NOT NULL,
  intro TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  appearance TEXT NOT NULL DEFAULT '',
  skeleton_json TEXT NOT NULL DEFAULT '{}',
  photo_blob_key TEXT,
  photo_url TEXT,
  status TEXT NOT NULL DEFAULT 'pool',
  purge_at INTEGER,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  photo_url TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  decision TEXT NOT NULL,
  resolve_at INTEGER NOT NULL,
  character_id INTEGER,
  error TEXT,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);
--> statement-breakpoint
CREATE TABLE moments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  character_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  photo_blob_key TEXT,
  photo_url TEXT,
  photo_prompt TEXT,
  user_liked INTEGER NOT NULL DEFAULT 0,
  like_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  moment_id INTEGER NOT NULL,
  author TEXT NOT NULL,
  character_id INTEGER,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  character_id INTEGER NOT NULL,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
