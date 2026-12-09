CREATE TABLE IF NOT EXISTS match_commands (
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    action_id TEXT NOT NULL,
    state_version INTEGER NOT NULL,
    PRIMARY KEY (match_id, user_id, action_id)
);

CREATE TABLE IF NOT EXISTS match_events (
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    sequence INTEGER NOT NULL,
    event_json JSONB NOT NULL,
    PRIMARY KEY (match_id, version, sequence)
);

CREATE TABLE IF NOT EXISTS active_seats (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE
);

INSERT INTO active_seats(user_id, match_id)
SELECT DISTINCT ON (p.user_id) p.user_id, p.match_id
FROM match_players p JOIN matches m ON m.id=p.match_id JOIN users u ON u.id=p.user_id
WHERE m.status='active' AND NOT p.is_ai
ORDER BY p.user_id, m.started_at DESC, m.id DESC
ON CONFLICT (user_id) DO NOTHING;

CREATE INDEX IF NOT EXISTS idx_active_seats_match ON active_seats (match_id);

CREATE TABLE IF NOT EXISTS matchmaking_state (
    singleton BOOLEAN PRIMARY KEY CHECK (singleton),
    payload JSONB NOT NULL
);
INSERT INTO matchmaking_state VALUES (TRUE, '{}') ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS revoked_sessions (
    token_digest BYTEA PRIMARY KEY,
    expires_at TIMESTAMPTZ NOT NULL
);
