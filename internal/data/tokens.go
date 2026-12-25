package data

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base32"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"mithrilTiles.abdulmoiz.net/internal/validator"
)

type TokenModel struct {
	DB *pgxpool.Pool
}

const (
	ScopeAuthentication = "authentication"
	ScopeGuest          = "guest_authentication"
)

type Token struct {
	Plaintext      string     `json:"token"`
	Hash           []byte     `json:"-"`
	UserID         *uuid.UUID `json:"-"`
	GuestSessionID *uuid.UUID `json:"-"`
	Expiry         time.Time  `json:"expiry"`
	Scope          string     `json:"-"`
}

func generateToken(ttl time.Duration, scope string) (*Token, error) {
	token := &Token{
		Expiry: time.Now().Add(ttl),
		Scope:  scope,
	}
	randomBytes := make([]byte, 16)
	_, err := rand.Read(randomBytes)
	if err != nil {
		return nil, err
	}
	token.Plaintext = base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(randomBytes)
	hash := sha256.Sum256([]byte(token.Plaintext))
	token.Hash = hash[:]
	return token, nil
}
func ValidateTokenPlaintext(v *validator.Validator, tokenPlaintext string) {
	v.Check(tokenPlaintext != "", "token", "must be provided")
	v.Check(len(tokenPlaintext) == 26, "token", "must be 26 bytes long")
}

func (m TokenModel) New(userID uuid.UUID, ttl time.Duration, scope string) (*Token, error) {
	token, err := generateToken(ttl, scope)
	if err != nil {
		return nil, err
	}
	token.UserID = &userID
	err = m.Insert(token)
	return token, err
}

// NewForLogin signs the user in after their password was checked. It returns
// ErrRecordNotFound if the password or the account status changed since then,
// so that a login cannot outlive a simultaneous password change.
func (m TokenModel) NewForLogin(user *User, ttl time.Duration) (*Token, error) {
	token, err := generateToken(ttl, ScopeAuthentication)
	if err != nil {
		return nil, err
	}
	token.UserID = &user.ID
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	err = pgx.BeginFunc(ctx, m.DB, func(tx pgx.Tx) error {
		var id uuid.UUID
		err := tx.QueryRow(
			ctx,
			`SELECT id FROM users
			WHERE id = $1 AND password = $2 AND account_status = $3
			FOR SHARE`,
			user.ID,
			user.Password.Hash,
			AccountStatusActive,
		).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrRecordNotFound
		}
		if err != nil {
			return err
		}
		return insertToken(ctx, tx, token)
	})
	if err != nil {
		return nil, err
	}
	return token, nil
}

func (m TokenModel) NewForGuest(guestSessionID uuid.UUID, ttl time.Duration) (*Token, error) {
	token, err := generateToken(ttl, ScopeGuest)
	if err != nil {
		return nil, err
	}
	token.GuestSessionID = &guestSessionID
	err = m.Insert(token)
	return token, err
}

func (m TokenModel) Insert(token *Token) error {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	return pgx.BeginFunc(ctx, m.DB, func(tx pgx.Tx) error {
		return insertToken(ctx, tx, token)
	})
}

func insertToken(ctx context.Context, tx pgx.Tx, token *Token) error {
	query := `
	INSERT INTO tokens (hash, user_id, guest_session_id, expiry, scope)
	VALUES ($1, $2, $3, $4, $5)`
	args := []any{token.Hash, token.UserID, token.GuestSessionID, token.Expiry, token.Scope}
	_, err := tx.Exec(ctx, query, args...)
	return err
}

// Revoke deletes the token of a user or guest. An unknown token is no error.
func (m TokenModel) Revoke(tokenPlaintext string) error {
	hash := sha256.Sum256([]byte(tokenPlaintext))
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_, err := m.DB.Exec(ctx, `DELETE FROM tokens WHERE hash = $1`, hash[:])
	return err
}
