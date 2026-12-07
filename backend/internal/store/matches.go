package store

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/malika1234m/Monopoly/backend/internal/game"
)

var ErrActiveSeat = errors.New("a player already has an active match")

func CreateMatch(ctx context.Context, tx pgx.Tx, state *game.State, region string) error {
	rules, err := json.Marshal(state.Ruleset)
	if err != nil {
		return err
	}
	data, err := json.Marshal(state)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `INSERT INTO matches (id,mode,region,ruleset_json,state_json,player_count,started_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7)`, state.MatchID, state.Mode, region, string(rules), string(data), len(state.Players), time.UnixMilli(state.StartedAt))
	if err != nil {
		return err
	}
	humans := make([]string, 0, len(state.Players))
	for _, p := range state.Players {
		if !p.IsAI {
			humans = append(humans, p.UserID)
		}
		_, err = tx.Exec(ctx, `INSERT INTO match_players(match_id,user_id,player_id,display_name,token,is_ai) VALUES ($1,$2,$3,$4,$5,$6)`,
			state.MatchID, p.UserID, p.ID, p.Name, p.Token, p.IsAI)
		if err != nil {
			return err
		}
	}
	slices.Sort(humans)
	for _, id := range humans {
		_, err = tx.Exec(ctx, "INSERT INTO active_seats(user_id,match_id) VALUES($1,$2)", id, state.MatchID)
		if UniqueViolation(err) {
			return ErrActiveSeat
		}
		if err != nil {
			return err
		}
	}
	return appendEvents(ctx, tx, state, state.Events)
}

func (s *Store) ActiveMatch(ctx context.Context, id string) (*string, error) {
	var match string
	err := s.Pool.QueryRow(ctx, "SELECT match_id FROM active_seats WHERE user_id=$1", id).Scan(&match)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return &match, err
}

func scanState(row pgx.Row) (*game.State, error) {
	var data string
	if err := row.Scan(&data); err != nil {
		return nil, err
	}
	var state game.State
	if err := json.Unmarshal([]byte(data), &state); err != nil {
		return nil, err
	}
	return &state, nil
}

func (s *Store) Match(ctx context.Context, id string) (*game.State, error) {
	return scanState(s.Pool.QueryRow(ctx, "SELECT state_json FROM matches WHERE id=$1", id))
}

func (s *Store) ActiveIDs(ctx context.Context) ([]string, error) {
	rows, err := s.Pool.Query(ctx, "SELECT id FROM matches WHERE status='active' ORDER BY started_at")
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

type MatchChange struct {
	State     *game.State  `json:"state"`
	NewEvents []game.Event `json:"newEvents"`
}

// Apply holds the database row lock through validation, journaling, results, and
// snapshot persistence. No network broadcast is performed in the transaction.
func (s *Store) Apply(ctx context.Context, matchID, userID, actionID string, update func(*game.State) ([]game.Event, error)) (*MatchChange, error) {
	var change *MatchChange
	err := pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		state, err := scanState(tx.QueryRow(ctx, "SELECT state_json FROM matches WHERE id=$1 FOR UPDATE", matchID))
		if err != nil {
			return err
		}
		if userID != "" && state.Member(userID) == nil {
			return pgx.ErrNoRows
		}
		if actionID != "" {
			var duplicate bool
			if err := tx.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM match_commands WHERE match_id=$1 AND user_id=$2 AND action_id=$3)", matchID, userID, actionID).Scan(&duplicate); err != nil {
				return err
			}
			if duplicate {
				return nil
			}
		}
		previous := state.Version
		events, err := update(state)
		if err != nil || state.Version == previous {
			return err
		}
		data, err := json.Marshal(state)
		if err != nil {
			return err
		}
		if _, err = tx.Exec(ctx, "UPDATE matches SET state_json=$2,turn_count=$3 WHERE id=$1", matchID, string(data), state.TurnNumber); err != nil {
			return err
		}
		if err = appendEvents(ctx, tx, state, events); err != nil {
			return err
		}
		if actionID != "" {
			if _, err = tx.Exec(ctx, "INSERT INTO match_commands VALUES($1,$2,$3,$4)", matchID, userID, actionID, state.Version); err != nil {
				return err
			}
		}
		if state.Phase == game.GameOver {
			if err = finalize(ctx, tx, state); err != nil {
				return err
			}
		}
		if events == nil {
			events = []game.Event{}
		}
		change = &MatchChange{state, events}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return change, nil
}

