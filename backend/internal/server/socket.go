package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"

	"github.com/jackc/pgx/v5"
	"github.com/malika1234m/Monopoly/backend/internal/auth"
	"github.com/malika1234m/Monopoly/backend/internal/game"
	"github.com/malika1234m/Monopoly/backend/internal/realtime"
	"github.com/malika1234m/Monopoly/backend/internal/store"
	io "github.com/zishang520/socket.io/v2/socket"
)

type credentials struct {
	raw    string
	userID string
}

type lobbyInput struct {
	Mode       string `json:"mode"`
	Region     string `json:"region"`
	Code       string `json:"code"`
	Difficulty string `json:"difficulty"`
}

type socketHandler func(context.Context, store.User, json.RawMessage) (object, error)

func (s *Server) socketSetup() {
	s.IO.Use(func(socket *io.Socket, next func(*io.ExtendedError)) {
		ctx, stop := context.WithTimeout(s.ctx, 4*time.Second)
		defer stop()
		ip := clientIP(socket.Request().Request(), s.Config.TrustedProxyCIDRs)
		if !s.withinLimit(ctx, "connect:"+ip, 45, time.Minute) {
			next(io.NewExtendedError("too many connection attempts", nil))
			return
		}
		authData, _ := socket.Handshake().Auth.(map[string]any)
		raw, _ := authData["token"].(string)
		u, _, err := s.Auth.Verify(ctx, raw)
		if err != nil {
			message := "authentication required"
			if !errors.Is(err, auth.ErrUnauthenticated) {
				message = "authentication temporarily unavailable"
			}
			next(io.NewExtendedError(message, nil))
			return
		}
		socket.SetData(credentials{raw, u.ID})
		s.socketHandlers(socket)
		next(nil)
	})
	_ = s.IO.On("connection", func(args ...any) {
		socket := args[0].(*io.Socket)
		session := socket.Data().(credentials)
		sid := string(socket.Id())
		socket.Join("lobby", io.Room("user:"+session.userID), io.Room(realtime.SessionRoom(auth.Digest(session.raw))))
		s.connections.Store(sid, session.userID)
		ctx, stop := context.WithTimeout(s.ctx, 4*time.Second)
		_ = s.Bus.Heartbeat(ctx, session.userID, sid)
		if lobby, err := s.readLobby(ctx); err == nil {
			_ = socket.Emit("queue:status", lobby.Status(session.userID, time.Now()))
			_ = socket.Emit("party:update", object{"party": lobby.Party(session.userID)})
		}
		ready := object{}
		if active, err := s.DB.ActiveMatch(ctx, session.userID); err == nil {
			ready["activeMatchId"] = active
			if active != nil {
				socket.Join(io.Room("match:" + *active))
			}
		}
		stop()
		_ = socket.On("disconnect", func(...any) {
			s.connections.Delete(sid)
			ctx, stop := context.WithTimeout(context.WithoutCancel(s.ctx), 2*time.Second)
			defer stop()
			_ = s.Bus.Disconnect(ctx, session.userID, sid)
		})
		// The Socket.IO library sends CONNECT before registering the namespace
		// on its client. This event tells the browser when it can send commands.
		_ = socket.Emit("session:ready", ready)
	})
}

