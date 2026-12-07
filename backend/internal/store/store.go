package store

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed migrations/*.sql
var migrations embed.FS

type Store struct{ Pool *pgxpool.Pool }

func Open(ctx context.Context, databaseURL string) (*Store, error) {
	config, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, err
	}
	config.MaxConns = min(config.MaxConns, 24)
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		return nil, err
	}
	s := &Store{Pool: pool}
	if err := s.migrate(ctx); err != nil {
		pool.Close()
		return nil, err
	}
	return s, nil
}

func (s *Store) migrate(ctx context.Context) error {
	return pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(59133631)"); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `CREATE TABLE IF NOT EXISTS go_schema_migrations
			(name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`); err != nil {
			return err
		}
		files, err := fs.Glob(migrations, "migrations/*.sql")
		if err != nil {
			return err
		}
		for _, name := range files {
			var applied bool
			if err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM go_schema_migrations WHERE name=$1)", name).Scan(&applied); err != nil {
				return err
			}
			if applied {
				continue
			}
			sql, err := migrations.ReadFile(name)
			if err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, string(sql)); err != nil {
				return fmt.Errorf("apply %s: %w", name, err)
			}
			if _, err := tx.Exec(ctx, "INSERT INTO go_schema_migrations (name) VALUES ($1)", name); err != nil {
				return err
			}
		}
		return nil
	})
}

func UniqueViolation(err error) bool {
	var conflict *pgconn.PgError
	return errors.As(err, &conflict) && conflict.Code == "23505"
}

func (s *Store) WithLobby(ctx context.Context, update func(pgx.Tx, json.RawMessage) (any, error)) error {
	return pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		var raw json.RawMessage
		if err := tx.QueryRow(ctx, "SELECT payload FROM matchmaking_state WHERE singleton FOR UPDATE").Scan(&raw); err != nil {
			return err
		}
		next, err := update(tx, raw)
		if err != nil || next == nil {
			return err
		}
		_, err = tx.Exec(ctx, "UPDATE matchmaking_state SET payload=$1 WHERE singleton", next)
		return err
	})
}

func (s *Store) Lobby(ctx context.Context) (json.RawMessage, error) {
	var data json.RawMessage
	err := s.Pool.QueryRow(ctx, "SELECT payload FROM matchmaking_state WHERE singleton").Scan(&data)
	return data, err
}

func (s *Store) Revoke(ctx context.Context, digest []byte, expiresAt time.Time) error {
	return pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "DELETE FROM revoked_sessions WHERE expires_at < now()"); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, "INSERT INTO revoked_sessions VALUES ($1,$2) ON CONFLICT DO NOTHING", digest, expiresAt)
		return err
	})
}

func (s *Store) Revoked(ctx context.Context, digest []byte) (bool, error) {
	var result bool
	err := s.Pool.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM revoked_sessions WHERE token_digest=$1)", digest).Scan(&result)
	return result, err
}
