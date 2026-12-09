package server

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/mail"
	"net/netip"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/malika1234m/Monopoly/backend/internal/auth"
	"github.com/malika1234m/Monopoly/backend/internal/game"
	"github.com/malika1234m/Monopoly/backend/internal/matchmaking"
	"github.com/malika1234m/Monopoly/backend/internal/store"
)

func (s *Server) routes(m *http.ServeMux) {
	m.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		reply(w, 200, object{"status": "ok", "service": "monopoly-go", "uptimeSec": int(time.Since(s.started).Seconds())})
	})
	m.HandleFunc("GET /ready", func(w http.ResponseWriter, r *http.Request) {
		if err := s.ready(r.Context()); err != nil {
			fail(w, 503, "dependencies are unavailable")
			return
		}
		reply(w, 200, object{"status": "ready"})
	})
	m.HandleFunc("GET /metrics", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; version=0.0.4")
		_, _ = fmt.Fprintf(w, "# TYPE monopoly_http_requests_total counter\nmonopoly_http_requests_total %d\n# TYPE monopoly_game_commands_total counter\nmonopoly_game_commands_total %d\n",
			s.requests.Load(), s.commands.Load())
	})
	m.HandleFunc("GET /api/v1/meta/board", func(w http.ResponseWriter, _ *http.Request) {
		reply(w, 200, struct {
			game.Board
			Regions []matchmaking.Region `json:"regions"`
		}{game.Metadata(), matchmaking.Regions})
	})
	m.HandleFunc("GET /api/v1/stats/overview", s.stats)
	for _, mode := range []string{"register", "guest", "login"} {
		m.HandleFunc("POST /api/v1/auth/"+mode, func(w http.ResponseWriter, r *http.Request) { s.session(w, r, mode) })
	}
	m.HandleFunc("GET /api/v1/auth/me", s.me)
	m.HandleFunc("POST /api/v1/auth/logout", s.logout)
	m.HandleFunc("PATCH /api/v1/profile", s.profile)
	m.HandleFunc("GET /api/v1/profile/{userID}", s.publicProfile)
	m.HandleFunc("GET /api/v1/leaderboard", s.leaderboard)
	m.HandleFunc("GET /api/v1/matches/recent", func(w http.ResponseWriter, r *http.Request) {
		items, err := s.DB.History(r.Context(), "", 12)
		if err != nil {
			s.failed(w, err)
			return
		}
		reply(w, 200, object{"matches": items})
	})
	m.HandleFunc("GET /api/v1/matches/{matchID}", s.snapshot)
	m.HandleFunc("POST /api/v1/matches/ai", s.aiMatch)
	m.HandleFunc("POST /api/v1/moderation/block", s.block)
	m.HandleFunc("DELETE /api/v1/moderation/block/{userID}", s.block)
	m.HandleFunc("POST /api/v1/moderation/report", s.report)
}

var usernameRE = regexp.MustCompile(`^[a-zA-Z0-9_ -]{3,24}$`)

func tokenValid(token string) bool {
	return slices.ContainsFunc(game.Metadata().Tokens, func(t game.Token) bool { return t.ID == token })
}

type sessionInput struct {
	Username   string `json:"username"`
	Email      string `json:"email"`
	Password   string `json:"password"`
	Identifier string `json:"identifier"`
	Token      string `json:"preferredToken"`
	Region     string `json:"preferredRegion"`
}