func (s *Server) socketHandlers(socket *io.Socket) {
	for _, event := range []string{"queue:join", "queue:cancel", "queue:launch_with_ai", "party:create", "party:join", "party:leave", "party:queue"} {
		s.on(socket, event, 20, 10*time.Second, func(ctx context.Context, u store.User, raw json.RawMessage) (object, error) {
			var p lobbyInput
			if err := json.Unmarshal(raw, &p); err != nil {
				return nil, errors.New("invalid queue or party request")
			}
			result, err := s.lobbyCommand(ctx, u, event, p)
			if err != nil {
				return nil, publicError(err)
			}
			return result, nil
		})
	}
	s.on(socket, "match:join", 25, time.Minute, func(ctx context.Context, u store.User, raw json.RawMessage) (object, error) {
		payload := struct {
			MatchID string `json:"matchId"`
		}{}
		if json.Unmarshal(raw, &payload) != nil || len(payload.MatchID) > 80 {
			return nil, errUnavailable
		}
		state, err := s.memberState(ctx, payload.MatchID, u.ID)
		if err != nil {
			return nil, errUnavailable
		}
		channel := "match:" + state.MatchID
		socket.Join(io.Room(channel))
		latest, err := s.memberState(ctx, state.MatchID, u.ID)
		if err != nil {
			return nil, errUnavailable
		}
		if items, err := s.DB.ChatHistory(ctx, channel); err == nil {
			_ = socket.Emit("chat:history", object{"channel": channel, "messages": items})
		}
		return object{"ok": true, "state": clientSnapshot(latest)}, nil
	})
	s.on(socket, "match:action", 30, 5*time.Second, s.matchCommand)
	s.on(socket, "chat:history", 25, time.Minute, func(ctx context.Context, u store.User, raw json.RawMessage) (object, error) {
		p := struct {
			Channel string `json:"channel"`
		}{"global"}
		if err := json.Unmarshal(raw, &p); err != nil {
			return nil, errors.New("invalid chat channel")
		}
		if !s.chatAllowed(ctx, u.ID, p.Channel) {
			return nil, errUnavailable
		}
		items, err := s.DB.ChatHistory(ctx, p.Channel)
		if err != nil {
			return nil, publicError(err)
		}
		_ = socket.Emit("chat:history", object{"channel": p.Channel, "messages": items})
		return object{"ok": true, "messages": items}, nil
	})
	s.on(socket, "chat:send", 8, 10*time.Second, s.sendChat)
	s.on(socket, "match:reaction", 6, 10*time.Second, s.react)
}

func (s *Server) on(socket *io.Socket, event string, limit int, window time.Duration, handler socketHandler) {
	_ = socket.On(event, func(args ...any) {
		var ack io.Ack
		if len(args) > 0 {
			ack, _ = args[len(args)-1].(io.Ack)
			if ack != nil {
				args = args[:len(args)-1]
			}
		}
		respond := func(p object) {
			if ack != nil {
				ack([]any{p}, nil)
			}
		}
		reject := func(err error) { respond(object{"ok": false, "error": err.Error()}) }
		ctx, stop := context.WithTimeout(s.ctx, 5*time.Second)
		defer stop()
		session := socket.Data().(credentials)
		if !s.withinLimit(ctx, event+":"+session.userID, limit, window) {
			reject(errors.New("rate limit exceeded"))
			return
		}
		if len(args) > 1 {
			reject(errors.New("invalid event parameters"))
			return
		}
		raw := json.RawMessage("{}")
		if len(args) == 1 && args[0] != nil {
			data, err := json.Marshal(args[0])
			if err != nil || len(data) > 8192 {
				reject(errors.New("invalid event payload"))
				return
			}
			raw = data
		}
		user, _, err := s.Auth.Verify(ctx, session.raw)
		if err != nil {
			if errors.Is(err, auth.ErrUnauthenticated) {
				reject(err)
				socket.Disconnect(true)
			} else {
				reject(errors.New("authentication temporarily unavailable"))
			}
			return
		}
		result, err := handler(ctx, user, raw)
		if err != nil {
			reject(err)
			return
		}
		respond(result)
	})
}

func publicError(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return errUnavailable
	}
	var dbError interface{ SQLState() string }
	if errors.As(err, &dbError) || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return errors.New("request could not be completed")
	}
	return err
}

