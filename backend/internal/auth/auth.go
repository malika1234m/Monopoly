package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5"
	"github.com/malika1234m/Monopoly/backend/internal/store"
	"golang.org/x/crypto/bcrypt"
)

const Issuer = "boulevard"

var ErrUnauthenticated = errors.New("authentication required")

type Auth struct {
	Store  *store.Store
	Secret []byte
}

type Claims struct {
	jwt.RegisteredClaims
	Username string `json:"username"`
	IsGuest  bool   `json:"isGuest"`
}

func ID(prefix string) string {
	var data [12]byte
	if _, err := rand.Read(data[:]); err != nil {
		panic(err)
	}
	return prefix + "_" + hex.EncodeToString(data[:])
}

func Digest(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

func (a Auth) Sign(u store.User) (string, error) {
	now := time.Now()
	return jwt.NewWithClaims(jwt.SigningMethodHS256, Claims{
		RegisteredClaims: jwt.RegisteredClaims{
			ID: ID("session"), Subject: u.ID, Issuer: Issuer, IssuedAt: jwt.NewNumericDate(now), ExpiresAt: jwt.NewNumericDate(now.Add(14 * 24 * time.Hour)),
		},
		Username: u.Username, IsGuest: u.IsGuest,
	}).SignedString(a.Secret)
}

func (a Auth) Verify(ctx context.Context, raw string) (store.User, *Claims, error) {
	claims := new(Claims)
	var user store.User
	if len(raw) > 4096 || raw == "" {
		return user, nil, ErrUnauthenticated
	}
	_, err := jwt.ParseWithClaims(raw, claims, func(*jwt.Token) (any, error) { return a.Secret, nil },
		jwt.WithValidMethods([]string{"HS256"}), jwt.WithIssuer(Issuer), jwt.WithExpirationRequired())
	if err != nil || claims.Subject == "" {
		return user, nil, ErrUnauthenticated
	}
	revoked, err := a.Store.Revoked(ctx, Digest(raw))
	if err != nil {
		return user, nil, err
	}
	if revoked {
		return user, nil, ErrUnauthenticated
	}
	user, err = a.Store.User(ctx, claims.Subject)
	if errors.Is(err, pgx.ErrNoRows) || user.IsBanned {
		return store.User{}, nil, ErrUnauthenticated
	}
	if err != nil {
		return store.User{}, nil, err
	}
	return user, claims, nil
}

func PasswordHash(password string) (string, error) {
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	return string(hash), err
}

func CheckPassword(password string, hash *string) bool {
	if hash == nil || len(password) > 72 {
		return false
	}
	return bcrypt.CompareHashAndPassword([]byte(strings.Replace(*hash, "$2y$", "$2a$", 1)), []byte(password)) == nil
}
