ALTER TABLE posts ADD COLUMN content_warning TEXT;
ALTER TABLE users ADD COLUMN pinned_post_id TEXT;
ALTER TABLE users ADD COLUMN cosmetics_json TEXT;
ALTER TABLE users ADD COLUMN follow_list_visibility TEXT NOT NULL DEFAULT 'everyone';
ALTER TABLE users ADD COLUMN likes_visibility TEXT NOT NULL DEFAULT 'everyone';
ALTER TABLE dm_messages ADD COLUMN media_json TEXT;
ALTER TABLE sessions ADD COLUMN user_agent TEXT;

CREATE TABLE IF NOT EXISTS post_polls (
  post_id TEXT PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  options_json TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS post_poll_votes (
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  option_index INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (post_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_post_poll_votes_post ON post_poll_votes(post_id);

CREATE TABLE IF NOT EXISTS muted_words (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  word TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(user_id, word)
);

CREATE INDEX IF NOT EXISTS idx_muted_words_user ON muted_words(user_id);
