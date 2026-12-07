package realtime

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"
	io "github.com/zishang520/socket.io/v2/socket"
)

const topic = "monopoly:v1:events"
const presence = "monopoly:v1:presence"

type Bus struct {
	Redis *redis.Client
	IO    *io.Server
	Log   *slog.Logger
}

type envelope struct {
	Room    string          `json:"room"`
	Event   string          `json:"event"`
	Payload json.RawMessage `json:"payload"`
}

func (b *Bus) Start(ctx context.Context) (func(), error) {
	sub := b.Redis.Subscribe(ctx, topic)
	if _, err := sub.Receive(ctx); err != nil {
		_ = sub.Close()
		return nil, err
	}
	go func() {
		messages := sub.Channel()
		for {
			select {
			case <-ctx.Done():
				return
			case msg, ok := <-messages:
				if !ok {
					return
				}
				var e envelope
				if json.Unmarshal([]byte(msg.Payload), &e) == nil && e.Room != "" && e.Event != "" {
					if e.Event == "session:revoked" && strings.HasPrefix(e.Room, "session:") {
						b.IO.To(io.Room(e.Room)).DisconnectSockets(true)
						continue
					}
					if err := b.IO.To(io.Room(e.Room)).Emit(e.Event, e.Payload); err != nil {
						b.Log.Warn("broadcast socket event", "event", e.Event, "error", err)
					}
				}
			}
		}
	}()
	return func() { _ = sub.Close() }, nil
}

func SessionRoom(digest []byte) string { return "session:" + hex.EncodeToString(digest) }

func (b *Bus) Revoke(ctx context.Context, digest []byte) {
	room := SessionRoom(digest)
	b.IO.To(io.Room(room)).DisconnectSockets(true)
	b.Emit(ctx, room, "session:revoked", nil)
}

func (b *Bus) Emit(ctx context.Context, room, event string, payload any) {
	raw, err := json.Marshal(payload)
	if err != nil {
		b.Log.Error("encode event", "event", event, "error", err)
		return
	}
	data, err := json.Marshal(envelope{room, event, raw})
	if err != nil {
		b.Log.Error("encode broadcast", "event", event, "error", err)
		return
	}
	if err = b.Redis.Publish(ctx, topic, data).Err(); err != nil {
		b.Log.Warn("publish event", "event", event, "error", err)
		_ = b.IO.To(io.Room(room)).Emit(event, raw)
	}
}

func (b *Bus) Heartbeat(ctx context.Context, user, socket string) error {
	return b.Redis.ZAdd(ctx, presence, redis.Z{
		Score: float64(time.Now().Add(30 * time.Second).UnixMilli()), Member: user + "/" + socket,
	}).Err()
}

func (b *Bus) Disconnect(ctx context.Context, user, socket string) error {
	return b.Redis.ZRem(ctx, presence, user+"/"+socket).Err()
}

func (b *Bus) Online(ctx context.Context) (map[string]bool, error) {
	now := time.Now()
	tx := b.Redis.Pipeline()
	tx.ZRemRangeByScore(ctx, presence, "-inf", formatTime(now))
	users := tx.ZRange(ctx, presence, 0, -1)
	if _, err := tx.Exec(ctx); err != nil {
		return nil, err
	}
	online := map[string]bool{}
	for _, member := range users.Val() {
		id, _, _ := strings.Cut(member, "/")
		online[id] = true
	}
	return online, nil
}

func formatTime(now time.Time) string { return strconv.FormatInt(now.UnixMilli(), 10) }
