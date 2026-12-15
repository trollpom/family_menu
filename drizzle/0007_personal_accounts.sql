CREATE TABLE fm_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('user','admin')),
  credential TEXT NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL,
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  CHECK ((role = 'admin') = (id = 'netlify-owner'))
);
CREATE TABLE fm_sessions (
  hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  guest INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX fm_sessions_owner ON fm_sessions(user_id);
CREATE INDEX fm_sessions_expiry ON fm_sessions(expires);
CREATE TABLE fm_challenges (
  hash TEXT PRIMARY KEY NOT NULL,
  purpose TEXT NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  challenge TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE TABLE fm_corrections (
  id TEXT PRIMARY KEY NOT NULL,
  changes TEXT NOT NULL
);
