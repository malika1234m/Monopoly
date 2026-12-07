package store

import (
	"context"
	"time"
)

type Summary struct {
	ID           string     `json:"id"`
	Mode         string     `json:"mode"`
	Region       string     `json:"region"`
	Status       string     `json:"status"`
	PlayerCount  int        `json:"playerCount"`
	TurnCount    int        `json:"turnCount"`
	DurationSec  int        `json:"durationSec"`
	WinnerUserID *string    `json:"winnerUserId"`
	WinnerName   *string    `json:"winnerName"`
	StartedAt    time.Time  `json:"startedAt"`
	EndedAt      *time.Time `json:"endedAt"`
}

func (s *Store) History(ctx context.Context, user string, limit int) ([]Summary, error) {
	rows, err := s.Pool.Query(ctx, `SELECT m.id,m.mode,m.region,m.status,m.player_count,m.turn_count,m.duration_sec,
		m.winner_user_id,u.username,m.started_at,m.ended_at
		FROM matches m LEFT JOIN users u ON m.winner_user_id=u.id
		WHERE ($1='' AND m.status='completed') OR ($1<>'' AND EXISTS
		(SELECT 1 FROM match_players p WHERE p.match_id=m.id AND p.user_id=$1))
		ORDER BY COALESCE(m.ended_at,m.started_at) DESC,m.id LIMIT $2`, user, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []Summary{}
	for rows.Next() {
		var item Summary
		if err := rows.Scan(&item.ID, &item.Mode, &item.Region, &item.Status, &item.PlayerCount, &item.TurnCount,
			&item.DurationSec, &item.WinnerUserID, &item.WinnerName, &item.StartedAt, &item.EndedAt); err != nil {
			return nil, err
		}
		result = append(result, item)
	}
	return result, rows.Err()
}

type Leader struct {
	Rank          int     `json:"rank"`
	UserID        string  `json:"userId"`
	Username      string  `json:"username"`
	Avatar        string  `json:"avatar"`
	EloRating     int     `json:"eloRating"`
	Level         int     `json:"level"`
	GamesPlayed   int     `json:"gamesPlayed"`
	Wins          int     `json:"wins"`
	Losses        int     `json:"losses"`
	WinRate       float64 `json:"winRate"`
	TotalNetWorth int64   `json:"totalNetWorth"`
}

func (s *Store) Leaderboard(ctx context.Context, period string, limit int) ([]Leader, error) {
	query := `SELECT id,username,avatar,elo_rating,level,games_played,wins,losses,total_net_worth FROM users
		WHERE games_played>0 AND NOT is_banned ORDER BY elo_rating DESC,wins DESC,total_net_worth DESC,id LIMIT $1`
	args := []any{limit}
	switch period {
	case "weekly", "monthly":
		days := 7
		if period == "monthly" {
			days = 30
		}
		query = `SELECT u.id,u.username,u.avatar,u.elo_rating,u.level,count(*),
			count(*) FILTER (WHERE p.won),count(*) FILTER (WHERE NOT p.won),sum(p.final_net_worth)
			FROM match_players p JOIN users u ON p.user_id=u.id
			WHERE p.ended_at >= now()-make_interval(days => $2) AND NOT p.is_ai AND NOT u.is_banned
			GROUP BY u.id ORDER BY count(*) FILTER (WHERE p.won) DESC,u.elo_rating DESC,sum(p.final_net_worth) DESC,u.id LIMIT $1`
		args = append(args, days)
	}
	rows, err := s.Pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []Leader{}
	for rows.Next() {
		var item Leader
		if err := rows.Scan(&item.UserID, &item.Username, &item.Avatar, &item.EloRating, &item.Level, &item.GamesPlayed, &item.Wins, &item.Losses, &item.TotalNetWorth); err != nil {
			return nil, err
		}
		item.Rank = len(result) + 1
		item.WinRate = winRate(item.Wins, item.GamesPlayed)
		result = append(result, item)
	}
	return result, rows.Err()
}

func (s *Store) Counts(ctx context.Context) (map[string]int, error) {
	var users, active, completed int
	err := s.Pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM users),
		count(*) FILTER (WHERE status='active'),count(*) FILTER (WHERE status='completed') FROM matches`).Scan(&users, &active, &completed)
	return map[string]int{"totalUsers": users, "completedMatches": completed, "activeMatches": active}, err
}
