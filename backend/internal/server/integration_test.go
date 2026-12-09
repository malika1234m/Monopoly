package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/jackc/pgx/v5"
	"github.com/malika1234m/Monopoly/backend/internal/auth"
	"github.com/malika1234m/Monopoly/backend/internal/game"
	"github.com/malika1234m/Monopoly/backend/internal/matchmaking"
	"github.com/malika1234m/Monopoly/backend/internal/store"
	"github.com/redis/go-redis/v9"
)

func request(t testing.TB, base, method, path, token string, body any, status int, target any) {
	t.Helper()
	data, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequestWithContext(t.Context(), method, base+path, bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != status {
		reply, _ := io.ReadAll(res.Body)
		t.Fatalf("%s %s: got %d, want %d: %s", method, path, res.StatusCode, status, reply)
	}
	if target != nil {
		if err := json.NewDecoder(res.Body).Decode(target); err != nil {
			t.Fatal(err)
		}
	}
}

type wire struct {
	conn *websocket.Conn
	n    int
}

func connect(t *testing.T, url, token string) *wire {
	t.Helper()
	return connectWithHeaders(t, url, token, nil)
}

func connectWithHeaders(t *testing.T, url, token string, headers http.Header) *wire {
	t.Helper()
	ws, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(url, "http")+"/socket.io/?EIO=4&transport=websocket", headers)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ws.Close() })
	w := &wire{conn: ws}
	w.wait(t, "0")
	auth, _ := json.Marshal(map[string]string{"token": token})
	if err := ws.WriteMessage(websocket.TextMessage, append([]byte("40"), auth...)); err != nil {
		t.Fatal(err)
	}
	w.wait(t, "40")
	w.wait(t, `42["session:ready",`)
	return w
}

func (w *wire) wait(t *testing.T, prefix string) []byte {
	t.Helper()
	if err := w.conn.SetReadDeadline(time.Now().Add(10 * time.Second)); err != nil {
		t.Fatal(err)
	}
	for {
		_, raw, err := w.conn.ReadMessage()
		if err != nil {
			t.Fatalf("wait for %s: %v", prefix, err)
		}
		if string(raw) == "2" {
			if err := w.conn.WriteMessage(websocket.TextMessage, []byte("3")); err != nil {
				t.Fatal(err)
			}
			continue
		}
		if bytes.HasPrefix(raw, []byte(prefix)) {
			return raw[len(prefix):]
		}
	}
}

func (w *wire) send(t *testing.T, event string, p any) string {
	t.Helper()
	w.n++
	id := fmt.Sprint(w.n)
	raw, _ := json.Marshal([]any{event, p})
	if err := w.conn.WriteMessage(websocket.TextMessage, append([]byte("42"+id), raw...)); err != nil {
		t.Fatal(err)
	}
	return "43" + id
}

func (w *wire) ack(t *testing.T, id string) json.RawMessage {
	t.Helper()
	var payload []struct {
		OK    bool            `json:"ok"`
		Error string          `json:"error"`
		State json.RawMessage `json:"state"`
	}
	raw := w.wait(t, id)
	if err := json.Unmarshal(raw, &payload); err != nil {
		t.Fatal(err)
	}
	if len(payload) != 1 || !payload[0].OK {
		t.Fatalf("acknowledgement was %s", raw)
	}
	return payload[0].State
}

func (w *wire) found(t *testing.T) string {
	t.Helper()
	raw := w.wait(t, `42["match:found",`)
	var found struct {
		ID string `json:"matchId"`
	}
	if err := json.Unmarshal(bytes.TrimSuffix(raw, []byte("]")), &found); err != nil {
		t.Fatal(err)
	}
	return found.ID
}

