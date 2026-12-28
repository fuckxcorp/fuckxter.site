CREATE TABLE IF NOT EXISTS post_mentions (
  post_id TEXT NOT NULL,
  mention_key TEXT NOT NULL,
  mentioned_user_id TEXT NOT NULL,
  PRIMARY KEY (post_id, mention_key)
);

CREATE INDEX IF NOT EXISTS post_mentions_post_idx
  ON post_mentions(post_id);

CREATE INDEX IF NOT EXISTS post_mentions_user_idx
  ON post_mentions(mentioned_user_id);
