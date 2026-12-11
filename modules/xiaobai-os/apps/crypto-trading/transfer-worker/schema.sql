CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS transfers (
    id TEXT PRIMARY KEY NOT NULL,
    sender_id TEXT NOT NULL REFERENCES accounts(id),
    recipient_id TEXT NOT NULL REFERENCES accounts(id),
    quantity TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    received_at INTEGER,
    claim_token TEXT
) STRICT;

CREATE INDEX IF NOT EXISTS transfers_pending_recipient
    ON transfers(recipient_id, created_at, id)
    WHERE received_at IS NULL;
