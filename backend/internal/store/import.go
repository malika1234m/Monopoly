package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"slices"

	"github.com/jackc/pgx/v5"
)

var importTables = []string{"users", "matches", "match_players", "chat_messages", "user_blocks", "moderation_reports"}

type importBatch struct {
	Table  string            `json:"table"`
	Rows   []json.RawMessage `json:"rows"`
	Counts map[string]int    `json:"counts"`
}

// ImportSQLite accepts batches from export-sqlite.py and commits only when the
// final manifest and inserted row counts agree. Conflicts abort the whole copy.
func (s *Store) ImportSQLite(ctx context.Context, input io.Reader) (map[string]int, error) {
	dec := json.NewDecoder(input)
	dec.DisallowUnknownFields()
	counts := make(map[string]int, len(importTables))
	for _, table := range importTables {
		counts[table] = 0
	}
	err := pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(59133631)"); err != nil {
			return err
		}
		lastTable := 0
		for {
			var batch importBatch
			if err := dec.Decode(&batch); err != nil {
				return fmt.Errorf("read SQLite export: %w", err)
			}
			if batch.Counts != nil {
				if batch.Table != "" || len(batch.Rows) > 0 || !maps.Equal(counts, batch.Counts) || dec.Decode(new(any)) != io.EOF {
					return errors.New("SQLite export manifest did not match the batch counts")
				}
				break
			}
			index := slices.Index(importTables, batch.Table)
			if index < lastTable || len(batch.Rows) == 0 || len(batch.Rows) > 100 {
				return errors.New("invalid or out-of-order SQLite batch")
			}
			lastTable = index
			records, err := json.Marshal(batch.Rows)
			if err != nil {
				return err
			}
			table := pgx.Identifier{batch.Table}.Sanitize()
			query := fmt.Sprintf("INSERT INTO %s SELECT * FROM json_populate_recordset(NULL::%s,$1::json)", table, table)
			result, err := tx.Exec(ctx, query, string(records))
			if err != nil {
				return fmt.Errorf("import %s: %w", batch.Table, err)
			}
			counts[batch.Table] += int(result.RowsAffected())
		}
		_, err := tx.Exec(ctx, `INSERT INTO active_seats(user_id,match_id)
			SELECT DISTINCT ON (p.user_id) p.user_id,p.match_id FROM match_players p
			JOIN matches m ON m.id=p.match_id JOIN users u ON u.id=p.user_id
			WHERE m.status='active' AND NOT p.is_ai
			ORDER BY p.user_id,m.started_at DESC,m.id DESC ON CONFLICT (user_id) DO NOTHING`)
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, backfillEvents)
		return err
	})
	return counts, err
}

const backfillEvents = `INSERT INTO match_events(match_id,version,sequence,event_json)
SELECT id, COALESCE((state_json::jsonb->>'version')::integer,1), counter-1,event
FROM matches CROSS JOIN LATERAL jsonb_array_elements(COALESCE(state_json::jsonb->'events','[]'::jsonb)) WITH ORDINALITY AS e(event,counter)
WHERE NOT EXISTS(SELECT 1 FROM match_events j WHERE j.match_id=matches.id)
ON CONFLICT DO NOTHING`