func (s *Server) session(w http.ResponseWriter, r *http.Request, mode string) {
	ip := clientIP(r, s.Config.TrustedProxyCIDRs)
	if !s.withinLimit(r.Context(), "session:"+mode+":"+ip, 25, time.Minute) {
		fail(w, 429, "please wait before trying again")
		return
	}
	var input sessionInput
	if r.ContentLength != 0 && !decode(w, r, &input) {
		return
	}
	ctx := r.Context()
	user := store.User{}
	status := 201
	var err error
	if mode == "login" {
		user, err = s.DB.LoginUser(ctx, strings.TrimSpace(input.Identifier))
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			s.authFailure(w, err)
			return
		}
		if err != nil || !auth.CheckPassword(input.Password, user.PasswordHash) {
			fail(w, 401, "invalid credentials")
			return
		}
		if user.IsBanned {
			fail(w, 403, "this account has been suspended")
			return
		}
		status = 200
	} else {
		username := strings.TrimSpace(input.Username)
		token, region := input.Token, input.Region
		if token == "" {
			token = "compass"
			if mode == "guest" {
				tokens := game.Metadata().Tokens
				token = tokens[s.RNG.Intn(len(tokens))].ID
			}
		}
		if region == "" {
			region = "ap-south"
		}
		if !tokenValid(token) || !matchmaking.ValidRegion(region) {
			fail(w, 400, "invalid preferences")
			return
		}
		user = store.User{ID: auth.ID("usr"), Username: username, IsGuest: mode == "guest",
			Avatar: token, PreferredToken: token, PreferredRegion: region}
		if mode == "register" {
			email := strings.ToLower(strings.TrimSpace(input.Email))
			parsed, parseErr := mail.ParseAddress(email)
			if len(email) > 120 || parseErr != nil || parsed.Address != email || len(input.Password) < 6 || len(input.Password) > 72 || !usernameRE.MatchString(username) {
				fail(w, 400, "invalid display name, email, or password")
				return
			}
			hash, err := auth.PasswordHash(input.Password)
			if err != nil {
				s.failed(w, err)
				return
			}
			user.Email, user.PasswordHash = &email, &hash
		} else {
			user.ID = auth.ID("gst")
			if username == "" {
				user.Username = "Tycoon_" + user.ID[4:10]
			} else if !usernameRE.MatchString(username) {
				fail(w, 400, "invalid display name")
				return
			}
		}
		user, err = s.DB.CreateUser(ctx, user)
		if errors.Is(err, store.ErrUsernameTaken) || store.UniqueViolation(err) {
			fail(w, 409, "display name or email already in use")
			return
		}
		if err != nil {
			s.failed(w, err)
			return
		}
	}
	raw, err := s.Auth.Sign(user)
	if err != nil {
		s.failed(w, err)
		return
	}
	reply(w, status, object{"token": raw, "user": user})
}

func clientIP(r *http.Request, proxies []netip.Prefix) string {
	peer, err := netip.ParseAddrPort(r.RemoteAddr)
	if err != nil {
		return "unknown"
	}
	ip := peer.Addr().Unmap()
	forwarded := strings.Split(strings.Join(r.Header.Values("X-Forwarded-For"), ","), ",")
	for i := len(forwarded) - 1; i >= 0; i-- {
		if !slices.ContainsFunc(proxies, func(p netip.Prefix) bool { return p.Contains(ip) }) {
			break
		}
		hop, err := netip.ParseAddr(strings.TrimSpace(forwarded[i]))
		if err != nil || hop.Zone() != "" {
			break
		}
		ip = hop.Unmap()
	}
	return ip.String()
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	u, ok := s.require(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	active, err := s.DB.ActiveMatch(ctx, u.ID)
	if err != nil {
		s.failed(w, err)
		return
	}
	blocks, err := s.DB.Blocks(ctx, u.ID)
	if err != nil {
		s.failed(w, err)
		return
	}
	lobby, err := s.readLobby(ctx)
	if err != nil {
		s.failed(w, err)
		return
	}
	reply(w, 200, object{"user": u, "activeMatchId": active, "blockedUserIds": blocks, "party": lobby.Party(u.ID), "queueStatus": lobby.Status(u.ID, time.Now())})
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	raw := bearer(r)
	_, claims, err := s.Auth.Verify(r.Context(), raw)
	if err != nil {
		s.authFailure(w, err)
		return
	}
	digest := auth.Digest(raw)
	if err := s.DB.Revoke(r.Context(), digest, claims.ExpiresAt.Time); err != nil {
		s.failed(w, err)
		return
	}
	s.Bus.Revoke(r.Context(), digest)
	reply(w, 200, object{"ok": true})
}

type profileInput struct {
	Username *string `json:"username"`
	Avatar   *string `json:"avatar"`
	Token    *string `json:"preferredToken"`
	Region   *string `json:"preferredRegion"`
}

func (s *Server) profile(w http.ResponseWriter, r *http.Request) {
	u, ok := s.require(w, r)
	if !ok {
		return
	}
	var p profileInput
	if !decode(w, r, &p) {
		return
	}
	if p.Username != nil {
		*p.Username = strings.TrimSpace(*p.Username)
	}
	if p.Avatar != nil {
		*p.Avatar = strings.TrimSpace(*p.Avatar)
	}
	if p.Username != nil && !usernameRE.MatchString(*p.Username) || p.Avatar != nil && (len(*p.Avatar) < 2 || len(*p.Avatar) > 32) ||
		p.Region != nil && !matchmaking.ValidRegion(*p.Region) || p.Token != nil && !tokenValid(*p.Token) {
		fail(w, 400, "invalid profile settings")
		return
	}
	user, err := s.DB.UpdateUser(r.Context(), u.ID, p.Username, p.Avatar, p.Token, p.Region)
	if errors.Is(err, store.ErrUsernameTaken) || store.UniqueViolation(err) {
		fail(w, 409, "that display name is already taken")
		return
	}
	if err != nil {
		s.failed(w, err)
		return
	}
	reply(w, 200, object{"user": user})
}

func (s *Server) publicProfile(w http.ResponseWriter, r *http.Request) {
	u, err := s.DB.User(r.Context(), r.PathValue("userID"))
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, 404, "player not found")
		return
	}
	if err != nil {
		s.failed(w, err)
		return
	}
	u.Email = nil
	history, err := s.DB.History(r.Context(), u.ID, 15)
	if err != nil {
		s.failed(w, err)
		return
	}
	reply(w, 200, object{"user": u, "matchHistory": history})
}

