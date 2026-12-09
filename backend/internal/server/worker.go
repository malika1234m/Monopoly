package server

import (
	"context"
	"time"

	"github.com/malika1234m/Monopoly/backend/internal/game"
	"github.com/malika1234m/Monopoly/backend/internal/store"
)

func (s *Server) worker() {
	ticker := time.NewTicker(s.Config.Tick)
	defer ticker.Stop()
	var lastLobby, lastStats, lastPulse time.Time
	for {
		select {
		case <-s.ctx.Done():
			return
		case now := <-ticker.C:
			ctx, stop := context.WithTimeout(s.ctx, 4*time.Second)
			if now.Sub(lastPulse) >= 8*time.Second {
				s.connections.Range(func(k, v any) bool {
					_ = s.Bus.Heartbeat(ctx, v.(string), k.(string))
					return true
				})
				lastPulse = now
			}
			online, err := s.Bus.Online(ctx)
			if err != nil {
				s.Log.Warn("read presence", "error", err)
				stop()
				continue
			}
			if now.Sub(lastLobby) >= time.Second {
				if err := s.runQueue(ctx, online); err != nil {
					s.Log.Warn("matchmaking tick", "error", err)
				}
				lastLobby = now
			}
			ids, err := s.DB.ActiveIDs(ctx)
			if err != nil {
				s.Log.Warn("find active games", "error", err)
			}
			for _, id := range ids {
				var changedPresence []object
				change, err := s.DB.Apply(ctx, id, "", "", func(state *game.State) ([]game.Event, error) {
					if state.Phase == game.GameOver {
						return nil, nil
					}
					changed := false
					for _, p := range state.Players {
						if p.IsAI || p.Bankrupt {
							continue
						}
						connected := online[p.UserID]
						wasConnected, wasTakeover := p.IsConnected, p.AITakeover
						if connected != p.IsConnected {
							p.IsConnected = connected
							changed = true
							if connected {
								p.DisconnectedAt = nil
								p.AITakeover = false
							} else {
								ms := now.UnixMilli()
								p.DisconnectedAt = &ms
							}
						}
						if !connected && !p.AITakeover && p.DisconnectedAt != nil && now.Sub(time.UnixMilli(*p.DisconnectedAt)) >= s.Config.ReconnectGrace {
							p.AITakeover = true
							changed = true
						}
						if wasConnected != p.IsConnected || wasTakeover != p.AITakeover {
							changedPresence = append(changedPresence, object{"playerId": p.ID, "userId": p.UserID, "isConnected": p.IsConnected, "aiTakeover": p.AITakeover})
						}
					}
					if events := game.ExpireTrades(state, now); len(events) > 0 {
						return events, nil
					}
					if a := game.AutomaticAction(state, now, s.Config.AIThink); a != nil {
						return game.Apply(state, *a, s.RNG, now)
					}
					if changed {
						state.Version++
					}
					return nil, nil
				})
				if err != nil {
					s.Log.Warn("automate match", "matchId", id, "error", err)
					continue
				}
				s.broadcast(ctx, change)
				for _, presence := range changedPresence {
					s.Bus.Emit(ctx, "match:"+id, "match:player_status", presence)
				}
			}
			if now.Sub(lastStats) >= 3*time.Second {
				if stats, err := s.overview(ctx); err == nil {
					s.Bus.Emit(ctx, "lobby", "lobby:stats", stats)
				}
				if lobby, err := s.readLobby(ctx); err == nil {
					for _, ticket := range lobby.Tickets {
						for _, member := range ticket.Members {
							s.Bus.Emit(ctx, "user:"+member.UserID, "queue:status", lobby.Status(member.UserID, now))
						}
					}
				}
				lastStats = now
			}
			stop()
		}
	}
}

func (s *Server) broadcast(ctx context.Context, change *store.MatchChange) {
	if change == nil {
		return
	}
	state := change.State
	s.Bus.Emit(ctx, "match:"+state.MatchID, "match:state", object{"state": clientSnapshot(state), "newEvents": change.NewEvents})
	for _, e := range change.NewEvents {
		switch e.Type {
		case "TURN_ENDED":
			p := state.Players[state.CurrentPlayerIndex]
			if !p.IsAI && state.Phase != game.GameOver {
				s.Bus.Emit(ctx, "user:"+p.UserID, "notification", object{"matchId": state.MatchID, "type": "your_turn", "message": "It's your turn to roll!"})
			}
		case "TRADE_PROPOSED":
			if p := state.Player(e.TargetID); p != nil && !p.IsAI {
				s.Bus.Emit(ctx, "user:"+p.UserID, "notification", object{"matchId": state.MatchID, "type": "trade_proposal", "message": e.Message})
			}
		}
	}
}