func appendEvents(ctx context.Context, tx pgx.Tx, state *game.State, events []game.Event) error {
	if len(events) == 0 {
		return nil
	}
	batch := &pgx.Batch{}
	for i, e := range events {
		batch.Queue("INSERT INTO match_events VALUES($1,$2,$3,$4)", state.MatchID, state.Version, i, e)
	}
	return tx.SendBatch(ctx, batch).Close()
}

func finalize(ctx context.Context, tx pgx.Tx, state *game.State) error {
	var winner *string
	if p := state.Player(string(state.WinnerID)); p != nil && !p.IsAI {
		winner = &p.UserID
	}
	ended := time.UnixMilli(*state.EndedAt)
	_, err := tx.Exec(ctx, `UPDATE matches SET status='completed',winner_user_id=$2,duration_sec=$3,ended_at=$4 WHERE id=$1`,
		state.MatchID, winner, (*state.EndedAt-state.StartedAt)/1000, ended)
	if err != nil {
		return err
	}

	users := map[string]User{}
	ordered := []string{}
	for _, p := range state.Players {
		if !p.IsAI {
			ordered = append(ordered, p.UserID)
		}
	}
	slices.Sort(ordered)
	for _, id := range ordered {
		user, err := scanUser(tx.QueryRow(ctx, "SELECT "+userCols+" FROM users WHERE id=$1 FOR UPDATE", id))
		if err != nil {
			return err
		}
		users[id] = user
	}
	for _, rank := range state.Rankings {
		p := state.Player(rank.PlayerID)
		won := rank.Rank == 1
		xp := 50 + p.Stats.PropertiesBought*8 + p.Stats.AuctionsWon*15 + p.Stats.TradesCompleted*20
		if won {
			xp += 70
		}
		delta := 0
		if !p.IsAI {
			delta = -4
			if won {
				delta = 8
			}
			if len(users) > 1 {
				var total float64
				for _, peer := range state.Rankings {
					if peer.UserID == p.UserID || state.Player(peer.PlayerID).IsAI {
						continue
					}
					expected := 1 / (1 + math.Pow(10, float64(users[peer.UserID].EloRating-users[p.UserID].EloRating)/400))
					score := 0.0
					if rank.Rank < peer.Rank {
						score = 1
					}
					total += math.Round(24 * (score - expected))
				}
				delta = int(math.Round(total / float64(len(users)-1)))
			}
		}
		stats, err := json.Marshal(p.Stats)
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE match_players SET final_rank=$3,final_net_worth=$4,won=$5,xp_earned=$6,elo_delta=$7,stats_json=$8,ended_at=$9
			WHERE match_id=$1 AND player_id=$2`, state.MatchID, p.ID, rank.Rank, rank.NetWorth, won, xp, delta, string(stats), ended)
		if err != nil {
			return err
		}
		if p.IsAI {
			continue
		}
		u := users[p.UserID]
		achievement := func(condition bool, name string) {
			if condition && !slices.Contains(u.Achievements, name) {
				u.Achievements = append(u.Achievements, name)
			}
		}
		cosmetic := func(condition bool, name string) {
			if condition && !slices.Contains(u.UnlockedCosmetics, name) {
				u.UnlockedCosmetics = append(u.UnlockedCosmetics, name)
			}
		}
		achievement(won, "first_victory")
		achievement(p.Stats.AuctionsWon >= 2, "auction_shark")
		achievement(p.Stats.TradesCompleted >= 2, "master_negotiator")
		achievement(p.Stats.HousesBuilt >= 5, "skyline_architect")
		achievement(rank.NetWorth >= 3500, "tycoon_elite")
		cosmetic(won, "midnight-brass")
		cosmetic(p.Stats.HousesBuilt >= 5, "royal-ivory")
		ach, err := json.Marshal(u.Achievements)
		if err != nil {
			return err
		}
		cos, err := json.Marshal(u.UnlockedCosmetics)
		if err != nil {
			return err
		}
		wins := 0
		if won {
			wins = 1
		}
		_, err = tx.Exec(ctx, `UPDATE users SET xp=xp+$2,elo_rating=greatest(400,elo_rating+$3),
			level=$4,games_played=games_played+1,wins=wins+$5,losses=losses+$6,total_net_worth=total_net_worth+$7,
			achievements=$8,unlocked_cosmetics=$9,updated_at=now() WHERE id=$1`, p.UserID, xp, delta,
			1+int(math.Sqrt(float64(u.XP+xp)/100)), wins, 1-wins, rank.NetWorth, string(ach), string(cos))
		if err != nil {
			return err
		}
	}
	_, err = tx.Exec(ctx, "DELETE FROM active_seats WHERE match_id=$1", state.MatchID)
	return err
}