func TestTwoInstancesDurableCommandsAndSessionCompatibility(t *testing.T) {
	database, redisURL := os.Getenv("TEST_DATABASE_URL"), os.Getenv("TEST_REDIS_URL")
	if database == "" || redisURL == "" {
		t.Skip("set TEST_DATABASE_URL and TEST_REDIS_URL for PostgreSQL and Redis integration")
	}
	db, err := store.Open(t.Context(), database)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Pool.Close()
	opt, err := redis.ParseURL(redisURL)
	if err != nil {
		t.Fatal(err)
	}
	cache := redis.NewClient(opt)
	defer cache.Close()
	cfg := Config{
		Secret:            []byte("test-compatibility-hmac-session-key-for-monopoly"),
		TrustedProxyCIDRs: []netip.Prefix{netip.MustParsePrefix("127.0.0.1/32")},
		Tick:              100 * time.Millisecond, QuickWait: 200 * time.Millisecond, OnlineWait: 250 * time.Millisecond,
		AIThink: 250 * time.Millisecond, ReconnectGrace: 3 * time.Second,
	}
	makeServer := func() (*Server, *httptest.Server) {
		app, err := New(t.Context(), db, cache, cfg, slog.New(slog.NewTextHandler(io.Discard, nil)), game.CryptoRNG{})
		if err != nil {
			t.Fatal(err)
		}
		return app, httptest.NewServer(app.Handler())
	}
	first, firstHTTP := makeServer()
	defer first.Close()
	defer firstHTTP.Close()
	second, secondHTTP := makeServer()
	defer second.Close()
	defer secondHTTP.Close()

	type session struct {
		Token string     `json:"token"`
		User  store.User `json:"user"`
	}
	u1, u2 := session{}, session{}
	name := "p_" + auth.ID("x")[2:12]
	email := name + "@example.test"
	request(t, firstHTTP.URL, "POST", "/api/v1/auth/register", "", object{
		"username": name, "email": email, "password": "example-passphrase", "preferredRegion": "ap-south",
	}, 201, &u1)
	request(t, secondHTTP.URL, "POST", "/api/v1/auth/register", "", object{
		"username": strings.ToUpper(name), "email": "other-" + email, "password": "other-passphrase",
	}, 409, nil)
	request(t, secondHTTP.URL, "POST", "/api/v1/auth/login", "", object{
		"identifier": email, "password": "example-passphrase",
	}, 200, &u1)
	request(t, secondHTTP.URL, "POST", "/api/v1/auth/guest", "", object{"preferredRegion": "ap-south"}, 201, &u2)
	request(t, secondHTTP.URL, "PATCH", "/api/v1/profile", u2.Token, object{"username": strings.ToUpper(name)}, 409, nil)
	var profile struct {
		User store.User `json:"user"`
	}
	request(t, secondHTTP.URL, "GET", "/api/v1/profile/"+u1.User.ID, "", nil, 200, &profile)
	if profile.User.Email != nil {
		t.Fatal("public profile exposes an email")
	}
	const client = "198.51.100.27"
	key := "monopoly:v1:limit:connect:" + client
	before, err := cache.Get(t.Context(), key).Int()
	if err != nil && err != redis.Nil {
		t.Fatal(err)
	}
	headers := http.Header{"X-Forwarded-For": []string{client}}
	one := connectWithHeaders(t, firstHTTP.URL, u1.Token, headers)
	two := connectWithHeaders(t, secondHTTP.URL, u2.Token, headers)
	if count, err := cache.Get(t.Context(), key).Int(); err != nil || count != before+2 {
		t.Fatalf("socket rate limit did not group connections by client IP: count=%d, err=%v", count, err)
	}
	input := object{"mode": "quick", "region": "ap-south"}
	one.ack(t, one.send(t, "queue:join", input))
	two.ack(t, two.send(t, "queue:join", input))
	m1, m2 := one.found(t), two.found(t)
	if m1 == "" || m1 != m2 {
		t.Fatalf("different assigned matches: %s %s", m1, m2)
	}
	path := "/api/v1/matches/" + m1
	request(t, firstHTTP.URL, "GET", path, "", nil, 401, nil)
	p := object{"matchId": m1}
	raw := one.ack(t, one.send(t, "match:join", p))
	two.ack(t, two.send(t, "match:join", p))
	var pre game.State
	if err := json.Unmarshal(raw, &pre); err != nil {
		t.Fatal(err)
	}
	if len(pre.FortuneDeck)+len(pre.CivicDeck) != 0 {
		t.Fatal("match join revealed undrawn cards")
	}
	if stored, err := db.Match(t.Context(), m1); err != nil || len(stored.FortuneDeck) != 16 || len(stored.CivicDeck) != 16 {
		t.Fatalf("the database must keep both decks: %v", err)
	}
	roller, observer := one, two
	token := u1.Token
	if pre.Players[pre.CurrentPlayerIndex].UserID == u2.User.ID {
		roller, observer = two, one
		token = u2.Token
	}
	payload := object{"matchId": m1, "actionId": "roll-1", "action": object{"type": "ROLL_DICE"}}
	roller.ack(t, roller.send(t, "match:action", payload))
	data := observer.wait(t, `42["match:state",`)
	var broadcast store.MatchChange
	if err := json.Unmarshal(bytes.TrimSuffix(data, []byte("]")), &broadcast); err != nil {
		t.Fatal(err)
	}
	if broadcast.State.LastDice == nil || broadcast.State.Version != pre.Version+1 {
		t.Fatal("the remote player did not receive the accepted roll")
	}
	if len(broadcast.State.FortuneDeck)+len(broadcast.State.CivicDeck) != 0 {
		t.Fatal("match broadcast revealed undrawn cards")
	}
	reconnect := connect(t, secondHTTP.URL, token)
	reconnect.ack(t, reconnect.send(t, "match:action", payload))
	var persisted struct {
		State game.State `json:"state"`
	}
	request(t, secondHTTP.URL, "GET", path, token, nil, 200, &persisted)
	if persisted.State.Version != broadcast.State.Version {
		t.Fatal("duplicate command changed persisted version")
	}
	if len(persisted.State.FortuneDeck)+len(persisted.State.CivicDeck) != 0 {
		t.Fatal("REST snapshot revealed undrawn cards")
	}
	var savedEvents int
	if err := db.Pool.QueryRow(t.Context(), `SELECT count(*) FROM match_events WHERE match_id=$1 AND version=$2 AND event_json->>'type'='DICE_ROLLED'`,
		m1, persisted.State.Version).Scan(&savedEvents); err != nil || savedEvents != 1 {
		t.Fatalf("expected one durable dice event, got %d: %v", savedEvents, err)
	}
	request(t, firstHTTP.URL, "POST", "/api/v1/auth/logout", token, nil, 200, nil)
	request(t, secondHTTP.URL, "GET", path, token, nil, 401, nil)

	// Exercise simultaneous commands using independent PostgreSQL transactions.
	// Both callers receive an idempotent success, and only one version is committed.
	var result sync.WaitGroup
	errs := make(chan error, 2)
	for range 2 {
		result.Go(func() {
			_, err := db.Apply(t.Context(), m1, u1.User.ID, "concurrent-version", func(state *game.State) ([]game.Event, error) {
				state.Version++
				return nil, nil
			})
			errs <- err
		})
	}
	result.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	final, err := db.Match(t.Context(), m1)
	if err != nil || final.Version != persisted.State.Version+1 {
		t.Fatalf("unexpected persisted version after duplicate: %v", err)
	}
	// Isolated fixture databases can retain other tests' sessions.
	_, _ = db.Pool.Exec(context.Background(), "DELETE FROM matches WHERE id=$1", m1)
}

