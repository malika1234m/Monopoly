package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/malika1234m/Monopoly/backend/internal/auth"
	"github.com/malika1234m/Monopoly/backend/internal/game"
	"github.com/malika1234m/Monopoly/backend/internal/matchmaking"
	"github.com/malika1234m/Monopoly/backend/internal/store"
)

func (s *Server) readLobby(ctx context.Context) (*matchmaking.Lobby, error) {
	raw, err := s.DB.Lobby(ctx)
	if err != nil {
		return nil, err
	}
	var l matchmaking.Lobby
	err = json.Unmarshal(raw, &l)
	return &l, err
}

func (s *Server) lobbyTx(ctx context.Context, update func(pgx.Tx, *matchmaking.Lobby) error) error {
	return s.DB.WithLobby(ctx, func(tx pgx.Tx, raw json.RawMessage) (any, error) {
		var lobby matchmaking.Lobby
		if err := json.Unmarshal(raw, &lobby); err != nil {
			return nil, err
		}
		if err := update(tx, &lobby); err != nil {
			return nil, err
		}
		return lobby, nil
	})
}

func (s *Server) overview(ctx context.Context) (object, error) {
	counts, err := s.DB.Counts(ctx)
	if err != nil {
		return nil, err
	}
	lobby, err := s.readLobby(ctx)
	if err != nil {
		return nil, err
	}
	online, err := s.Bus.Online(ctx)
	if err != nil {
		return nil, err
	}
	queue := lobby.Counts()
	return object{"onlinePlayers": len(online), "queueBreakdown": queue, "queuedPlayers": queue["total"],
		"activeMatches": counts["activeMatches"], "completedMatches": counts["completedMatches"], "totalUsers": counts["totalUsers"]}, nil
}

var botNames = []string{"Atlas Bot", "Vanguard AI", "Meridian Bot", "Civic AI", "Harbor Bot", "Ember AI", "Sovereign Bot"}

func validDifficulty(difficulty string) bool {
	switch difficulty {
	case "easy", "medium", "hard":
		return true
	}
	return false
}

func (s *Server) createMatch(ctx context.Context, tx pgx.Tx, members []matchmaking.Member, bots int, difficulty, mode, region string) (*game.State, error) {
	setups := make([]game.PlayerSetup, 0, len(members)+bots)
	for _, m := range members {
		setups = append(setups, game.PlayerSetup{ID: auth.ID("p"), UserID: m.UserID, Name: m.Username, Avatar: m.Avatar, Token: m.Token})
	}
	for i := range bots {
		setups = append(setups, game.PlayerSetup{ID: auth.ID("p"), UserID: auth.ID("ai"), Name: botNames[i], IsAI: true, AIDifficulty: difficulty})
	}
	state, err := game.New(auth.ID("m"), mode, game.Rules(mode), setups, s.RNG, time.Now())
	if err != nil {
		return nil, err
	}
	if err := store.CreateMatch(ctx, tx, state, region); err != nil {
		return nil, err
	}
	return state, nil
}

func (s *Server) aiMatch(w http.ResponseWriter, r *http.Request) {
	u, ok := s.require(w, r)
	if !ok {
		return
	}
	input := struct {
		Count      int    `json:"aiCount"`
		Difficulty string `json:"difficulty"`
		Preset     string `json:"preset"`
	}{3, "medium", "classic"}
	if r.ContentLength != 0 && !decode(w, r, &input) {
		return
	}
	if input.Preset != "classic" && input.Preset != "quick" || input.Count < 1 || input.Count >= game.Rules(input.Preset).MaxPlayers || !validDifficulty(input.Difficulty) {
		fail(w, 400, "invalid AI match configuration")
		return
	}
	mode := "ai"
	if input.Preset == "quick" {
		mode = "quick"
	}
	var state *game.State
	var lobby *matchmaking.Lobby
	var canceled []matchmaking.Member
	err := s.lobbyTx(r.Context(), func(tx pgx.Tx, l *matchmaking.Lobby) error {
		lobby, canceled = l, l.Cancel(u.ID)
		var err error
		state, err = s.createMatch(r.Context(), tx, []matchmaking.Member{matchmaking.UserMember(u)}, input.Count, input.Difficulty, mode, u.PreferredRegion)
		return err
	})
	if errors.Is(err, store.ErrActiveSeat) {
		fail(w, 409, err.Error())
		return
	}
	if err != nil {
		s.failed(w, err)
		return
	}
	s.notifyLobby(r.Context(), lobby, canceled)
	reply(w, 201, object{"matchId": state.MatchID, "state": clientSnapshot(state)})
}

func (s *Server) notifyLobby(ctx context.Context, l *matchmaking.Lobby, members []matchmaking.Member) {
	now := time.Now()
	for _, member := range members {
		room := "user:" + member.UserID
		s.Bus.Emit(ctx, room, "queue:status", l.Status(member.UserID, now))
		s.Bus.Emit(ctx, room, "party:update", object{"party": l.Party(member.UserID)})
	}
}

func (s *Server) notifyFound(ctx context.Context, state *game.State, region string) {
	players := make([]object, 0, len(state.Players))
	for _, p := range state.Players {
		players = append(players, object{"id": p.ID, "name": p.Name, "token": p.Token, "isAI": p.IsAI})
	}
	for _, p := range state.Players {
		if p.IsAI {
			continue
		}
		s.Bus.Emit(ctx, "user:"+p.UserID, "match:found", object{"matchId": state.MatchID, "mode": state.Mode, "region": region, "players": players})
	}
}