func (s *Server) matchCommand(ctx context.Context, u store.User, raw json.RawMessage) (object, error) {
	var payload struct {
		MatchID  string      `json:"matchId"`
		ActionID string      `json:"actionId"`
		Action   game.Action `json:"action"`
	}
	if json.Unmarshal(raw, &payload) != nil || len(payload.ActionID) == 0 || len(payload.ActionID) > 100 ||
		len(payload.MatchID) > 80 || len(payload.Action.Type) > 40 || payload.Action.Type == "FINALIZE_AUCTION" {
		return nil, errors.New("invalid game command")
	}
	var ruleError error
	change, err := s.DB.Apply(ctx, payload.MatchID, u.ID, payload.ActionID, func(state *game.State) ([]game.Event, error) {
		player := state.Member(u.ID)
		payload.Action.PlayerID = player.ID
		events, err := game.Apply(state, payload.Action, s.RNG, time.Now())
		ruleError = err
		return events, err
	})
	if err != nil {
		if ruleError != nil {
			return nil, ruleError
		}
		s.Log.Warn("game command failed", "matchId", payload.MatchID, "error", err)
		return nil, publicError(err)
	}
	if change != nil {
		s.commands.Add(1)
	}
	s.broadcast(ctx, change)
	return object{"ok": true}, nil
}

func (s *Server) chatAllowed(ctx context.Context, user, channel string) bool {
	if channel == "global" {
		return true
	}
	match, ok := strings.CutPrefix(channel, "match:")
	if !ok || len(match) > 80 {
		return false
	}
	_, err := s.memberState(ctx, match, user)
	return err == nil
}

func sanitize(text string) string {
	return strings.TrimSpace(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || r == '<' || r == '>' {
			return -1
		}
		return r
	}, text))
}

var nonAlphanumeric = regexp.MustCompile(`[^a-z0-9]`)
var blockedTerms = []string{"slur", "nigger", "faggot", "retard", "kys", "fuckyou", "shithead"}

func (s *Server) sendChat(ctx context.Context, u store.User, raw json.RawMessage) (object, error) {
	p := struct {
		Channel string `json:"channel"`
		Body    string `json:"body"`
	}{"global", ""}
	if json.Unmarshal(raw, &p) != nil || !s.chatAllowed(ctx, u.ID, p.Channel) {
		return nil, errors.New("chat channel unavailable")
	}
	text := sanitize(p.Body)
	if text == "" || len([]rune(text)) > 280 {
		return nil, errors.New("message must have 1 to 280 characters")
	}
	normalized := nonAlphanumeric.ReplaceAllString(strings.ToLower(text), "")
	for _, term := range blockedTerms {
		if strings.Contains(normalized, term) {
			return nil, errors.New("message blocked by community moderation filter")
		}
	}
	msg, err := s.DB.SaveChat(ctx, store.Chat{ID: auth.ID("msg"), Channel: p.Channel, UserID: u.ID, Username: u.Username, Body: text})
	if err != nil {
		return nil, publicError(err)
	}
	room := p.Channel
	if room == "global" {
		room = "lobby"
	}
	s.Bus.Emit(ctx, room, "chat:message", msg)
	return object{"ok": true}, nil
}

func (s *Server) react(ctx context.Context, u store.User, raw json.RawMessage) (object, error) {
	p := struct {
		MatchID  string `json:"matchId"`
		Reaction string `json:"reaction"`
	}{}
	if json.Unmarshal(raw, &p) != nil || len(p.MatchID) > 80 ||
		!slices.Contains([]string{"applause", "deal", "dice", "crown", "sweat", "gg"}, p.Reaction) {
		return nil, errors.New("invalid reaction")
	}
	if _, err := s.memberState(ctx, p.MatchID, u.ID); err != nil {
		return nil, errUnavailable
	}
	s.Bus.Emit(ctx, fmt.Sprintf("match:%s", p.MatchID), "match:reaction", object{
		"userId": u.ID, "username": u.Username, "reaction": p.Reaction, "at": time.Now().UnixMilli(),
	})
	return object{"ok": true}, nil
}
