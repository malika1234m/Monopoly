package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/netip"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/malika1234m/Monopoly/backend/internal/auth"
	"github.com/malika1234m/Monopoly/backend/internal/realtime"
	"github.com/malika1234m/Monopoly/backend/internal/store"
	"github.com/redis/go-redis/v9"
	sio "github.com/zishang520/socket.io/v2/socket"
)

type Config struct {
	Origins                                              []string
	TrustedProxyCIDRs                                    []netip.Prefix
	QuickWait, OnlineWait, Tick, AIThink, ReconnectGrace time.Duration
	Secret                                               []byte
}

type Server struct {
	DB          *store.Store
	Redis       *redis.Client
	Auth        auth.Auth
	Bus         *realtime.Bus
	IO          *sio.Server
	Config      Config
	Log         *slog.Logger
	RNG         gameRNG
	ctx         context.Context
	cancel      context.CancelFunc
	stopBus     func()
	wg          sync.WaitGroup
	connections sync.Map
	started     time.Time
	requests    atomic.Uint64
	commands    atomic.Uint64
}

type gameRNG interface{ Intn(int) int }
type object map[string]any

func New(ctx context.Context, db *store.Store, cache *redis.Client, config Config, log *slog.Logger, rng gameRNG) (*Server, error) {
	ctx, cancel := context.WithCancel(ctx)
	s := &Server{
		DB: db, Redis: cache, Config: config, Auth: auth.Auth{Store: db, Secret: config.Secret},
		IO: sio.NewServer(nil, nil), Log: log, ctx: ctx, cancel: cancel, started: time.Now(), RNG: rng,
	}
	s.Bus = &realtime.Bus{Redis: cache, IO: s.IO, Log: log}
	stop, err := s.Bus.Start(ctx)
	if err != nil {
		cancel()
		return nil, err
	}
	s.stopBus = stop
	s.socketSetup()
	s.wg.Go(s.worker)
	return s, nil
}

func (s *Server) Close() {
	s.cancel()
	s.stopBus()
	done := make(chan struct{})
	s.IO.Close(func(error) { close(done) })
	select {
	case <-done:
	case <-time.After(5 * time.Second):
	}
	s.wg.Wait()
}

func (s *Server) allowedOrigin(origin string) bool {
	return origin == "" || slices.Contains(s.Config.Origins, origin)
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	s.routes(mux)
	options := sio.DefaultServerOptions()
	options.SetMaxHttpBufferSize(16 * 1024)
	mux.Handle("/socket.io/", s.IO.ServeHandler(options))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.requests.Add(1)
		origin := r.Header.Get("Origin")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "same-origin")
		if !s.allowedOrigin(origin) {
			fail(w, 403, "origin is not allowed")
			return
		}
		if origin != "" {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Add("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
		}
		if r.Method == "OPTIONS" {
			w.WriteHeader(204)
			return
		}
		mux.ServeHTTP(w, r)
	})
}

func reply(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func fail(w http.ResponseWriter, status int, message string) {
	reply(w, status, object{"error": message})
}

func (s *Server) failed(w http.ResponseWriter, err error) {
	s.Log.Error("request failed", "error", err)
	fail(w, 500, "the request could not be completed")
}

func bearer(r *http.Request) string {
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok {
		return ""
	}
	return token
}

func (s *Server) require(w http.ResponseWriter, r *http.Request) (store.User, bool) {
	u, _, err := s.Auth.Verify(r.Context(), bearer(r))
	if err != nil {
		s.authFailure(w, err)
	}
	return u, err == nil
}

func (s *Server) authFailure(w http.ResponseWriter, err error) {
	if errors.Is(err, auth.ErrUnauthenticated) {
		fail(w, 401, "authentication required")
		return
	}
	s.Log.Warn("verify session", "error", err)
	fail(w, 503, "authentication temporarily unavailable")
}

var limiter = redis.NewScript(`local current=redis.call('INCR',KEYS[1])
if current==1 then redis.call('PEXPIRE',KEYS[1],ARGV[1]) end
return current`)

func (s *Server) withinLimit(ctx context.Context, key string, limit int, window time.Duration) bool {
	count, err := limiter.Run(ctx, s.Redis, []string{"monopoly:v1:limit:" + key}, window.Milliseconds()).Int()
	return err == nil && count <= limit
}

func decode(w http.ResponseWriter, r *http.Request, target any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 16*1024)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	err := dec.Decode(target)
	if err != nil || dec.Decode(new(any)) != io.EOF {
		fail(w, 400, "invalid JSON request")
		return false
	}
	return true
}

func (s *Server) ready(ctx context.Context) error {
	if err := s.DB.Pool.Ping(ctx); err != nil {
		return err
	}
	return s.Redis.Ping(ctx).Err()
}

var errUnavailable = errors.New("match not found or unavailable")
