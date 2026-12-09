package store

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"time"

	"github.com/jackc/pgx/v5"
)

type User struct {
	ID                string    `json:"id"`
	Username          string    `json:"username"`
	Email             *string   `json:"email"`
	PasswordHash      *string   `json:"-"`
	IsGuest           bool      `json:"isGuest"`
	Avatar            string    `json:"avatar"`
	PreferredToken    string    `json:"preferredToken"`
	PreferredRegion   string    `json:"preferredRegion"`
	EloRating         int       `json:"eloRating"`
	XP                int       `json:"xp"`
	Level             int       `json:"level"`
	GamesPlayed       int       `json:"gamesPlayed"`
	Wins              int       `json:"wins"`
	Losses            int       `json:"losses"`
	WinRate           float64   `json:"winRate"`
	TotalNetWorth     int64     `json:"totalNetWorth"`
	UnlockedCosmetics []string  `json:"unlockedCosmetics"`
	Achievements      []string  `json:"achievements"`
	IsBanned          bool      `json:"-"`
	CreatedAt         time.Time `json:"createdAt"`
}

const userCols = `id,username,email,password_hash,is_guest,avatar,preferred_token,preferred_region,
	elo_rating,xp,level,games_played,wins,losses,total_net_worth,unlocked_cosmetics,achievements,is_banned,created_at`

var ErrUsernameTaken = errors.New("display name already in use")

func winRate(wins, games int) float64 {
	if games == 0 {
		return 0
	}
	return math.Round(1000*float64(wins)/float64(games)) / 10
}

func scanUser(row pgx.Row) (User, error) {
	var u User
	var cosmetics, achievements string
	err := row.Scan(&u.ID, &u.Username, &u.Email, &u.PasswordHash, &u.IsGuest, &u.Avatar, &u.PreferredToken, &u.PreferredRegion,
		&u.EloRating, &u.XP, &u.Level, &u.GamesPlayed, &u.Wins, &u.Losses, &u.TotalNetWorth, &cosmetics, &achievements, &u.IsBanned, &u.CreatedAt)
	if err != nil {
		return u, err
	}
	u.UnlockedCosmetics, u.Achievements = []string{"classic-emerald"}, []string{}
	if err := json.Unmarshal([]byte(cosmetics), &u.UnlockedCosmetics); err != nil {
		return u, err
	}
	if err := json.Unmarshal([]byte(achievements), &u.Achievements); err != nil {
		return u, err
	}
	u.WinRate = winRate(u.Wins, u.GamesPlayed)
	return u, nil
}

func (s *Store) User(ctx context.Context, id string) (User, error) {
	return scanUser(s.Pool.QueryRow(ctx, "SELECT "+userCols+" FROM users WHERE id=$1", id))
}
func (s *Store) LoginUser(ctx context.Context, identifier string) (User, error) {
	return scanUser(s.Pool.QueryRow(ctx, `SELECT `+userCols+` FROM users
		WHERE lower(email)=lower($1) OR lower(username)=lower($1)
		ORDER BY (lower(email)=lower($1)) DESC NULLS LAST, (email=$1) DESC NULLS LAST, (username=$1) DESC, id LIMIT 1`, identifier))
}

// Serialize name changes without requiring existing accounts with case variants to be renamed.
func reserveUsername(ctx context.Context, tx pgx.Tx, id, username string) error {
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended('username:' || lower($1),0))`, username); err != nil {
		return err
	}
	var taken bool
	err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM users WHERE lower(username)=lower($1) AND id<>$2)`, username, id).Scan(&taken)
	if taken {
		return ErrUsernameTaken
	}
	return err
}

func (s *Store) CreateUser(ctx context.Context, u User) (created User, err error) {
	err = pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		if err := reserveUsername(ctx, tx, u.ID, u.Username); err != nil {
			return err
		}
		var err error
		created, err = scanUser(tx.QueryRow(ctx, `INSERT INTO users
			(id,username,email,password_hash,is_guest,avatar,preferred_token,preferred_region)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING `+userCols,
			u.ID, u.Username, u.Email, u.PasswordHash, u.IsGuest, u.Avatar, u.PreferredToken, u.PreferredRegion))
		return err
	})
	return created, err
}

func (s *Store) UpdateUser(ctx context.Context, id string, username, avatar, token, region *string) (updated User, err error) {
	err = pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		if username != nil {
			var current string
			if err := tx.QueryRow(ctx, "SELECT username FROM users WHERE id=$1 FOR UPDATE", id).Scan(&current); err != nil {
				return err
			}
			if current != *username {
				if err := reserveUsername(ctx, tx, id, *username); err != nil {
					return err
				}
			}
		}
		var err error
		updated, err = scanUser(tx.QueryRow(ctx, `UPDATE users SET username=COALESCE($2,username),
			avatar=COALESCE($3,avatar),preferred_token=COALESCE($4,preferred_token),
			preferred_region=COALESCE($5,preferred_region),updated_at=now() WHERE id=$1 RETURNING `+userCols,
			id, username, avatar, token, region))
		return err
	})
	return updated, err
}

func (s *Store) Blocks(ctx context.Context, id string) ([]string, error) {
	rows, err := s.Pool.Query(ctx, "SELECT blocked_id FROM user_blocks WHERE blocker_id=$1 ORDER BY created_at", id)
	if err != nil {
		return nil, err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if ids == nil {
		ids = []string{}
	}
	return ids, err
}

func (s *Store) Block(ctx context.Context, id, target string, block bool) error {
	if block {
		_, err := s.Pool.Exec(ctx, "INSERT INTO user_blocks(blocker_id,blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", id, target)
		return err
	}
	_, err := s.Pool.Exec(ctx, "DELETE FROM user_blocks WHERE blocker_id=$1 AND blocked_id=$2", id, target)
	return err
}

func (s *Store) Report(ctx context.Context, id, reporter, target string, match *string, reason, details string) error {
	_, err := s.Pool.Exec(ctx, `INSERT INTO moderation_reports(id,reporter_id,reported_user_id,match_id,reason,details)
		VALUES ($1,$2,$3,$4,$5,$6)`, id, reporter, target, match, reason, details)
	return err
}

type Chat struct {
	ID        string    `json:"id"`
	Channel   string    `json:"channel"`
	UserID    string    `json:"userId"`
	Username  string    `json:"username"`
	Body      string    `json:"body"`
	CreatedAt time.Time `json:"createdAt"`
}

func (s *Store) SaveChat(ctx context.Context, msg Chat) (Chat, error) {
	err := s.Pool.QueryRow(ctx, `INSERT INTO chat_messages(id,channel,user_id,username,body)
		VALUES($1,$2,$3,$4,$5) RETURNING created_at`, msg.ID, msg.Channel, msg.UserID, msg.Username, msg.Body).Scan(&msg.CreatedAt)
	return msg, err
}

func (s *Store) ChatHistory(ctx context.Context, channel string) ([]Chat, error) {
	rows, err := s.Pool.Query(ctx, `SELECT * FROM (
		SELECT id,channel,user_id,username,body,created_at FROM chat_messages WHERE channel=$1
		ORDER BY created_at DESC,id DESC LIMIT 50) recent ORDER BY created_at,id`, channel)
	if err != nil {
		return nil, err
	}
	history := []Chat{}
	defer rows.Close()
	for rows.Next() {
		var m Chat
		if err := rows.Scan(&m.ID, &m.Channel, &m.UserID, &m.Username, &m.Body, &m.CreatedAt); err != nil {
			return nil, err
		}
		history = append(history, m)
	}
	return history, rows.Err()
}