func (s *Server) runQueue(ctx context.Context, online map[string]bool) error {
	var state *game.State
	var region string
	var lobby *matchmaking.Lobby
	var changed []matchmaking.Member
	err := s.lobbyTx(ctx, func(tx pgx.Tx, l *matchmaking.Lobby) error {
		lobby = l
		now := time.Now()
		for _, ticket := range append([]*matchmaking.Ticket{}, l.Tickets...) {
			if now.Sub(time.UnixMilli(ticket.EnqueuedAt)) > 10*time.Minute {
				changed = append(changed, l.Cancel(ticket.Members[0].UserID)...)
				continue
			}
			allOnline := true
			canceled := false
			for _, member := range ticket.Members {
				allOnline = allOnline && online[member.UserID]
				var seated bool
				err := tx.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM active_seats WHERE user_id=$1)", member.UserID).Scan(&seated)
				if err != nil {
					return err
				}
				if seated {
					changed = append(changed, l.Cancel(member.UserID)...)
					canceled = true
					break
				}
			}
			if canceled {
				continue
			}
			if allOnline {
				ticket.OfflineAt = 0
			} else if ticket.OfflineAt == 0 {
				ticket.OfflineAt = now.UnixMilli()
			} else if now.Sub(time.UnixMilli(ticket.OfflineAt)) >= s.Config.ReconnectGrace {
				changed = append(changed, l.Cancel(ticket.Members[0].UserID)...)
			}
		}
		matched := l.Ready(now, s.Config.QuickWait, s.Config.OnlineWait)
		if len(matched) == 0 {
			return nil
		}
		var humans []matchmaking.Member
		region = matched[0].Region
		mode := matched[0].Mode
		for _, ticket := range matched {
			humans = append(humans, ticket.Members...)
			if ticket.Region != region {
				region = "global"
			}
			if ticket.PartyID != "" && mode == "online" {
				mode = "friends_public"
			}
			changed = append(changed, l.Cancel(ticket.Members[0].UserID)...)
		}
		var err error
		state, err = s.createMatch(ctx, tx, humans, 0, "medium", mode, region)
		return err
	})
	if err != nil {
		return err
	}
	s.notifyLobby(ctx, lobby, changed)
	if state != nil {
		s.notifyFound(ctx, state, region)
	}
	return nil
}

func (s *Server) lobbyCommand(ctx context.Context, u store.User, event string, in lobbyInput) (object, error) {
	result := object{"ok": true}
	var present []matchmaking.Member
	var lobby *matchmaking.Lobby
	var created *game.State
	var region string
	err := s.lobbyTx(ctx, func(tx pgx.Tx, l *matchmaking.Lobby) error {
		lobby = l
		member := matchmaking.UserMember(u)
		party := l.Party(u.ID)
		mode := in.Mode
		if mode == "" {
			mode = "online"
		}
		region = in.Region
		if region == "" {
			region = u.PreferredRegion
		}
		if mode != "online" && mode != "quick" || !matchmaking.ValidRegion(region) {
			return errors.New("invalid queue settings")
		}
		switch event {
		case "queue:join", "party:queue":
			if event == "party:queue" && party != nil {
				region = party.Region
				if in.Mode == "" {
					mode = party.Mode
				}
			}
			ticket, err := l.Queue(member, mode, region, event == "party:queue", time.Now())
			if err != nil {
				return err
			}
			for _, m := range ticket.Members {
				var seated bool
				if err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM active_seats WHERE user_id=$1)", m.UserID).Scan(&seated); err != nil {
					return err
				}
				if seated {
					return store.ErrActiveSeat
				}
			}
			present = ticket.Members
			result["status"] = l.Status(u.ID, time.Now())
		case "queue:cancel":
			present = l.Cancel(u.ID)
			if len(present) == 0 {
				present = []matchmaking.Member{member}
			}
		case "party:create":
			if l.Party(u.ID) != nil || l.Ticket(u.ID) != nil {
				return errors.New("leave your current party or queue first")
			}
			party = l.Create(member, region, mode, time.Now())
			present = party.Members
			result["party"] = party
		case "party:join":
			party, err := l.JoinParty(member, in.Code)
			if err != nil {
				return err
			}
			present = party.Members
			result["party"] = party
		case "party:leave":
			_, peers := l.Leave(u.ID)
			present = append([]matchmaking.Member{member}, peers...)
		case "queue:launch_with_ai":
			ticket := l.Ticket(u.ID)
			if ticket == nil || (party != nil && party.LeaderID != u.ID) {
				return errors.New("only a queued player or party leader may launch with AI")
			}
			if ticket.OfflineAt != 0 {
				return errors.New("wait for all party members to reconnect")
			}
			region, mode = ticket.Region, ticket.Mode
			if ticket.PartyID != "" && mode == "online" {
				mode = "friends_public"
			}
			difficulty := in.Difficulty
			if difficulty == "" {
				difficulty = "medium"
			}
			if !validDifficulty(difficulty) {
				return errors.New("invalid AI difficulty")
			}
			present = l.Cancel(u.ID)
			var err error
			created, err = s.createMatch(ctx, tx, present, max(0, 4-len(present)), difficulty, mode, region)
			if err != nil {
				return err
			}
			result["matchId"] = created.MatchID
		default:
			return fmt.Errorf("unknown lobby event")
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	s.notifyLobby(ctx, lobby, present)
	if created != nil {
		s.notifyFound(ctx, created, region)
	}
	return result, nil
}
