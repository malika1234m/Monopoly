package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/malika1234m/Monopoly/backend/internal/game"
	"github.com/malika1234m/Monopoly/backend/internal/server"
	"github.com/malika1234m/Monopoly/backend/internal/store"
	"github.com/redis/go-redis/v9"
)

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func milliseconds(key string, fallback int) time.Duration {
	n, err := strconv.Atoi(os.Getenv(key))
	if err != nil || n <= 0 {
		n = fallback
	}
	return time.Duration(n) * time.Millisecond
}
func main() {
	log := slog.New(slog.NewJSONHandler(os.Stderr, nil))
	if err := run(log); err != nil {
		log.Error("server stopped", "error", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	databaseURL := os.Getenv("DATABASE_URL")
	if databaseURL == "" {
		return errors.New("DATABASE_URL is required")
	}
	startup, stop := context.WithTimeout(ctx, 20*time.Second)
	defer stop()
	db, err := store.Open(startup, databaseURL)
	if err != nil {
		return fmt.Errorf("initialize PostgreSQL: %w", err)
	}
	defer db.Pool.Close()
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "migrate":
			log.Info("migrations applied")
			return nil
		case "import-sqlite":
			counts, err := db.ImportSQLite(ctx, os.Stdin)
			if err != nil {
				return err
			}
			log.Info("SQLite import committed", "rowCounts", counts)
			return nil
		default:
			return errors.New("unknown command")
		}
	}
	secret, redisURL := os.Getenv("JWT_SECRET"), os.Getenv("REDIS_URL")
	if len(secret) < 32 || strings.Contains(secret, "replace-with") || strings.Contains(secret, "change-in-production") {
		return errors.New("JWT_SECRET must contain at least 32 bytes of non-placeholder key material")
	}
	if redisURL == "" {
		return errors.New("REDIS_URL is required")
	}
	opts, err := redis.ParseURL(redisURL)
	if err != nil {
		return errors.New("invalid REDIS_URL")
	}
	cache := redis.NewClient(opts)
	defer cache.Close()
	if err := cache.Ping(startup).Err(); err != nil {
		return fmt.Errorf("connect to Redis: %w", err)
	}
	origins := strings.Split(env("CORS_ORIGINS", "http://localhost:5174,http://127.0.0.1:5174,http://localhost:3001"), ",")
	for i := range origins {
		origins[i] = strings.TrimSpace(origins[i])
	}
	var proxies []netip.Prefix
	if value := strings.TrimSpace(os.Getenv("TRUSTED_PROXY_CIDRS")); value != "" {
		for _, cidr := range strings.Split(value, ",") {
			proxy, err := netip.ParsePrefix(strings.TrimSpace(cidr))
			if err != nil {
				return fmt.Errorf("invalid TRUSTED_PROXY_CIDRS: %w", err)
			}
			proxies = append(proxies, proxy)
		}
	}
	app, err := server.New(ctx, db, cache, server.Config{
		Origins: origins, TrustedProxyCIDRs: proxies, Secret: []byte(secret),
		QuickWait: milliseconds("QUICK_MATCH_MIN_WAIT_MS", 4000), OnlineWait: milliseconds("ONLINE_MATCH_MIN_WAIT_MS", 8000),
		Tick: milliseconds("MATCHMAKING_TICK_MS", 500), AIThink: milliseconds("AI_THINK_MS", 850),
		ReconnectGrace: milliseconds("RECONNECT_GRACE_MS", 60000),
	}, log, game.CryptoRNG{})
	if err != nil {
		return err
	}
	defer app.Close()
	addr := net.JoinHostPort(env("HOST", "0.0.0.0"), env("PORT", "4000"))
	httpServer := &http.Server{Addr: addr, Handler: app.Handler(), ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout: 15 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 32 * 1024}
	exited := make(chan error, 1)
	go func() { exited <- httpServer.ListenAndServe() }()
	log.Info("Monopoly Go backend listening", "address", addr)
	select {
	case err := <-exited:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
		drain, stop := context.WithTimeout(context.Background(), 8*time.Second)
		defer stop()
		return httpServer.Shutdown(drain)
	}
	return nil
}
