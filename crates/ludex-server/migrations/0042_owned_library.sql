-- Games a user owns on an external store (Steam, Epic), synced on demand.
-- Index rows only: they are not server games and hold no credential.
CREATE TABLE IF NOT EXISTS owned_games (
    user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source           TEXT NOT NULL,
    external_id      TEXT NOT NULL,
    title            TEXT NOT NULL,
    playtime_minutes INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, source, external_id)
);

CREATE TABLE IF NOT EXISTS owned_accounts (
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source     TEXT NOT NULL,
    account_id TEXT,
    synced_at  TEXT NOT NULL,
    PRIMARY KEY (user_id, source)
);