func TestPartyQueueReconnectAndExpiry(t *testing.T) {
	database, redisURL := os.Getenv("TEST_DATABASE_URL"), os.Getenv("TEST_REDIS_URL")
	if database == "" || redisURL == "" {
		t.Skip("set TEST_DATABASE_URL and TEST_REDIS_URL for PostgreSQL and Redis integration")
	}
	ctx := t.Context()
	db, err := store.Open(ctx, database)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Pool.Close()
	opt, err := redis.ParseURL(redisURL)
	if err != nil {
		t.Fatal(err)
	}
	cache := redis.NewClient(opt)
	defer cache.Close()
	app, err := New(ctx, db, cache, Config{
		Secret: []byte("test-party-hmac-session-key-for-monopoly"),
		Tick:   time.Hour, ReconnectGrace: 3 * time.Second,
	}, slog.New(slog.NewTextHandler(io.Discard, nil)), game.CryptoRNG{})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close()
	h := httptest.NewServer(app.Handler())
	defer h.Close()

	makeGuest := func() (store.User, string) {
		t.Helper()
		var session struct {
			User  store.User `json:"user"`
			Token string     `json:"token"`
		}
		request(t, h.URL, "POST", "/api/v1/auth/guest", "", object{}, 201, &session)
		return session.User, session.Token
	}
	leader, leaderToken := makeGuest()
	peer, peerToken := makeGuest()
	if err := app.lobbyTx(ctx, func(_ pgx.Tx, l *matchmaking.Lobby) error {
		party := l.Create(matchmaking.UserMember(leader), leader.PreferredRegion, "quick", time.Now())
		if _, err := l.JoinParty(matchmaking.UserMember(peer), party.Code); err != nil {
			return err
		}
		_, err := l.Queue(matchmaking.UserMember(leader), "quick", party.Region, true, time.Now())
		return err
	}); err != nil {
		t.Fatal(err)
	}
	one := connect(t, h.URL, leaderToken)
	two := connect(t, h.URL, peerToken)
	if err := app.runQueue(ctx, map[string]bool{leader.ID: true}); err != nil {
		t.Fatal(err)
	}
	lobby, err := app.readLobby(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if ticket := lobby.Ticket(leader.ID); ticket == nil || ticket.OfflineAt == 0 {
		t.Fatal("offline party should stay queued without receiving a match")
	}
	if err := app.lobbyTx(ctx, func(_ pgx.Tx, l *matchmaking.Lobby) error {
		l.Ticket(leader.ID).OfflineAt = time.Now().Add(-4 * time.Second).UnixMilli()
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := app.runQueue(ctx, map[string]bool{leader.ID: true}); err != nil {
		t.Fatal(err)
	}
	for _, connection := range []*wire{one, two} {
		for {
			raw := connection.wait(t, `42["queue:status",`)
			var status struct {
				Status string `json:"status"`
			}
			if err := json.Unmarshal(bytes.TrimSuffix(raw, []byte("]")), &status); err != nil {
				t.Fatal(err)
			}
			if status.Status == "idle" {
				break
			}
		}
	}
	lobby, err = app.readLobby(ctx)
	if err != nil || lobby.Ticket(leader.ID) != nil || lobby.Party(leader.ID).InQueue {
		t.Fatalf("expired queue left the party searching: %v", err)
	}
	one.ack(t, one.send(t, "party:queue", object{"mode": "quick"}))
	if err := app.runQueue(ctx, map[string]bool{leader.ID: true, peer.ID: true}); err != nil {
		t.Fatal(err)
	}
	matchID := one.found(t)
	if matchID != two.found(t) {
		t.Fatal("the reconnected party did not receive the same match")
	}
	_, _ = db.Pool.Exec(ctx, "DELETE FROM matches WHERE id=$1", matchID)
}

func TestConcurrentAuctionTradeAndResultPersistence(t *testing.T) {
	database := os.Getenv("TEST_DATABASE_URL")
	if database == "" {
		t.Skip("set TEST_DATABASE_URL for PostgreSQL integration")
	}
	ctx := t.Context()
	db, err := store.Open(ctx, database)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Pool.Close()
	setups := make([]game.PlayerSetup, 3)
	for i := range setups {
		u, err := db.CreateUser(ctx, store.User{
			ID: auth.ID("usr"), Username: auth.ID("test"), IsGuest: true,
			PreferredToken: "compass", Avatar: "compass", PreferredRegion: "ap-south",
		})
		if err != nil {
			t.Fatal(err)
		}
		setups[i] = game.PlayerSetup{ID: auth.ID("p"), UserID: u.ID, Name: u.Username, Token: u.PreferredToken}
	}
	now := time.Now()
	state, err := game.New(auth.ID("m"), "online", game.Rules("classic"), setups, game.CryptoRNG{}, now)
	if err != nil {
		t.Fatal(err)
	}
	state.CurrentPlayerIndex = 0
	state.Phase = game.Buy
	space := 1
	state.PendingBuySpaceIndex = &space
	matchID := state.MatchID
	tx, err := db.Pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := store.CreateMatch(ctx, tx, state, "ap-south"); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	apply := func(i int, id string, command game.Action) (*store.MatchChange, error) {
		s := setups[i]
		command.PlayerID = s.ID
		return db.Apply(ctx, matchID, s.UserID, id, func(st *game.State) ([]game.Event, error) {
			return game.Apply(st, command, game.CryptoRNG{}, now.Add(time.Second))
		})
	}
	if _, err = apply(0, "decline", game.Action{Type: "DECLINE_PROPERTY"}); err != nil {
		t.Fatal(err)
	}
	results := make(chan int, 2)
	for _, i := range []int{1, 2} {
		go func() {
			if _, err := apply(i, "bid", game.Action{Type: "PLACE_BID", Amount: 60}); err == nil {
				results <- i
				return
			}
			results <- 0
		}()
	}
	a, b := <-results, <-results
	if (a == 0) == (b == 0) {
		t.Fatalf("exactly one equal bid should win, got %d and %d", a, b)
	}
	winner := max(a, b)
	if _, err = apply(3-winner, "pass", game.Action{Type: "PASS_AUCTION"}); err != nil {
		t.Fatal(err)
	}
	auction, err := apply(0, "pass", game.Action{Type: "PASS_AUCTION"})
	if err != nil {
		t.Fatal(err)
	}
	if auction.State.Properties[space].OwnerID != game.ID(setups[winner].ID) || auction.State.Players[winner].Cash != 1440 {
		t.Fatal("auction transferred the wrong deed or charged the wrong amount")
	}
	trade, err := apply(0, "trade", game.Action{Type: "PROPOSE_TRADE", RecipientID: setups[winner].ID, OfferCash: 85, RequestProperties: []int{space}})
	if err != nil {
		t.Fatal(err)
	}
	acks := make(chan error, 2)
	for range 2 {
		go func() {
			_, err := apply(winner, "accept", game.Action{Type: "ACCEPT_TRADE", TradeID: trade.State.Trades[0].ID})
			acks <- err
		}()
	}
	if a, b := <-acks, <-acks; a != nil || b != nil {
		t.Fatalf("expected accepted and idempotent response: %v %v", a, b)
	}
	final, err := db.Match(ctx, matchID)
	if err != nil {
		t.Fatal(err)
	}
	if final.Properties[space].OwnerID != game.ID(setups[0].ID) || final.Players[0].Cash != 1415 || final.Players[winner].Cash != 1525 {
		t.Fatal("the trade was not applied exactly once")
	}
	if _, err = apply(0, "retire", game.Action{Type: "DECLARE_BANKRUPTCY"}); err != nil {
		t.Fatal(err)
	}
	latest, err := db.Match(ctx, matchID)
	if err != nil {
		t.Fatal(err)
	}
	// Use no-bid passes to settle any properties returned to the bank.
	if latest.Auction != nil {
		if _, err = apply(1, "bank-pass", game.Action{Type: "PASS_AUCTION"}); err != nil {
			t.Fatal(err)
		}
		if _, err = apply(2, "bank-pass", game.Action{Type: "PASS_AUCTION"}); err != nil {
			t.Fatal(err)
		}
	}
	complete, err := apply(1, "retire", game.Action{Type: "DECLARE_BANKRUPTCY"})
	if err != nil {
		t.Fatal(err)
	}
	if complete.State.Phase != game.GameOver || complete.State.WinnerID != game.ID(setups[2].ID) {
		t.Fatal("the last remaining player did not win")
	}
	u, err := db.User(ctx, setups[2].UserID)
	if err != nil || u.Wins != 1 || u.GamesPlayed != 1 {
		t.Fatalf("persisted results incorrect: %+v, %v", u, err)
	}
	seat, err := db.ActiveMatch(ctx, setups[2].UserID)
	if err != nil || seat != nil {
		t.Fatalf("completed match still occupies a seat: %v", err)
	}
}