func (s *Server) leaderboard(w http.ResponseWriter, r *http.Request) {
	period := r.URL.Query().Get("period")
	if period != "weekly" && period != "monthly" {
		period = "all_time"
	}
	limit, err := strconv.Atoi(r.URL.Query().Get("limit"))
	if err != nil {
		limit = 25
	}
	entries, err := s.DB.Leaderboard(r.Context(), period, min(50, max(5, limit)))
	if err != nil {
		s.failed(w, err)
		return
	}
	reply(w, 200, object{"period": period, "entries": entries})
}

func (s *Server) snapshot(w http.ResponseWriter, r *http.Request) {
	u, ok := s.require(w, r)
	if !ok {
		return
	}
	state, err := s.memberState(r.Context(), r.PathValue("matchID"), u.ID)
	if err != nil {
		fail(w, 404, "match not found")
		return
	}
	reply(w, 200, object{"state": clientSnapshot(state)})
}

func clientSnapshot(state *game.State) game.State {
	public := *state
	public.FortuneDeck = []string{}
	public.CivicDeck = []string{}
	return public
}

func (s *Server) stats(w http.ResponseWriter, r *http.Request) {
	stats, err := s.overview(r.Context())
	if err != nil {
		s.failed(w, err)
		return
	}
	reply(w, 200, stats)
}

func (s *Server) memberState(ctx context.Context, matchID, userID string) (*game.State, error) {
	state, err := s.DB.Match(ctx, matchID)
	if err != nil {
		return nil, err
	}
	if state.Member(userID) == nil {
		return nil, errUnavailable
	}
	return state, nil
}

func (s *Server) block(w http.ResponseWriter, r *http.Request) {
	u, ok := s.require(w, r)
	if !ok {
		return
	}
	block := r.Method == "POST"
	body := struct {
		BlockedUserID string `json:"blockedUserId"`
	}{r.PathValue("userID")}
	if block && !decode(w, r, &body) {
		return
	}
	if body.BlockedUserID == u.ID || len(body.BlockedUserID) < 2 || len(body.BlockedUserID) > 80 {
		fail(w, 400, "invalid user to block")
		return
	}
	if block {
		if _, err := s.DB.User(r.Context(), body.BlockedUserID); err != nil {
			fail(w, 404, "player not found")
			return
		}
	}
	if err := s.DB.Block(r.Context(), u.ID, body.BlockedUserID, block); err != nil {
		s.failed(w, err)
		return
	}
	ids, err := s.DB.Blocks(r.Context(), u.ID)
	if err != nil {
		s.failed(w, err)
		return
	}
	reply(w, 200, object{"ok": true, "blockedUserIds": ids})
}

func (s *Server) report(w http.ResponseWriter, r *http.Request) {
	u, ok := s.require(w, r)
	if !ok {
		return
	}
	p := struct {
		UserID  string  `json:"reportedUserId"`
		MatchID *string `json:"matchId"`
		Reason  string  `json:"reason"`
		Details string  `json:"details"`
	}{}
	if !decode(w, r, &p) {
		return
	}
	if len(p.UserID) < 2 || len(p.UserID) > 80 || p.UserID == u.ID || len(p.Details) > 500 ||
		!slices.Contains([]string{"harassment", "cheating", "stalling", "inappropriate_name", "other"}, p.Reason) {
		fail(w, 400, "invalid report")
		return
	}
	if p.MatchID != nil {
		if _, err := s.memberState(r.Context(), *p.MatchID, u.ID); err != nil {
			fail(w, 404, "match not found")
			return
		}
	}
	if err := s.DB.Report(r.Context(), auth.ID("report"), u.ID, p.UserID, p.MatchID, p.Reason, sanitize(p.Details)); err != nil {
		s.failed(w, err)
		return
	}
	reply(w, 201, object{"ok": true})
}
